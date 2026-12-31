import pg from 'pg';
import { AppError, BOOKING_STATUSES as VALID_BOOKING_STATUSES } from './index.js';
import {
  normalizeCity,
  normalizeCompanyName,
  normalizePersonName,
  splitPhones,
  normalizeEmail as validateEmail
} from '../cleaning/index.js';

function parsePhones(raw) {
  const { phones, errors } = splitPhones(raw);
  if (errors.length && phones.length === 0) {
    throw new AppError(400, 'INVALID_PHONE', errors[0].message, 'phone_number');
  }
  return phones;
}

const { Pool } = pg;

const STATUS_PRIORITY = {
  booked: 5,
  in_progress: 4,
  follow_up_later: 3,
  not_booked: 2,
  lost: 1
};

function toNumber(value) {
  return value == null ? 0 : Number(value);
}

function toIsoOrNull(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function buildPgSsl(connectionString) {
  if (!connectionString) return false;
  return connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
    ? false
    : { rejectUnauthorized: false };
}

function normalizePhoneRow(row) {
  return {
    ...row,
    id: toNumber(row.id),
    contact_id: toNumber(row.contact_id),
    is_primary: toNumber(row.is_primary)
  };
}

function groupPhonesByContact(rows) {
  const byContact = new Map();
  for (const row of rows) {
    const phone = normalizePhoneRow(row);
    if (!byContact.has(phone.contact_id)) byContact.set(phone.contact_id, []);
    byContact.get(phone.contact_id).push(phone);
  }
  return byContact;
}

function normalizeNoteRow(row) {
  return {
    ...row,
    id: toNumber(row.id),
    contact_id: toNumber(row.contact_id),
    is_pinned: toNumber(row.is_pinned),
    created_at: toIsoOrNull(row.created_at)
  };
}

function normalizeContactRow(row) {
  if (!row) return row;
  return {
    ...row,
    id: toNumber(row.id),
    company_id: toNumber(row.company_id),
    contact_count: toNumber(row.contact_count),
    email_invalid: toNumber(row.email_invalid),
    edited_after_import: toNumber(row.edited_after_import),
    last_contacted_at: toIsoOrNull(row.last_contacted_at),
    created_at: toIsoOrNull(row.created_at),
    updated_at: toIsoOrNull(row.updated_at)
  };
}

export class SalesPostgresDatabase {
  constructor(connectionString) {
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for SalesPostgresDatabase');
    }
    this.pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 2),
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: buildPgSsl(connectionString)
    });
  }

  async close() {
    await this.pool.end();
  }

  async withClient(fn) {
    const client = await this.pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  async transaction(fn) {
    return this.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        const res = await fn(client);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    });
  }

  async getUserProfile(userId) {
    const { rows } = await this.pool.query(
      'SELECT id, email, display_name, username, role FROM user_profiles WHERE id = $1',
      [userId]
    );
    return rows[0] || null;
  }

  async getUserEmailByUsername(username) {
    const clean = String(username || '').trim().toLowerCase();
    if (!clean) return null;
    const { rows } = await this.pool.query(
      'SELECT email FROM user_profiles WHERE LOWER(username) = $1 LIMIT 1',
      [clean]
    );
    return rows[0]?.email || null;
  }

  async setUsername(userId, rawUsername) {
    const clean = String(rawUsername || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(clean)) {
      throw new AppError(
        400,
        'INVALID_USERNAME',
        'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens',
        'username'
      );
    }
    const existing = await this.pool.query(
      'SELECT id FROM user_profiles WHERE LOWER(username) = $1 AND id <> $2 LIMIT 1',
      [clean, userId]
    );
    if (existing.rows[0]) {
      throw new AppError(409, 'USERNAME_TAKEN', 'That username is already taken', 'username');
    }
    const { rows } = await this.pool.query(
      'UPDATE user_profiles SET username = $1 WHERE id = $2 RETURNING id, email, display_name, username, role',
      [clean, userId]
    );
    if (!rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'User profile not found', 'user');
    }
    return rows[0];
  }

  async findOrCreateCompany(client, { name, address = null, city = null, cityNeedsReview = 0 }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      throw new AppError(400, 'MISSING_COMPANY_NAME', 'Company name is required', 'company_name');
    }
    const normalizedName = normalizeCompanyName(cleanName);
    const existing = await client.query(
      'SELECT * FROM companies WHERE normalized_name = $1',
      [normalizedName]
    );
    if (existing.rows[0]) {
      return { ...existing.rows[0], id: toNumber(existing.rows[0].id) };
    }
    const inserted = await client.query(
      `INSERT INTO companies (name, normalized_name, address, city, city_needs_review)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [cleanName, normalizedName, address || null, city || null, cityNeedsReview ? 1 : 0]
    );
    return { ...inserted.rows[0], id: toNumber(inserted.rows[0].id) };
  }

  async searchCompanies({ q = '', limit = 25, offset = 0 } = {}) {
    const raw = String(q || '').trim();
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    if (!raw) {
      const countRes = await this.pool.query('SELECT COUNT(*) AS cnt FROM companies');
      const compRes = await this.pool.query(
        'SELECT id FROM companies ORDER BY name ASC LIMIT $1 OFFSET $2',
        [safeLimit, safeOffset]
      );
      const companies = await this.#hydrateCompanies(compRes.rows.map((r) => toNumber(r.id)), new Map());
      return { totalCompanies: toNumber(countRes.rows[0].cnt), companies };
    }

    const like = `%${raw.toLowerCase()}%`;
    const digits = raw.replace(/\D/g, '');
    const digitsLike = digits.length >= 4 ? `%${digits}%` : null;

    const matchSql = `
      SELECT DISTINCT c.company_id, c.id AS contact_id
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      LEFT JOIN contact_phones cp ON cp.contact_id = c.id
      WHERE LOWER(comp.name) LIKE $1
         OR LOWER(COALESCE(comp.city, '')) LIKE $1
         OR LOWER(COALESCE(c.full_name, '')) LIKE $1
         OR LOWER(COALESCE(c.email, '')) LIKE $1
         OR LOWER(COALESCE(c.account_manager, '')) LIKE $1
         OR LOWER(COALESCE(c.designation, '')) LIKE $1
         OR ($2::text IS NOT NULL AND cp.phone_digits LIKE $2)
    `;
    const matchRes = await this.pool.query(matchSql, [like, digitsLike]);

    const companySet = new Set();
    const matchedContactsByCompany = new Map();
    for (const r of matchRes.rows) {
      const cid = toNumber(r.company_id);
      const contactId = toNumber(r.contact_id);
      companySet.add(cid);
      if (!matchedContactsByCompany.has(cid)) matchedContactsByCompany.set(cid, new Set());
      matchedContactsByCompany.get(cid).add(contactId);
    }

    // Also include companies matching by name with 0 contacts
    const directComps = await this.pool.query(
      'SELECT id FROM companies WHERE LOWER(name) LIKE $1 OR LOWER(COALESCE(city, \'\')) LIKE $1',
      [like]
    );
    for (const r of directComps.rows) companySet.add(toNumber(r.id));

    const allIds = Array.from(companySet);
    if (!allIds.length) {
      return { totalCompanies: 0, companies: [] };
    }

    const pageRes = await this.pool.query(
      'SELECT id FROM companies WHERE id = ANY($1::bigint[]) ORDER BY name ASC LIMIT $2 OFFSET $3',
      [allIds, safeLimit, safeOffset]
    );
    const pageIds = pageRes.rows.map((r) => toNumber(r.id));
    const companies = await this.#hydrateCompanies(pageIds, matchedContactsByCompany);
    return { totalCompanies: allIds.length, companies };
  }

  async #hydrateCompanies(companyIds, matchedContactsByCompany) {
    if (!companyIds.length) return [];

    const [compRes, contRes] = await Promise.all([
      this.pool.query('SELECT * FROM companies WHERE id = ANY($1::bigint[])', [companyIds]),
      this.pool.query(
        'SELECT * FROM contacts WHERE company_id = ANY($1::bigint[]) ORDER BY id ASC',
        [companyIds]
      )
    ]);

    const contactIds = contRes.rows.map((c) => toNumber(c.id));
    let phonesByContact = new Map();
    const pinnedNotesByCompany = new Map();

    if (contactIds.length) {
      const [phonesRes, notesRes] = await Promise.all([
        this.pool.query(
          'SELECT * FROM contact_phones WHERE contact_id = ANY($1::bigint[]) ORDER BY is_primary DESC, id ASC',
          [contactIds]
        ),
        this.pool.query(
          `SELECT cn.*, c.company_id, c.full_name AS contact_name
           FROM contact_notes cn
           JOIN contacts c ON c.id = cn.contact_id
           WHERE cn.contact_id = ANY($1::bigint[]) AND cn.is_pinned = 1
           ORDER BY CASE WHEN cn.note_type = 'caution' THEN 0 ELSE 1 END, cn.created_at DESC`,
          [contactIds]
        )
      ]);
      phonesByContact = groupPhonesByContact(phonesRes.rows);
      for (const n of notesRes.rows) {
        const compId = toNumber(n.company_id);
        if (!pinnedNotesByCompany.has(compId)) pinnedNotesByCompany.set(compId, []);
        pinnedNotesByCompany.get(compId).push({
          ...n,
          id: toNumber(n.id),
          contact_id: toNumber(n.contact_id),
          company_id: compId,
          is_pinned: toNumber(n.is_pinned),
          created_at: toIsoOrNull(n.created_at)
        });
      }
    }

    const contactsByCompany = new Map();
    for (const raw of contRes.rows) {
      const c = normalizeContactRow(raw);
      if (!contactsByCompany.has(c.company_id)) contactsByCompany.set(c.company_id, []);
      const matchedSet = matchedContactsByCompany.get(c.company_id);
      contactsByCompany.get(c.company_id).push({
        ...c,
        matched: matchedSet ? matchedSet.has(c.id) : false,
        phones: phonesByContact.get(c.id) || []
      });
    }

    const compById = new Map(compRes.rows.map((c) => [toNumber(c.id), { ...c, id: toNumber(c.id), created_at: toIsoOrNull(c.created_at) }]));

    return companyIds.map((id) => {
      const comp = compById.get(id);
      const list = contactsByCompany.get(id) || [];
      const pinnedNotes = pinnedNotesByCompany.get(id) || [];
      let totalContactCount = 0;
      let bestStatus = 'lost';
      let bestRank = 0;
      let firstContactedBy = null;
      let handledBy = null;

      for (const c of list) {
        totalContactCount += c.contact_count || 0;
        const rank = STATUS_PRIORITY[c.booking_status] || 0;
        if (rank > bestRank) {
          bestRank = rank;
          bestStatus = c.booking_status;
        }
        if (!firstContactedBy && c.first_contacted_by) firstContactedBy = c.first_contacted_by;
        if (c.handled_by) handledBy = c.handled_by;
      }

      return {
        ...comp,
        people_count: list.length,
        total_contact_count: totalContactCount,
        first_contacted_by: firstContactedBy,
        handled_by: handledBy,
        booking_status: list.length ? bestStatus : 'not_booked',
        pinned_notes: pinnedNotes,
        contacts: list
      };
    });
  }

  async getCompanyDrawer(companyId) {
    const id = Number(companyId);
    const compRes = await this.pool.query('SELECT * FROM companies WHERE id = $1', [id]);
    if (!compRes.rows[0]) {
      throw new AppError(404, 'NOT_FOUND', 'Company not found', 'company_id');
    }
    const company = { ...compRes.rows[0], id: toNumber(compRes.rows[0].id), created_at: toIsoOrNull(compRes.rows[0].created_at) };

    const contRes = await this.pool.query('SELECT * FROM contacts WHERE company_id = $1 ORDER BY id ASC', [id]);
    const contactsRaw = contRes.rows.map(normalizeContactRow);
    const contactIds = contactsRaw.map((c) => c.id);

    let phonesByContact = new Map();
    const notesByContact = new Map();
    const pinnedNotes = [];
    let timeline = [];

    if (contactIds.length) {
      const [phonesRes, notesRes, interRes] = await Promise.all([
        this.pool.query(
          'SELECT * FROM contact_phones WHERE contact_id = ANY($1::bigint[]) ORDER BY is_primary DESC, id ASC',
          [contactIds]
        ),
        this.pool.query(
          `SELECT cn.*, c.full_name AS contact_name
           FROM contact_notes cn
           JOIN contacts c ON c.id = cn.contact_id
           WHERE cn.contact_id = ANY($1::bigint[])
           ORDER BY cn.is_pinned DESC, CASE WHEN cn.note_type = 'caution' THEN 0 ELSE 1 END, cn.created_at DESC, cn.id DESC`,
          [contactIds]
        ),
        this.pool.query(
          `SELECT i.*, c.full_name AS contact_name
           FROM interactions i
           JOIN contacts c ON c.id = i.contact_id
           WHERE i.contact_id = ANY($1::bigint[])
           ORDER BY i.occurred_at DESC, i.id DESC`,
          [contactIds]
        )
      ]);

      phonesByContact = groupPhonesByContact(phonesRes.rows);
      for (const n of notesRes.rows) {
        const item = { ...n, id: toNumber(n.id), contact_id: toNumber(n.contact_id), is_pinned: toNumber(n.is_pinned), created_at: toIsoOrNull(n.created_at) };
        if (!notesByContact.has(item.contact_id)) notesByContact.set(item.contact_id, []);
        notesByContact.get(item.contact_id).push(item);
        if (item.is_pinned) pinnedNotes.push(item);
      }
      timeline = interRes.rows.map((t) => ({
        ...t,
        id: toNumber(t.id),
        contact_id: toNumber(t.contact_id),
        occurred_at: toIsoOrNull(t.occurred_at),
        created_at: toIsoOrNull(t.created_at)
      }));
    }

    const contacts = contactsRaw.map((c) => ({
      ...c,
      phones: phonesByContact.get(c.id) || [],
      notes: notesByContact.get(c.id) || []
    }));

    return { company, pinned_notes: pinnedNotes, contacts, timeline };
  }

  async listContacts(params = {}) {
    const where = [];
    const values = [];
    const add = (val) => {
      values.push(val);
      return `$${values.length}`;
    };

    if (params.account_manager) where.push(`c.account_manager = ${add(String(params.account_manager))}`);
    if (params.source_sheet) where.push(`c.source_sheet = ${add(String(params.source_sheet))}`);
    if (params.city) where.push(`comp.city = ${add(String(params.city))}`);

    if (params.booking_status) {
      if (params.booking_status === 'open') {
        where.push(`c.booking_status IN ('not_booked', 'in_progress')`);
      } else {
        where.push(`c.booking_status = ${add(String(params.booking_status))}`);
      }
    }

    if (params.followup_due === 'overdue') {
      where.push(`c.booking_status = 'follow_up_later' AND EXISTS (
        SELECT 1 FROM interactions i
        WHERE i.contact_id = c.id AND i.next_followup_at IS NOT NULL AND i.next_followup_at < CURRENT_DATE::text
      )`);
    } else if (params.followup_due === 'due') {
      where.push(`c.booking_status = 'follow_up_later' AND EXISTS (
        SELECT 1 FROM interactions i
        WHERE i.contact_id = c.id AND i.next_followup_at IS NOT NULL AND i.next_followup_at <= CURRENT_DATE::text
      )`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortMap = {
      company_name: 'comp.name',
      full_name: 'c.full_name',
      city: 'comp.city',
      account_manager: 'c.account_manager',
      handled_by: 'c.handled_by',
      contact_count: 'c.contact_count',
      booking_status: 'c.booking_status',
      last_contacted_at: 'c.last_contacted_at'
    };
    const sortCol = sortMap[params.sort] || 'comp.name';
    const sortDir = String(params.dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const safeLimit = Math.min(Math.max(Number(params.limit) || 25, 1), 1000);
    const safeOffset = Math.max(Number(params.offset) || 0, 0);

    const countRes = await this.pool.query(
      `SELECT COUNT(*) AS cnt FROM contacts c JOIN companies comp ON comp.id = c.company_id ${whereSql}`,
      values
    );
    const rowsRes = await this.pool.query(
      `SELECT c.*, comp.name AS company_name, comp.city, comp.address AS company_address
       FROM contacts c
       JOIN companies comp ON comp.id = c.company_id
       ${whereSql}
       ORDER BY ${sortCol} ${sortDir} NULLS LAST, c.id ASC
       LIMIT ${add(safeLimit)} OFFSET ${add(safeOffset)}`,
      values
    );

    const contacts = rowsRes.rows.map(normalizeContactRow);
    const contactIds = contacts.map((c) => c.id);
    let phonesByContact = new Map();
    const nextFollowupByContact = new Map();

    if (contactIds.length) {
      const [phonesRes, followRes] = await Promise.all([
        this.pool.query(
          'SELECT * FROM contact_phones WHERE contact_id = ANY($1::bigint[]) ORDER BY is_primary DESC, id ASC',
          [contactIds]
        ),
        this.pool.query(
          `SELECT contact_id, MAX(next_followup_at) AS next_followup_at
           FROM interactions
           WHERE contact_id = ANY($1::bigint[]) AND next_followup_at IS NOT NULL
           GROUP BY contact_id`,
          [contactIds]
        )
      ]);
      phonesByContact = groupPhonesByContact(phonesRes.rows);
      for (const f of followRes.rows) {
        nextFollowupByContact.set(toNumber(f.contact_id), f.next_followup_at);
      }
    }

    return {
      total: toNumber(countRes.rows[0].cnt),
      contacts: contacts.map((c) => ({
        ...c,
        phones: phonesByContact.get(c.id) || [],
        next_followup_at: nextFollowupByContact.get(c.id) || null
      }))
    };
  }

  async getContact(id) {
    const res = await this.pool.query(
      `SELECT c.*, comp.name AS company_name, comp.city, comp.address AS company_address
       FROM contacts c
       JOIN companies comp ON comp.id = c.company_id
       WHERE c.id = $1`,
      [Number(id)]
    );
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
    const c = normalizeContactRow(res.rows[0]);
    const phonesRes = await this.pool.query(
      'SELECT * FROM contact_phones WHERE contact_id = $1 ORDER BY is_primary DESC, id ASC',
      [c.id]
    );
    return {
      ...c,
      phones: phonesRes.rows.map((p) => ({ ...p, id: toNumber(p.id), contact_id: toNumber(p.contact_id), is_primary: toNumber(p.is_primary) }))
    };
  }

  async createContact(payload = {}) {
    const companyName = String(payload.company_name || '').trim();
    if (!companyName) {
      throw new AppError(400, 'MISSING_COMPANY_NAME', 'Company name is required', 'company_name');
    }
    const status = payload.booking_status || 'not_booked';
    if (!VALID_BOOKING_STATUSES.includes(status)) {
      throw new AppError(400, 'INVALID_STATUS', `Invalid booking_status: ${status}`, 'booking_status');
    }

    const emailInfo = validateEmail(payload.email || null);
    const cityInfo = payload.city ? normalizeCity(payload.city) : { city: null, needsReview: 0 };
    const rawPhones = Array.isArray(payload.phones) ? payload.phones : (payload.phone ? [payload.phone] : []);
    const parsedPhones = parsePhones(rawPhones.join('/'));

    const createdId = await this.transaction(async (client) => {
      const company = await this.findOrCreateCompany(client, {
        name: companyName,
        address: payload.address || null,
        city: cityInfo.city,
        cityNeedsReview: cityInfo.needsReview
      });

      const fullName = payload.full_name ? String(payload.full_name).trim() : null;
      const inserted = await client.query(
        `INSERT INTO contacts (
          company_id, full_name, normalized_full_name, designation, email, email_invalid,
          branch_address, legacy_sl_no, source_sheet, updated_by, account_manager,
          quick_status, first_contacted_by, handled_by, booking_status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        RETURNING id`,
        [
          company.id,
          fullName,
          fullName ? normalizePersonName(fullName) : null,
          payload.designation || null,
          emailInfo.email,
          emailInfo.invalid ? 1 : 0,
          payload.branch_address || payload.address || null,
          payload.legacy_sl_no || null,
          payload.source_sheet || null,
          payload.updated_by || null,
          payload.account_manager || null,
          payload.quick_status || null,
          payload.first_contacted_by || null,
          payload.handled_by || null,
          status
        ]
      );
      const contactId = toNumber(inserted.rows[0].id);

      for (let idx = 0; idx < parsedPhones.length; idx++) {
        const p = parsedPhones[idx];
        await client.query(
          `INSERT INTO contact_phones (contact_id, phone_number, phone_digits, is_primary, warning)
           VALUES ($1, $2, $3, $4, $5)`,
          [contactId, p.phone_number, p.phone_digits, idx === 0 ? 1 : 0, p.warning]
        );
      }
      return contactId;
    });

    return this.getContact(createdId);
  }

  async updateContact(id, patch = {}) {
    const contactId = Number(id);
    if (patch.booking_status !== undefined && !VALID_BOOKING_STATUSES.includes(patch.booking_status)) {
      throw new AppError(400, 'INVALID_STATUS', `Invalid booking_status: ${patch.booking_status}`, 'booking_status');
    }

    const fields = [];
    const values = [];
    const set = (col, val) => {
      values.push(val);
      fields.push(`${col} = $${values.length}`);
    };

    if (patch.full_name !== undefined) {
      const fullName = patch.full_name ? String(patch.full_name).trim() : null;
      set('full_name', fullName);
      set('normalized_full_name', fullName ? normalizePersonName(fullName) : null);
    }
    if (patch.designation !== undefined) set('designation', patch.designation || null);
    if (patch.email !== undefined) {
      const emailInfo = validateEmail(patch.email || null);
      set('email', emailInfo.email);
      set('email_invalid', emailInfo.invalid ? 1 : 0);
    }
    if (patch.branch_address !== undefined || patch.address !== undefined) {
      set('branch_address', patch.branch_address ?? patch.address ?? null);
    }
    if (patch.updated_by !== undefined) set('updated_by', patch.updated_by || null);
    if (patch.account_manager !== undefined) set('account_manager', patch.account_manager || null);
    if (patch.quick_status !== undefined) set('quick_status', patch.quick_status || null);
    if (patch.first_contacted_by !== undefined) set('first_contacted_by', patch.first_contacted_by || null);
    if (patch.handled_by !== undefined) set('handled_by', patch.handled_by || null);
    if (patch.booking_status !== undefined) set('booking_status', patch.booking_status);
    if (patch.source_sheet !== undefined) set('source_sheet', patch.source_sheet || null);

    await this.transaction(async (client) => {
      let companyId = null;
      if (fields.length) {
        fields.push('edited_after_import = 1');
        fields.push('updated_at = NOW()');
        values.push(contactId);
        const res = await client.query(
          `UPDATE contacts SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING company_id`,
          values
        );
        if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
        companyId = toNumber(res.rows[0].company_id);
      } else {
        const res = await client.query('SELECT company_id FROM contacts WHERE id = $1', [contactId]);
        if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
        companyId = toNumber(res.rows[0].company_id);
      }

      if (patch.city !== undefined && companyId != null) {
        const cityInfo = patch.city ? normalizeCity(patch.city) : { city: null, needsReview: 0 };
        await client.query(
          'UPDATE companies SET city = $1, city_needs_review = $2 WHERE id = $3',
          [cityInfo.city, cityInfo.needsReview ? 1 : 0, companyId]
        );
      }
    });

    return this.getContact(contactId);
  }

  async deleteContact(id) {
    const res = await this.pool.query('DELETE FROM contacts WHERE id = $1 RETURNING id', [Number(id)]);
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
    return { deleted: true, id: Number(id) };
  }

  async addPhone(contactId, rawPhone) {
    const parsed = parsePhones(String(rawPhone || ''));
    if (!parsed.length) throw new AppError(400, 'INVALID_PHONE', 'Enter a valid phone number', 'phone_number');
    const p = parsed[0];
    const res = await this.pool.query(
      `INSERT INTO contact_phones (contact_id, phone_number, phone_digits, is_primary, warning)
       VALUES ($1, $2, $3, 0, $4) RETURNING *`,
      [Number(contactId), p.phone_number, p.phone_digits, p.warning]
    );
    return { ...res.rows[0], id: toNumber(res.rows[0].id), contact_id: toNumber(res.rows[0].contact_id) };
  }

  async updatePhone(phoneId, patch = {}) {
    if (patch.phone_number !== undefined) {
      const parsed = parsePhones(String(patch.phone_number || ''));
      if (!parsed.length) {
        throw new AppError(400, 'INVALID_PHONE', 'Enter a valid phone number', 'phone_number');
      }
      const p = parsed[0];
      const res = await this.pool.query(
        `UPDATE contact_phones
         SET phone_number = $1, phone_digits = $2, warning = $3
         WHERE id = $4 RETURNING *`,
        [p.phone_number, p.phone_digits, p.warning, Number(phoneId)]
      );
      if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Phone not found', 'id');
      return normalizePhoneRow(res.rows[0]);
    }
    const existing = await this.pool.query('SELECT * FROM contact_phones WHERE id = $1', [Number(phoneId)]);
    if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Phone not found', 'id');
    return normalizePhoneRow(existing.rows[0]);
  }

  async deletePhone(phoneId) {
    await this.pool.query('DELETE FROM contact_phones WHERE id = $1', [Number(phoneId)]);
    return { deleted: true, id: Number(phoneId) };
  }

  async logInteraction(contactId, payload = {}) {
    const cid = Number(contactId);
    const handledBy = String(payload.handled_by || '').trim();
    const outcome = String(payload.outcome || '').trim();
    if (!handledBy) throw new AppError(400, 'MISSING_HANDLED_BY', 'Handled by is required', 'handled_by');
    if (!outcome) throw new AppError(400, 'MISSING_OUTCOME', 'Outcome is required', 'outcome');

    return this.transaction(async (client) => {
      const cont = await client.query('SELECT id, first_contacted_by FROM contacts WHERE id = $1', [cid]);
      if (!cont.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'contact_id');

      const inserted = await client.query(
        `INSERT INTO interactions (contact_id, occurred_at, handled_by, outcome, summary, next_followup_at)
         VALUES ($1, COALESCE($2::timestamptz, NOW()), $3, $4, $5, $6)
         RETURNING *`,
        [cid, payload.occurred_at || null, handledBy, outcome, payload.summary || null, payload.next_followup_at || null]
      );

      await client.query(
        `UPDATE contacts
         SET handled_by = $1,
             first_contacted_by = COALESCE(NULLIF(TRIM(first_contacted_by), ''), $1),
             edited_after_import = 1
         WHERE id = $2`,
        [handledBy, cid]
      );

      const row = inserted.rows[0];
      return {
        ...row,
        id: toNumber(row.id),
        contact_id: toNumber(row.contact_id),
        occurred_at: toIsoOrNull(row.occurred_at),
        created_at: toIsoOrNull(row.created_at)
      };
    });
  }

  async deleteInteraction(interactionId) {
    const res = await this.pool.query('DELETE FROM interactions WHERE id = $1 RETURNING id', [Number(interactionId)]);
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Interaction not found', 'id');
    return { deleted: true, id: Number(interactionId) };
  }

  async addNote(contactId, payload = {}) {
    const body = String(payload.body || '').trim();
    if (!body) throw new AppError(400, 'MISSING_BODY', 'Note body is required', 'body');
    const noteType = ['remark', 'caution', 'legacy_import'].includes(payload.note_type)
      ? payload.note_type
      : 'remark';
    const res = await this.pool.query(
      `INSERT INTO contact_notes (contact_id, note_type, body, is_pinned, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [Number(contactId), noteType, body, payload.is_pinned ? 1 : 0, payload.created_by || null]
    );
    const n = res.rows[0];
    return { ...n, id: toNumber(n.id), contact_id: toNumber(n.contact_id), created_at: toIsoOrNull(n.created_at) };
  }

  async updateNote(noteId, patch = {}) {
    const res = await this.pool.query(
      `UPDATE contact_notes
       SET body = COALESCE($1, body),
           is_pinned = COALESCE($2, is_pinned)
       WHERE id = $3 RETURNING *`,
      [patch.body ?? null, patch.is_pinned === undefined ? null : (patch.is_pinned ? 1 : 0), Number(noteId)]
    );
    if (!res.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Note not found', 'id');
    return normalizeNoteRow(res.rows[0]);
  }

  async getKpis() {
    const [totalsRes, overdueRes, mgrRes, sheetRes] = await Promise.all([
      this.pool.query(`
        SELECT
          COUNT(*) AS total_contacts,
          COUNT(DISTINCT company_id) AS unique_companies,
          SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
          SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress') THEN 1 ELSE 0 END) AS open_inquiries,
          SUM(CASE WHEN booking_status = 'follow_up_later' THEN 1 ELSE 0 END) AS follow_ups,
          SUM(CASE WHEN booking_status = 'lost' THEN 1 ELSE 0 END) AS lost
        FROM contacts
      `),
      this.pool.query(`
        SELECT COUNT(DISTINCT c.id) AS cnt
        FROM contacts c
        JOIN interactions i ON i.contact_id = c.id
        WHERE c.booking_status = 'follow_up_later'
          AND i.next_followup_at IS NOT NULL
          AND i.next_followup_at < CURRENT_DATE::text
      `),
      this.pool.query(`
        SELECT
          COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned') AS account_manager,
          COUNT(*) AS total,
          SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
          SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress', 'follow_up_later') THEN 1 ELSE 0 END) AS open
        FROM contacts
        GROUP BY COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned')
        ORDER BY total DESC
      `),
      this.pool.query(`
        SELECT
          COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct') AS source_sheet,
          COUNT(*) AS total,
          SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
          SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress', 'follow_up_later') THEN 1 ELSE 0 END) AS open
        FROM contacts
        GROUP BY COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct')
        ORDER BY total DESC
      `)
    ]);

    const t = totalsRes.rows[0] || {};
    return {
      total_contacts: toNumber(t.total_contacts),
      unique_companies: toNumber(t.unique_companies),
      booked: toNumber(t.booked),
      open_inquiries: toNumber(t.open_inquiries),
      follow_ups: toNumber(t.follow_ups),
      overdue_follow_ups: toNumber(overdueRes.rows[0]?.cnt),
      lost: toNumber(t.lost),
      by_account_manager: mgrRes.rows.map((r) => ({
        account_manager: r.account_manager,
        total: toNumber(r.total),
        booked: toNumber(r.booked),
        open: toNumber(r.open)
      })),
      by_source_sheet: sheetRes.rows.map((r) => ({
        source_sheet: r.source_sheet,
        total: toNumber(r.total),
        booked: toNumber(r.booked),
        open: toNumber(r.open)
      }))
    };
  }

  async getAnalyticsSummary() {
    const [callRes, funnelRes, cityRes, sheetRes, followRes, staleRes, repRes, hygieneRes] = await Promise.all([
      this.pool.query(`
        SELECT
          date_trunc('week', occurred_at)::date::text AS week_start,
          COUNT(*)::int AS total_touches,
          COUNT(DISTINCT contact_id)::int AS unique_contacts
        FROM interactions
        WHERE occurred_at >= NOW() - INTERVAL '12 weeks'
        GROUP BY 1
        ORDER BY 1 ASC
      `),
      this.pool.query(`
        SELECT booking_status, COUNT(*)::int AS count
        FROM contacts
        GROUP BY booking_status
      `),
      this.pool.query(`
        SELECT
          COALESCE(NULLIF(TRIM(comp.city), ''), 'Unspecified') AS city,
          COUNT(c.id)::int AS total_contacts,
          COUNT(*) FILTER (WHERE c.booking_status = 'booked')::int AS booked,
          COUNT(*) FILTER (WHERE comp.city_needs_review = 1)::int AS needs_review
        FROM contacts c
        JOIN companies comp ON comp.id = c.company_id
        GROUP BY 1
        ORDER BY total_contacts DESC
        LIMIT 12
      `),
      this.pool.query(`
        SELECT
          COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct') AS source_sheet,
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE booking_status = 'booked')::int AS booked,
          COUNT(*) FILTER (WHERE booking_status IN ('in_progress', 'follow_up_later'))::int AS active,
          COUNT(*) FILTER (WHERE booking_status = 'lost')::int AS lost
        FROM contacts
        GROUP BY 1
        ORDER BY total DESC
      `),
      this.pool.query(`
        WITH latest_followup AS (
          SELECT DISTINCT ON (contact_id)
            contact_id,
            next_followup_at
          FROM interactions
          WHERE next_followup_at IS NOT NULL
            AND next_followup_at ~ '^\\d{4}-\\d{2}-\\d{2}'
          ORDER BY contact_id, occurred_at DESC
        )
        SELECT
          c.id,
          c.company_id,
          comp.name AS company_name,
          c.full_name,
          c.account_manager,
          c.booking_status,
          SUBSTRING(lf.next_followup_at FROM 1 FOR 10) AS due_date
        FROM latest_followup lf
        JOIN contacts c ON c.id = lf.contact_id
        JOIN companies comp ON comp.id = c.company_id
        WHERE c.booking_status NOT IN ('booked', 'lost')
        ORDER BY due_date ASC
        LIMIT 25
      `),
      this.pool.query(`
        SELECT
          c.id,
          c.company_id,
          comp.name AS company_name,
          c.full_name,
          c.account_manager,
          c.booking_status,
          c.contact_count,
          c.last_contacted_at
        FROM contacts c
        JOIN companies comp ON comp.id = c.company_id
        WHERE c.booking_status IN ('not_booked', 'in_progress', 'follow_up_later')
          AND (c.last_contacted_at IS NULL OR c.last_contacted_at < NOW() - INTERVAL '30 days')
        ORDER BY c.last_contacted_at ASC NULLS FIRST
        LIMIT 25
      `),
      this.pool.query(`
        SELECT
          COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned') AS account_manager,
          COUNT(*)::int AS total_contacts,
          COALESCE(SUM(contact_count), 0)::int AS total_touches,
          COUNT(*) FILTER (WHERE booking_status = 'booked')::int AS booked
        FROM contacts
        GROUP BY 1
        ORDER BY total_contacts DESC
      `),
      this.pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM contacts WHERE email_invalid = 1) AS invalid_emails,
          (SELECT COUNT(*)::int FROM companies WHERE city_needs_review = 1) AS cities_needing_review,
          (SELECT COUNT(*)::int FROM contact_notes WHERE note_type = 'caution' AND is_pinned = 1) AS pinned_cautions
      `)
    ]);

    const funnelOrder = ['not_booked', 'in_progress', 'follow_up_later', 'booked', 'lost'];
    const funnelMap = new Map(funnelRes.rows.map((r) => [r.booking_status, toNumber(r.count)]));
    const hygiene = hygieneRes.rows[0] || {};

    return {
      call_activity: callRes.rows.map((r) => ({
        week_start: r.week_start,
        total_touches: toNumber(r.total_touches),
        unique_contacts: toNumber(r.unique_contacts)
      })),
      status_funnel: funnelOrder.map((status) => ({
        booking_status: status,
        count: funnelMap.get(status) || 0
      })),
      by_city: cityRes.rows.map((r) => ({
        city: r.city,
        total_contacts: toNumber(r.total_contacts),
        booked: toNumber(r.booked),
        needs_review: toNumber(r.needs_review)
      })),
      by_source_sheet: sheetRes.rows.map((r) => {
        const total = toNumber(r.total);
        const booked = toNumber(r.booked);
        return {
          source_sheet: r.source_sheet,
          total,
          booked,
          active: toNumber(r.active),
          lost: toNumber(r.lost),
          booked_rate_pct: total > 0 ? Number(((booked / total) * 100).toFixed(1)) : 0
        };
      }),
      upcoming_followups: followRes.rows.map((r) => ({
        ...r,
        id: toNumber(r.id),
        company_id: toNumber(r.company_id)
      })),
      stale_leads: staleRes.rows.map((r) => ({
        ...r,
        id: toNumber(r.id),
        company_id: toNumber(r.company_id),
        contact_count: toNumber(r.contact_count),
        last_contacted_at: toIsoOrNull(r.last_contacted_at)
      })),
      by_rep: repRes.rows.map((r) => {
        const total = toNumber(r.total_contacts);
        const booked = toNumber(r.booked);
        return {
          account_manager: r.account_manager,
          total_contacts: total,
          total_touches: toNumber(r.total_touches),
          booked,
          booked_rate_pct: total > 0 ? Number(((booked / total) * 100).toFixed(1)) : 0
        };
      }),
      data_hygiene: {
        invalid_emails: toNumber(hygiene.invalid_emails),
        cities_needing_review: toNumber(hygiene.cities_needing_review),
        pinned_cautions: toNumber(hygiene.pinned_cautions)
      }
    };
  }

  async getLookups() {
    const [mgrs, sheets, cities, people] = await Promise.all([
      this.pool.query(`SELECT DISTINCT account_manager AS v FROM contacts WHERE NULLIF(TRIM(account_manager), '') IS NOT NULL ORDER BY v ASC`),
      this.pool.query(`SELECT DISTINCT source_sheet AS v FROM contacts WHERE NULLIF(TRIM(source_sheet), '') IS NOT NULL ORDER BY v ASC`),
      this.pool.query(`SELECT DISTINCT city AS v FROM companies WHERE NULLIF(TRIM(city), '') IS NOT NULL ORDER BY v ASC`),
      this.pool.query(`SELECT DISTINCT display_name AS v FROM user_profiles ORDER BY v ASC`)
    ]);
    return {
      account_managers: mgrs.rows.map((r) => r.v),
      source_sheets: sheets.rows.map((r) => r.v),
      cities: cities.rows.map((r) => r.v),
      people: people.rows.map((r) => r.v)
    };
  }

  async getExportSnapshot() {
    const [contactsRes, phonesRes, notesRes] = await Promise.all([
      this.pool.query(`
        SELECT c.*, comp.name AS company_name, comp.city, comp.address AS company_address
        FROM contacts c
        JOIN companies comp ON comp.id = c.company_id
        ORDER BY c.source_sheet ASC, c.id ASC
      `),
      this.pool.query('SELECT contact_id, phone_number FROM contact_phones ORDER BY is_primary DESC, id ASC'),
      this.pool.query('SELECT contact_id, body FROM contact_notes ORDER BY created_at ASC, id ASC')
    ]);
    const phonesByContact = new Map();
    for (const p of phonesRes.rows) {
      const cid = toNumber(p.contact_id);
      if (!phonesByContact.has(cid)) phonesByContact.set(cid, []);
      phonesByContact.get(cid).push(p.phone_number);
    }
    const notesByContact = new Map();
    for (const n of notesRes.rows) {
      const cid = toNumber(n.contact_id);
      if (!notesByContact.has(cid)) notesByContact.set(cid, []);
      notesByContact.get(cid).push(n.body);
    }
    return contactsRes.rows.map((raw) => {
      const c = normalizeContactRow(raw);
      return {
        ...c,
        phones: phonesByContact.get(c.id) || [],
        notes: notesByContact.get(c.id) || []
      };
    });
  }
}
