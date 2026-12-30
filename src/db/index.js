import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  cleanText,
  normalizeCity,
  normalizeCompanyName,
  normalizeEmail,
  normalizePersonName,
  splitPhones
} from '../cleaning/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

export const BOOKING_STATUSES = [
  'not_booked',
  'in_progress',
  'follow_up_later',
  'booked',
  'lost'
];

const STATUS_PRIORITY = {
  booked: 5,
  in_progress: 4,
  follow_up_later: 3,
  not_booked: 2,
  lost: 1
};

export class AppError extends Error {
  constructor(status, code, message, field = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export class SalesDatabase {
  constructor(dbPath = ':memory:', options = {}) {
    this.dbPath = dbPath;
    this.backupDir = options.backupDir || null;

    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    if (this.backupDir) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    this.#runMigrations();
  }

  close() {
    this.db.close();
  }

  #runMigrations() {
    const versionRow = this.db.prepare('PRAGMA user_version').get();
    let currentVersion = versionRow ? Number(versionRow.user_version) : 0;

    const files = fs.readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d+_.*\.sql$/.test(f) && !/_postgres\.sql$/i.test(f))
      .sort();

    for (const file of files) {
      const version = Number(file.split('_')[0]);
      if (version > currentVersion) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
        this.transaction(() => {
          this.db.exec(sql);
          this.db.exec(`PRAGMA user_version = ${version};`);
        });
        currentVersion = version;
      }
    }
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if transaction already aborted
      }
      throw err;
    }
  }

  /**
   * Creates a consistent snapshot using VACUUM INTO and prunes old snapshots (keeps last 30).
   */
  backupSnapshot(reason = 'manual') {
    if (!this.backupDir || this.dbPath === ':memory:') return null;
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = String(reason).replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetPath = path.join(this.backupDir, `sales_${stamp}_${safeReason}.db`);
    const escaped = targetPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);

    const backups = fs.readdirSync(this.backupDir)
      .filter((f) => f.endsWith('.db'))
      .sort();
    while (backups.length > 30) {
      const oldest = backups.shift();
      fs.unlinkSync(path.join(this.backupDir, oldest));
    }
    return targetPath;
  }

  ensureDailyBackup() {
    if (!this.backupDir || this.dbPath === ':memory:') return null;
    fs.mkdirSync(this.backupDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    const existing = fs.readdirSync(this.backupDir)
      .some((f) => f.startsWith(`sales_${today}`) && f.endsWith('.db'));
    if (!existing) {
      return this.backupSnapshot('daily');
    }
    return null;
  }

  /**
   * Finds or creates a company by normalized_name.
   */
  findOrCreateCompany({ name, address = null, city = null, cityNeedsReview = 0 }) {
    const cleanedName = cleanText(name);
    const normName = normalizeCompanyName(cleanedName);
    if (!cleanedName || !normName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Add a company name before saving', 'company_name');
    }

    const existing = this.db.prepare('SELECT * FROM companies WHERE normalized_name = ?').get(normName);
    if (existing) {
      return { company: existing, created: false };
    }

    const info = this.db.prepare(`
      INSERT INTO companies (name, normalized_name, address, city, city_needs_review)
      VALUES (?, ?, ?, ?, ?)
    `).run(cleanedName, normName, cleanText(address) || null, cleanText(city) || null, cityNeedsReview ? 1 : 0);

    const created = this.db.prepare('SELECT * FROM companies WHERE id = ?').get(info.lastInsertRowid);
    return { company: created, created: true };
  }

  /**
   * Smart search returning company groups with matching contacts, counts, owners, status, and pinned notes.
   */
  searchCompanies({ q = '', limit = 25, offset = 0 } = {}) {
    const query = cleanText(q).toLowerCase();
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    if (!query) {
      return this.#listAllCompaniesPaged(safeLimit, safeOffset);
    }

    const digitsOnly = query.replace(/[\s\-+()]/g, '');
    const isPhoneSearch = /^\d{4,}$/.test(digitsOnly);
    const isEmailSearch = query.includes('@');

    let matchedRows = [];

    if (isPhoneSearch) {
      const pattern = `%${digitsOnly}%`;
      matchedRows = this.db.prepare(`
        SELECT DISTINCT
          c.id AS contact_id,
          c.company_id,
          c.full_name,
          c.normalized_full_name,
          c.designation,
          c.email,
          c.account_manager,
          c.first_contacted_by,
          c.handled_by,
          c.contact_count,
          c.booking_status,
          c.source_sheet,
          comp.name AS company_name,
          comp.normalized_name AS company_norm_name,
          comp.city AS company_city,
          1 AS match_rank
        FROM contact_phones cp
        JOIN contacts c ON c.id = cp.contact_id
        JOIN companies comp ON comp.id = c.company_id
        WHERE cp.phone_digits LIKE ?
        LIMIT 500
      `).all(pattern);
    } else if (isEmailSearch) {
      const pattern = `%${query}%`;
      matchedRows = this.db.prepare(`
        SELECT
          c.id AS contact_id,
          c.company_id,
          c.full_name,
          c.normalized_full_name,
          c.designation,
          c.email,
          c.account_manager,
          c.first_contacted_by,
          c.handled_by,
          c.contact_count,
          c.booking_status,
          c.source_sheet,
          comp.name AS company_name,
          comp.normalized_name AS company_norm_name,
          comp.city AS company_city,
          1 AS match_rank
        FROM contacts c
        JOIN companies comp ON comp.id = c.company_id
        WHERE c.email LIKE ?
        LIMIT 500
      `).all(pattern);
    } else {
      const normQ = normalizeCompanyName(query) || query;
      const contains = `%${query}%`;
      const normContains = `%${normQ}%`;

      matchedRows = this.db.prepare(`
        SELECT
          c.id AS contact_id,
          c.company_id,
          c.full_name,
          c.normalized_full_name,
          c.designation,
          c.email,
          c.account_manager,
          c.first_contacted_by,
          c.handled_by,
          c.contact_count,
          c.booking_status,
          c.source_sheet,
          comp.name AS company_name,
          comp.normalized_name AS company_norm_name,
          comp.city AS company_city,
          CASE
            WHEN comp.normalized_name = ? OR LOWER(comp.name) = ? THEN 1
            WHEN comp.normalized_name LIKE ? OR LOWER(comp.name) LIKE ? THEN 2
            WHEN c.normalized_full_name = ? THEN 3
            WHEN c.normalized_full_name LIKE ? THEN 4
            WHEN LOWER(COALESCE(c.account_manager, '')) LIKE ? THEN 5
            WHEN LOWER(COALESCE(comp.city, '')) LIKE ? THEN 6
            ELSE 7
          END AS match_rank
        FROM companies comp
        LEFT JOIN contacts c ON c.company_id = comp.id
        WHERE
          comp.normalized_name LIKE ?
          OR LOWER(comp.name) LIKE ?
          OR LOWER(COALESCE(comp.city, '')) LIKE ?
          OR c.normalized_full_name LIKE ?
          OR LOWER(COALESCE(c.account_manager, '')) LIKE ?
          OR LOWER(COALESCE(c.designation, '')) LIKE ?
          OR LOWER(COALESCE(c.email, '')) LIKE ?
        ORDER BY match_rank ASC, comp.name ASC
        LIMIT 1000
      `).all(
        normQ, query,
        `${normQ}%`, `${query}%`,
        query,
        `${query}%`,
        contains,
        contains,
        normContains,
        contains,
        contains,
        contains,
        contains,
        contains,
        contains
      );
    }

    // Group by company_id preserving best rank
    const companyRankMap = new Map();
    const matchedContactsByCompany = new Map();

    for (const row of matchedRows) {
      const prevRank = companyRankMap.get(row.company_id);
      if (prevRank === undefined || row.match_rank < prevRank) {
        companyRankMap.set(row.company_id, row.match_rank);
      }
      if (row.contact_id) {
        if (!matchedContactsByCompany.has(row.company_id)) {
          matchedContactsByCompany.set(row.company_id, new Set());
        }
        matchedContactsByCompany.get(row.company_id).add(row.contact_id);
      }
    }

    const sortedCompanyIds = Array.from(companyRankMap.entries())
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => id);

    const totalCompanies = sortedCompanyIds.length;
    const pageIds = sortedCompanyIds.slice(safeOffset, safeOffset + safeLimit);
    const companies = this.#hydrateCompanyResults(pageIds, matchedContactsByCompany);

    return {
      totalCompanies,
      limit: safeLimit,
      offset: safeOffset,
      companies
    };
  }

  #listAllCompaniesPaged(limit, offset) {
    const totalRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM companies').get();
    const rows = this.db.prepare(`
      SELECT id FROM companies ORDER BY name ASC LIMIT ? OFFSET ?
    `).all(limit, offset);
    const ids = rows.map((r) => r.id);
    return {
      totalCompanies: totalRow.cnt,
      limit,
      offset,
      companies: this.#hydrateCompanyResults(ids, new Map())
    };
  }

  #hydrateCompanyResults(companyIds, matchedContactsByCompany) {
    if (!companyIds.length) return [];
    const placeholders = companyIds.map(() => '?').join(',');

    const companies = this.db.prepare(`
      SELECT * FROM companies WHERE id IN (${placeholders})
    `).all(...companyIds);

    const contacts = this.db.prepare(`
      SELECT * FROM contacts WHERE company_id IN (${placeholders}) ORDER BY id ASC
    `).all(...companyIds);

    const contactIds = contacts.map((c) => c.id);
    const phonesByContact = new Map();
    const pinnedNotesByCompany = new Map();

    if (contactIds.length) {
      const cPlaceholders = contactIds.map(() => '?').join(',');
      const phones = this.db.prepare(`
        SELECT * FROM contact_phones WHERE contact_id IN (${cPlaceholders}) ORDER BY is_primary DESC, id ASC
      `).all(...contactIds);
      for (const p of phones) {
        if (!phonesByContact.has(p.contact_id)) phonesByContact.set(p.contact_id, []);
        phonesByContact.get(p.contact_id).push(p);
      }

      const pinned = this.db.prepare(`
        SELECT cn.*, c.company_id, c.full_name AS contact_name
        FROM contact_notes cn
        JOIN contacts c ON c.id = cn.contact_id
        WHERE cn.contact_id IN (${cPlaceholders}) AND cn.is_pinned = 1
        ORDER BY CASE WHEN cn.note_type = 'caution' THEN 0 ELSE 1 END, cn.created_at DESC
      `).all(...contactIds);
      for (const n of pinned) {
        if (!pinnedNotesByCompany.has(n.company_id)) pinnedNotesByCompany.set(n.company_id, []);
        pinnedNotesByCompany.get(n.company_id).push(n);
      }
    }

    const contactsByCompany = new Map();
    for (const c of contacts) {
      if (!contactsByCompany.has(c.company_id)) contactsByCompany.set(c.company_id, []);
      const matchedSet = matchedContactsByCompany.get(c.company_id);
      contactsByCompany.get(c.company_id).push({
        ...c,
        matched: matchedSet ? matchedSet.has(c.id) : false,
        phones: phonesByContact.get(c.id) || []
      });
    }

    const byId = new Map(companies.map((c) => [c.id, c]));

    return companyIds.map((id) => {
      const comp = byId.get(id);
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

  /**
   * Returns full company drawer payload: company, pinned_notes, contacts (with phones), merged timeline.
   */
  getCompanyDrawer(companyId) {
    const company = this.db.prepare('SELECT * FROM companies WHERE id = ?').get(Number(companyId));
    if (!company) {
      throw new AppError(404, 'NOT_FOUND', 'Company not found', 'company_id');
    }

    const contacts = this.db.prepare(`
      SELECT * FROM contacts WHERE company_id = ? ORDER BY id ASC
    `).all(company.id);

    const contactIds = contacts.map((c) => c.id);
    const phonesByContact = new Map();
    const notesByContact = new Map();
    let pinnedNotes = [];
    let timeline = [];

    if (contactIds.length) {
      const placeholders = contactIds.map(() => '?').join(',');
      const phones = this.db.prepare(`
        SELECT * FROM contact_phones WHERE contact_id IN (${placeholders}) ORDER BY is_primary DESC, id ASC
      `).all(...contactIds);
      for (const p of phones) {
        if (!phonesByContact.has(p.contact_id)) phonesByContact.set(p.contact_id, []);
        phonesByContact.get(p.contact_id).push(p);
      }

      const notes = this.db.prepare(`
        SELECT cn.*, c.full_name AS contact_name
        FROM contact_notes cn
        JOIN contacts c ON c.id = cn.contact_id
        WHERE cn.contact_id IN (${placeholders})
        ORDER BY cn.is_pinned DESC, CASE WHEN cn.note_type = 'caution' THEN 0 ELSE 1 END, cn.created_at DESC, cn.id DESC
      `).all(...contactIds);
      for (const n of notes) {
        if (!notesByContact.has(n.contact_id)) notesByContact.set(n.contact_id, []);
        notesByContact.get(n.contact_id).push(n);
        if (n.is_pinned) pinnedNotes.push(n);
      }

      timeline = this.db.prepare(`
        SELECT i.*, c.full_name AS contact_name
        FROM interactions i
        JOIN contacts c ON c.id = i.contact_id
        WHERE i.contact_id IN (${placeholders})
        ORDER BY i.occurred_at DESC, i.id DESC
      `).all(...contactIds);
    }

    const enrichedContacts = contacts.map((c) => ({
      ...c,
      phones: phonesByContact.get(c.id) || [],
      notes: notesByContact.get(c.id) || []
    }));

    return {
      company,
      pinned_notes: pinnedNotes,
      contacts: enrichedContacts,
      timeline
    };
  }

  /**
   * Directory listing with filters, sorting, and pagination.
   */
  listContacts({
    account_manager = '',
    source_sheet = '',
    booking_status = '',
    city = '',
    followup_due = '',
    sort = 'company_name',
    dir = 'asc',
    limit = 50,
    offset = 0
  } = {}) {
    const where = [];
    const params = [];

    if (cleanText(account_manager)) {
      where.push('c.account_manager = ?');
      params.push(cleanText(account_manager));
    }
    if (cleanText(source_sheet)) {
      where.push('c.source_sheet = ?');
      params.push(cleanText(source_sheet));
    }
    if (cleanText(booking_status)) {
      if (booking_status === 'open') {
        where.push("c.booking_status IN ('not_booked', 'in_progress')");
      } else {
        where.push('c.booking_status = ?');
        params.push(cleanText(booking_status));
      }
    }
    if (cleanText(city)) {
      where.push('LOWER(comp.city) = LOWER(?)');
      params.push(cleanText(city));
    }
    if (followup_due === 'overdue') {
      where.push(`EXISTS (
        SELECT 1 FROM interactions i
        WHERE i.contact_id = c.id AND i.next_followup_at IS NOT NULL AND i.next_followup_at < date('now')
      )`);
    } else if (followup_due === 'due') {
      where.push(`EXISTS (
        SELECT 1 FROM interactions i
        WHERE i.contact_id = c.id AND i.next_followup_at IS NOT NULL AND i.next_followup_at <= date('now')
      )`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortCols = {
      company_name: 'comp.name',
      full_name: 'c.full_name',
      city: 'comp.city',
      account_manager: 'c.account_manager',
      handled_by: 'c.handled_by',
      contact_count: 'c.contact_count',
      booking_status: 'c.booking_status',
      last_contacted_at: 'c.last_contacted_at'
    };
    const orderCol = sortCols[sort] || 'comp.name';
    const orderDir = String(dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 5000);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const total = this.db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      ${whereSql}
    `).get(...params).cnt;

    const rows = this.db.prepare(`
      SELECT
        c.*,
        comp.name AS company_name,
        comp.city AS city,
        comp.address AS company_address,
        (SELECT MAX(next_followup_at) FROM interactions i WHERE i.contact_id = c.id) AS next_followup_at
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      ${whereSql}
      ORDER BY ${orderCol} ${orderDir}, c.id ASC
      LIMIT ? OFFSET ?
    `).all(...params, safeLimit, safeOffset);

    if (rows.length) {
      const ids = rows.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(',');
      const phones = this.db.prepare(`
        SELECT * FROM contact_phones WHERE contact_id IN (${placeholders}) ORDER BY is_primary DESC, id ASC
      `).all(...ids);
      const byContact = new Map();
      for (const p of phones) {
        if (!byContact.has(p.contact_id)) byContact.set(p.contact_id, []);
        byContact.get(p.contact_id).push(p);
      }
      for (const r of rows) {
        r.phones = byContact.get(r.id) || [];
      }
    }

    return { total, limit: safeLimit, offset: safeOffset, contacts: rows };
  }

  /**
   * Creates a contact, its company (if new), and its phones in one transaction.
   */
  /**
   * Shared internal contact + phone insertion used by both createContact and commitImportBatch.
   */
  #insertContactRecords({
    company,
    fullName,
    designation = null,
    emailInfo,
    branchAddress = null,
    legacySlNo = null,
    sourceSheet = null,
    updatedBy = null,
    accountManager = null,
    quickStatus = null,
    firstContactedBy = null,
    handledBy = null,
    bookingStatus = 'not_booked',
    importBatchId = null,
    parsedPhones = []
  }) {
    const info = this.db.prepare(`
      INSERT INTO contacts (
        company_id, full_name, normalized_full_name, designation, email, email_invalid,
        branch_address, legacy_sl_no, source_sheet, updated_by, account_manager,
        quick_status, first_contacted_by, handled_by, booking_status, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      company.id,
      fullName,
      fullName ? normalizePersonName(fullName) : null,
      designation,
      emailInfo.email,
      emailInfo.invalid ? 1 : 0,
      branchAddress,
      legacySlNo,
      sourceSheet,
      updatedBy,
      accountManager,
      quickStatus,
      firstContactedBy,
      handledBy,
      bookingStatus,
      importBatchId
    );

    const contactId = Number(info.lastInsertRowid);
    if (parsedPhones.length) {
      const insertPhone = this.db.prepare(`
        INSERT INTO contact_phones (contact_id, phone_number, phone_digits, is_primary, warning)
        VALUES (?, ?, ?, ?, ?)
      `);
      parsedPhones.forEach((p, idx) => {
        insertPhone.run(contactId, p.phone_number, p.phone_digits, idx === 0 ? 1 : 0, p.warning);
      });
    }
    return contactId;
  }

  createContact(payload) {
    const companyName = cleanText(payload.company_name);
    if (!companyName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Add a company name before saving', 'company_name');
    }

    const fullName = cleanText(payload.full_name) || null;
    const emailInfo = normalizeEmail(payload.email);
    const rawPhones = Array.isArray(payload.phones) ? payload.phones : (payload.phone ? [payload.phone] : []);

    const parsedPhones = [];
    for (const rp of rawPhones) {
      const str = typeof rp === 'string' ? rp : rp?.phone_number;
      if (!cleanText(str)) continue;
      const { phones, errors } = splitPhones(str);
      if (errors.length) {
        throw new AppError(400, 'INVALID_PHONE', errors[0].message, 'phones');
      }
      parsedPhones.push(...phones);
    }

    if (!fullName && parsedPhones.length === 0 && !emailInfo.email) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Add a contact name, phone number, or email before saving',
        'full_name'
      );
    }

    const bookingStatus = cleanText(payload.booking_status) || 'not_booked';
    if (!BOOKING_STATUSES.includes(bookingStatus)) {
      throw new AppError(
        400,
        'INVALID_STATUS',
        `booking_status must be one of: ${BOOKING_STATUSES.join(', ')}`,
        'booking_status'
      );
    }

    const cityInfo = normalizeCity(payload.city);

    return this.transaction(() => {
      const { company } = this.findOrCreateCompany({
        name: companyName,
        address: payload.address,
        city: cityInfo.city,
        cityNeedsReview: cityInfo.needsReview ? 1 : 0
      });

      let branchAddress = cleanText(payload.branch_address) || null;
      const suppliedAddress = cleanText(payload.address);
      if (!branchAddress && suppliedAddress && company.address && suppliedAddress !== company.address) {
        branchAddress = suppliedAddress;
      }

      const firstContactedBy = cleanText(payload.first_contacted_by) || cleanText(payload.updated_by) || null;
      const handledBy = cleanText(payload.handled_by) || firstContactedBy || null;

      const contactId = this.#insertContactRecords({
        company,
        fullName,
        designation: cleanText(payload.designation) || null,
        emailInfo,
        branchAddress,
        legacySlNo: cleanText(payload.legacy_sl_no) || null,
        sourceSheet: cleanText(payload.source_sheet) || null,
        updatedBy: cleanText(payload.updated_by) || null,
        accountManager: cleanText(payload.account_manager) || null,
        quickStatus: cleanText(payload.quick_status) || null,
        firstContactedBy,
        handledBy,
        bookingStatus,
        importBatchId: payload.import_batch_id || null,
        parsedPhones
      });

      return this.getContact(contactId);
    });
  }

  getContact(id) {
    const contact = this.db.prepare(`
      SELECT c.*, comp.name AS company_name, comp.city AS city, comp.address AS company_address
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      WHERE c.id = ?
    `).get(Number(id));

    if (!contact) {
      throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
    }

    const phones = this.db.prepare(`
      SELECT * FROM contact_phones WHERE contact_id = ? ORDER BY is_primary DESC, id ASC
    `).all(contact.id);

    const notes = this.db.prepare(`
      SELECT * FROM contact_notes WHERE contact_id = ? ORDER BY is_pinned DESC, created_at DESC
    `).all(contact.id);

    const interactions = this.db.prepare(`
      SELECT * FROM interactions WHERE contact_id = ? ORDER BY occurred_at DESC, id DESC
    `).all(contact.id);

    return { ...contact, phones, notes, interactions };
  }

  updateContact(id, patch) {
    const existing = this.getContact(id);

    if (patch.booking_status !== undefined && !BOOKING_STATUSES.includes(patch.booking_status)) {
      throw new AppError(
        400,
        'INVALID_STATUS',
        `booking_status must be one of: ${BOOKING_STATUSES.join(', ')}`,
        'booking_status'
      );
    }

    const fullName = patch.full_name !== undefined ? (cleanText(patch.full_name) || null) : existing.full_name;
    const emailInfo = patch.email !== undefined ? normalizeEmail(patch.email) : { email: existing.email, invalid: Boolean(existing.email_invalid) };

    return this.transaction(() => {
      if (patch.city !== undefined) {
        const cityInfo = normalizeCity(patch.city);
        this.db.prepare('UPDATE companies SET city = ?, city_needs_review = ? WHERE id = ?')
          .run(cityInfo.city, cityInfo.needsReview ? 1 : 0, existing.company_id);
      }

      this.db.prepare(`
        UPDATE contacts SET
          full_name = ?,
          normalized_full_name = ?,
          designation = ?,
          email = ?,
          email_invalid = ?,
          branch_address = ?,
          account_manager = ?,
          first_contacted_by = ?,
          handled_by = ?,
          booking_status = ?,
          quick_status = ?,
          updated_by = ?,
          edited_after_import = 1,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        fullName,
        fullName ? normalizePersonName(fullName) : null,
        patch.designation !== undefined ? (cleanText(patch.designation) || null) : existing.designation,
        emailInfo.email,
        emailInfo.invalid ? 1 : 0,
        patch.branch_address !== undefined ? (cleanText(patch.branch_address) || null) : existing.branch_address,
        patch.account_manager !== undefined ? (cleanText(patch.account_manager) || null) : existing.account_manager,
        patch.first_contacted_by !== undefined ? (cleanText(patch.first_contacted_by) || null) : existing.first_contacted_by,
        patch.handled_by !== undefined ? (cleanText(patch.handled_by) || null) : existing.handled_by,
        patch.booking_status !== undefined ? patch.booking_status : existing.booking_status,
        patch.quick_status !== undefined ? (cleanText(patch.quick_status) || null) : existing.quick_status,
        patch.updated_by !== undefined ? (cleanText(patch.updated_by) || null) : existing.updated_by,
        existing.id
      );

      return this.getContact(existing.id);
    });
  }

  deleteContact(id) {
    const existing = this.db.prepare('SELECT id FROM contacts WHERE id = ?').get(Number(id));
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'id');
    }
    this.db.prepare('DELETE FROM contacts WHERE id = ?').run(existing.id);
    return { deleted: true, id: existing.id };
  }

  addPhone(contactId, rawPhone) {
    const contact = this.db.prepare('SELECT id FROM contacts WHERE id = ?').get(Number(contactId));
    if (!contact) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'contact_id');

    const { phones, errors } = splitPhones(rawPhone);
    if (errors.length || phones.length === 0) {
      throw new AppError(400, 'INVALID_PHONE', errors[0]?.message || 'Enter a valid phone number (6-15 digits)', 'phone_number');
    }

    const existingCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM contact_phones WHERE contact_id = ?').get(contact.id).cnt;
    const insert = this.db.prepare(`
      INSERT INTO contact_phones (contact_id, phone_number, phone_digits, is_primary, warning)
      VALUES (?, ?, ?, ?, ?)
    `);

    const created = [];
    this.transaction(() => {
      phones.forEach((p, idx) => {
        const info = insert.run(contact.id, p.phone_number, p.phone_digits, existingCount === 0 && idx === 0 ? 1 : 0, p.warning);
        created.push(this.db.prepare('SELECT * FROM contact_phones WHERE id = ?').get(info.lastInsertRowid));
      });
      this.db.prepare('UPDATE contacts SET edited_after_import = 1, updated_at = datetime(\'now\') WHERE id = ?').run(contact.id);
    });

    return created;
  }

  updatePhone(phoneId, patch) {
    const existing = this.db.prepare('SELECT * FROM contact_phones WHERE id = ?').get(Number(phoneId));
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Phone not found', 'id');

    let phoneNumber = existing.phone_number;
    let phoneDigits = existing.phone_digits;
    let warning = existing.warning;

    if (patch.phone_number !== undefined) {
      const { phones, errors } = splitPhones(patch.phone_number);
      if (errors.length || phones.length === 0) {
        throw new AppError(400, 'INVALID_PHONE', errors[0]?.message || 'Phone number must have 6 to 15 digits', 'phone_number');
      }
      phoneNumber = phones[0].phone_number;
      phoneDigits = phones[0].phone_digits;
      warning = phones[0].warning;
    }

    this.transaction(() => {
      if (patch.is_primary) {
        this.db.prepare('UPDATE contact_phones SET is_primary = 0 WHERE contact_id = ?').run(existing.contact_id);
      }
      this.db.prepare(`
        UPDATE contact_phones SET phone_number = ?, phone_digits = ?, is_primary = ?, warning = ? WHERE id = ?
      `).run(phoneNumber, phoneDigits, patch.is_primary !== undefined ? (patch.is_primary ? 1 : 0) : existing.is_primary, warning, existing.id);
    });

    return this.db.prepare('SELECT * FROM contact_phones WHERE id = ?').get(existing.id);
  }

  deletePhone(phoneId) {
    const existing = this.db.prepare('SELECT * FROM contact_phones WHERE id = ?').get(Number(phoneId));
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Phone not found', 'id');
    this.db.prepare('DELETE FROM contact_phones WHERE id = ?').run(existing.id);
    return { deleted: true, id: existing.id };
  }

  logInteraction(contactId, payload) {
    const contact = this.db.prepare('SELECT * FROM contacts WHERE id = ?').get(Number(contactId));
    if (!contact) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'contact_id');

    const handledBy = cleanText(payload.handled_by);
    const outcome = cleanText(payload.outcome) || null;
    const summary = cleanText(payload.summary) || null;
    const nextFollowup = cleanText(payload.next_followup_at) || null;
    const occurredAt = cleanText(payload.occurred_at) || new Date().toISOString().slice(0, 19).replace('T', ' ');

    if (!outcome && !summary) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Add an outcome or summary before logging', 'outcome');
    }

    if (payload.booking_status !== undefined && !BOOKING_STATUSES.includes(payload.booking_status)) {
      throw new AppError(400, 'INVALID_STATUS', `booking_status must be one of: ${BOOKING_STATUSES.join(', ')}`, 'booking_status');
    }

    return this.transaction(() => {
      const info = this.db.prepare(`
        INSERT INTO interactions (contact_id, occurred_at, handled_by, outcome, summary, next_followup_at, import_batch_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(contact.id, occurredAt, handledBy || contact.handled_by || null, outcome, summary, nextFollowup, payload.import_batch_id || null);

      const newFirst = contact.first_contacted_by || handledBy || null;
      const newHandled = handledBy || contact.handled_by || null;
      const newStatus = payload.booking_status || contact.booking_status;

      this.db.prepare(`
        UPDATE contacts
        SET first_contacted_by = ?,
            handled_by = ?,
            booking_status = ?,
            quick_status = COALESCE(?, quick_status),
            edited_after_import = CASE WHEN ? IS NULL THEN 1 ELSE edited_after_import END
        WHERE id = ?
      `).run(newFirst, newHandled, newStatus, outcome, payload.import_batch_id || null, contact.id);

      const interaction = this.db.prepare('SELECT * FROM interactions WHERE id = ?').get(info.lastInsertRowid);
      const updatedContact = this.getContact(contact.id);
      return { interaction, contact: updatedContact };
    });
  }

  deleteInteraction(interactionId) {
    const existing = this.db.prepare('SELECT * FROM interactions WHERE id = ?').get(Number(interactionId));
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Interaction not found', 'id');

    return this.transaction(() => {
      this.db.prepare('DELETE FROM interactions WHERE id = ?').run(existing.id);
      const updatedContact = this.db.prepare('SELECT * FROM contacts WHERE id = ?').get(existing.contact_id);
      return { deleted: true, id: existing.id, contact: updatedContact };
    });
  }

  addNote(contactId, payload) {
    const contact = this.db.prepare('SELECT id FROM contacts WHERE id = ?').get(Number(contactId));
    if (!contact) throw new AppError(404, 'NOT_FOUND', 'Contact not found', 'contact_id');

    const noteType = payload.note_type || 'remark';
    if (!['remark', 'caution', 'legacy_import'].includes(noteType)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'note_type must be remark, caution, or legacy_import', 'note_type');
    }

    const body = cleanText(payload.body);
    if (!body) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Add note text before saving', 'body');
    }

    const isPinned = payload.is_pinned !== undefined ? (payload.is_pinned ? 1 : 0) : (noteType === 'caution' ? 1 : 0);

    const info = this.db.prepare(`
      INSERT INTO contact_notes (contact_id, note_type, body, is_pinned, created_by, import_batch_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(contact.id, noteType, body, isPinned, cleanText(payload.created_by) || null, payload.import_batch_id || null);

    return this.db.prepare('SELECT * FROM contact_notes WHERE id = ?').get(info.lastInsertRowid);
  }

  updateNote(noteId, patch) {
    const existing = this.db.prepare('SELECT * FROM contact_notes WHERE id = ?').get(Number(noteId));
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Note not found', 'id');

    const isPinned = patch.is_pinned !== undefined ? (patch.is_pinned ? 1 : 0) : existing.is_pinned;
    const body = patch.body !== undefined ? cleanText(patch.body) : existing.body;
    if (!body) throw new AppError(400, 'VALIDATION_ERROR', 'Note body cannot be empty', 'body');

    this.db.prepare('UPDATE contact_notes SET is_pinned = ?, body = ? WHERE id = ?').run(isPinned, body, existing.id);
    return this.db.prepare('SELECT * FROM contact_notes WHERE id = ?').get(existing.id);
  }

  getKpis() {
    const totals = this.db.prepare(`
      SELECT
        COUNT(*) AS total_contacts,
        COUNT(DISTINCT company_id) AS unique_companies,
        SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
        SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress') THEN 1 ELSE 0 END) AS open_inquiries,
        SUM(CASE WHEN booking_status = 'follow_up_later' THEN 1 ELSE 0 END) AS follow_ups,
        SUM(CASE WHEN booking_status = 'lost' THEN 1 ELSE 0 END) AS lost
      FROM contacts
    `).get();

    const overdueFollowUps = this.db.prepare(`
      SELECT COUNT(DISTINCT c.id) AS cnt
      FROM contacts c
      JOIN interactions i ON i.contact_id = c.id
      WHERE c.booking_status = 'follow_up_later'
        AND i.next_followup_at IS NOT NULL
        AND i.next_followup_at < date('now')
    `).get().cnt;

    const byAccountManager = this.db.prepare(`
      SELECT
        COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned') AS account_manager,
        COUNT(*) AS total,
        SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
        SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress', 'follow_up_later') THEN 1 ELSE 0 END) AS open
      FROM contacts
      GROUP BY COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned')
      ORDER BY total DESC
    `).all();

    const bySourceSheet = this.db.prepare(`
      SELECT
        COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct') AS source_sheet,
        COUNT(*) AS total,
        SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
        SUM(CASE WHEN booking_status IN ('not_booked', 'in_progress', 'follow_up_later') THEN 1 ELSE 0 END) AS open
      FROM contacts
      GROUP BY COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct')
      ORDER BY total DESC
    `).all();

    return {
      total_contacts: totals.total_contacts || 0,
      unique_companies: totals.unique_companies || 0,
      booked: totals.booked || 0,
      open_inquiries: totals.open_inquiries || 0,
      follow_ups: totals.follow_ups || 0,
      overdue_follow_ups: overdueFollowUps || 0,
      lost: totals.lost || 0,
      by_account_manager: byAccountManager,
      by_source_sheet: bySourceSheet
    };
  }

  getAnalyticsSummary() {
    const callActivity = this.db.prepare(`
      SELECT
        date(occurred_at, 'weekday 0', '-6 days') AS week_start,
        COUNT(*) AS total_touches,
        COUNT(DISTINCT contact_id) AS unique_contacts
      FROM interactions
      WHERE occurred_at >= datetime('now', '-84 days')
      GROUP BY week_start
      ORDER BY week_start ASC
    `).all();

    const rawFunnel = this.db.prepare(`
      SELECT booking_status, COUNT(*) AS count
      FROM contacts
      GROUP BY booking_status
    `).all();
    const funnelOrder = ['not_booked', 'in_progress', 'follow_up_later', 'booked', 'lost'];
    const funnelMap = new Map(rawFunnel.map((r) => [r.booking_status, r.count]));
    const statusFunnel = funnelOrder.map((status) => ({
      booking_status: status,
      count: funnelMap.get(status) || 0
    }));

    const byCity = this.db.prepare(`
      SELECT
        COALESCE(NULLIF(TRIM(comp.city), ''), 'Unspecified') AS city,
        COUNT(c.id) AS total_contacts,
        SUM(CASE WHEN c.booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
        SUM(CASE WHEN comp.city_needs_review = 1 THEN 1 ELSE 0 END) AS needs_review
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      GROUP BY COALESCE(NULLIF(TRIM(comp.city), ''), 'Unspecified')
      ORDER BY total_contacts DESC
      LIMIT 12
    `).all();

    const bySourceSheet = this.db.prepare(`
      SELECT
        COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct') AS source_sheet,
        COUNT(*) AS total,
        SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked,
        SUM(CASE WHEN booking_status IN ('in_progress', 'follow_up_later') THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN booking_status = 'lost' THEN 1 ELSE 0 END) AS lost
      FROM contacts
      GROUP BY COALESCE(NULLIF(TRIM(source_sheet), ''), 'Direct')
      ORDER BY total DESC
    `).all().map((r) => ({
      ...r,
      booked_rate_pct: r.total > 0 ? Number(((r.booked / r.total) * 100).toFixed(1)) : 0
    }));

    const upcomingFollowups = this.db.prepare(`
      SELECT
        c.id,
        c.company_id,
        comp.name AS company_name,
        c.full_name,
        c.account_manager,
        c.booking_status,
        substr(MAX(i.next_followup_at), 1, 10) AS due_date
      FROM interactions i
      JOIN contacts c ON c.id = i.contact_id
      JOIN companies comp ON comp.id = c.company_id
      WHERE c.booking_status NOT IN ('booked', 'lost')
        AND i.next_followup_at IS NOT NULL
        AND i.next_followup_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
      GROUP BY c.id
      ORDER BY due_date ASC
      LIMIT 25
    `).all();

    const staleLeads = this.db.prepare(`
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
        AND (c.last_contacted_at IS NULL OR c.last_contacted_at < datetime('now', '-30 days'))
      ORDER BY (c.last_contacted_at IS NOT NULL) ASC, c.last_contacted_at ASC
      LIMIT 25
    `).all();

    const byRep = this.db.prepare(`
      SELECT
        COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned') AS account_manager,
        COUNT(*) AS total_contacts,
        COALESCE(SUM(contact_count), 0) AS total_touches,
        SUM(CASE WHEN booking_status = 'booked' THEN 1 ELSE 0 END) AS booked
      FROM contacts
      GROUP BY COALESCE(NULLIF(TRIM(account_manager), ''), 'Unassigned')
      ORDER BY total_contacts DESC
    `).all().map((r) => ({
      ...r,
      booked_rate_pct: r.total_contacts > 0 ? Number(((r.booked / r.total_contacts) * 100).toFixed(1)) : 0
    }));

    const hygiene = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM contacts WHERE email_invalid = 1) AS invalid_emails,
        (SELECT COUNT(*) FROM companies WHERE city_needs_review = 1) AS cities_needing_review,
        (SELECT COUNT(*) FROM contact_notes WHERE note_type = 'caution' AND is_pinned = 1) AS pinned_cautions
    `).get();

    return {
      call_activity: callActivity,
      status_funnel: statusFunnel,
      by_city: byCity,
      by_source_sheet: bySourceSheet,
      upcoming_followups: upcomingFollowups,
      stale_leads: staleLeads,
      by_rep: byRep,
      data_hygiene: {
        invalid_emails: hygiene.invalid_emails || 0,
        cities_needing_review: hygiene.cities_needing_review || 0,
        pinned_cautions: hygiene.pinned_cautions || 0
      }
    };
  }

  getLookups() {
    const accountManagers = this.db.prepare(`
      SELECT DISTINCT account_manager AS value FROM contacts WHERE account_manager IS NOT NULL AND TRIM(account_manager) != '' ORDER BY value
    `).all().map((r) => r.value);

    const cities = this.db.prepare(`
      SELECT DISTINCT city AS value FROM companies WHERE city IS NOT NULL AND TRIM(city) != '' ORDER BY value
    `).all().map((r) => r.value);

    const sourceSheets = this.db.prepare(`
      SELECT DISTINCT source_sheet AS value FROM contacts WHERE source_sheet IS NOT NULL AND TRIM(source_sheet) != '' ORDER BY value
    `).all().map((r) => r.value);

    const people = this.db.prepare(`
      SELECT DISTINCT name AS value FROM (
        SELECT first_contacted_by AS name FROM contacts
        UNION SELECT handled_by FROM contacts
        UNION SELECT updated_by FROM contacts
        UNION SELECT account_manager FROM contacts
      ) WHERE name IS NOT NULL AND TRIM(name) != '' ORDER BY value
    `).all().map((r) => r.value);

    return {
      account_managers: accountManagers,
      cities,
      source_sheets: sourceSheets,
      people,
      booking_statuses: BOOKING_STATUSES
    };
  }

  listImportBatches() {
    return this.db.prepare(`
      SELECT * FROM import_batches ORDER BY id DESC
    `).all().map((b) => ({
      ...b,
      profile: b.profile ? JSON.parse(b.profile) : null
    }));
  }

  getCompanyMatchIndex() {
    return this.db.prepare('SELECT id, name, normalized_name FROM companies').all();
  }

  getContactCount() {
    return this.db.prepare('SELECT COUNT(*) AS cnt FROM contacts').get().cnt;
  }

  findContactByName(fullName) {
    const row = this.db.prepare('SELECT id FROM contacts WHERE full_name = ? ORDER BY id ASC LIMIT 1').get(fullName);
    return row ? this.getContact(row.id) : null;
  }

  updateBookingStatusByNames(fullNames, bookingStatus) {
    if (!BOOKING_STATUSES.includes(bookingStatus)) {
      throw new AppError(400, 'INVALID_STATUS', `booking_status must be one of: ${BOOKING_STATUSES.join(', ')}`, 'booking_status');
    }
    if (!fullNames.length) return 0;
    const placeholders = fullNames.map(() => '?').join(',');
    const info = this.db.prepare(`UPDATE contacts SET booking_status = ? WHERE full_name IN (${placeholders})`)
      .run(bookingStatus, ...fullNames);
    return info.changes;
  }

  commitImportBatch({ fileName, profile, rows, fillBlanksOnly = false }) {
    this.backupSnapshot('pre-import');

    return this.transaction(() => {
      const batchInfo = this.db.prepare(`
        INSERT INTO import_batches (file_name, rows_read, rows_imported, rows_rejected, status, profile)
        VALUES (?, ?, ?, ?, 'committed', ?)
      `).run(fileName, profile.rowsRead, profile.rowsImported, profile.rowsRejected, JSON.stringify(profile));
      const batchId = Number(batchInfo.lastInsertRowid);

      let insertedContacts = 0;
      let skippedExisting = 0;
      let updatedBlanks = 0;

      const findBySheetSl = this.db.prepare('SELECT * FROM contacts WHERE source_sheet = ? AND legacy_sl_no = ?');
      const findByCompanyPerson = this.db.prepare('SELECT * FROM contacts WHERE company_id = ? AND normalized_full_name = ?');
      const findPhones = this.db.prepare('SELECT phone_digits FROM contact_phones WHERE contact_id = ?');
      const insertNote = this.db.prepare(`
        INSERT INTO contact_notes (contact_id, note_type, body, is_pinned, created_by, import_batch_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const insertInteraction = this.db.prepare(`
        INSERT INTO interactions (contact_id, occurred_at, handled_by, outcome, summary, next_followup_at, import_batch_id)
        VALUES (?, datetime('now'), ?, ?, ?, ?, ?)
      `);

      for (const row of rows) {
        const cityInfo = normalizeCity(row.city);
        const { company } = this.findOrCreateCompany({
          name: row.company_name,
          address: row.address,
          city: cityInfo.city,
          cityNeedsReview: cityInfo.needsReview ? 1 : 0
        });

        const { phones } = splitPhones(row.contact_no);
        const emailInfo = normalizeEmail(row.email_id);
        const normPerson = row.contact_person ? normalizePersonName(row.contact_person) : null;

        let matchedContact = null;
        if (row.sl_no) {
          matchedContact = findBySheetSl.get(row.source_sheet, row.sl_no);
        }
        if (!matchedContact && normPerson) {
          const candidates = findByCompanyPerson.all(company.id, normPerson);
          if (candidates.length && phones.length) {
            const incomingDigits = new Set(phones.map((p) => p.phone_digits));
            for (const cand of candidates) {
              if (findPhones.all(cand.id).some((cp) => incomingDigits.has(cp.phone_digits))) {
                matchedContact = cand;
                break;
              }
            }
          } else if (candidates.length && phones.length === 0) {
            matchedContact = candidates[0];
          }
        }

        if (matchedContact) {
          if (fillBlanksOnly) {
            this.db.prepare(`
              UPDATE contacts SET
                designation = COALESCE(NULLIF(designation, ''), ?),
                email = COALESCE(NULLIF(email, ''), ?),
                account_manager = COALESCE(NULLIF(account_manager, ''), ?),
                updated_by = COALESCE(NULLIF(updated_by, ''), ?),
                first_contacted_by = COALESCE(NULLIF(first_contacted_by, ''), ?),
                handled_by = COALESCE(NULLIF(handled_by, ''), ?),
                quick_status = COALESCE(NULLIF(quick_status, ''), ?)
              WHERE id = ?
            `).run(
              row.designation || null,
              emailInfo.email,
              row.account_manager || null,
              row.updated_by || null,
              row.updated_by || null,
              row.updated_by || null,
              row.column1 || null,
              matchedContact.id
            );
            updatedBlanks++;
          } else {
            skippedExisting++;
          }
          continue;
        }

        let branchAddress = null;
        if (row.address && company.address && row.address !== company.address) {
          branchAddress = row.address;
        }

        const contactId = this.#insertContactRecords({
          company,
          fullName: row.contact_person || null,
          designation: row.designation || null,
          emailInfo,
          branchAddress,
          legacySlNo: row.sl_no || null,
          sourceSheet: row.source_sheet,
          updatedBy: row.updated_by || null,
          accountManager: row.account_manager || null,
          quickStatus: row.column1 || null,
          firstContactedBy: row.updated_by || null,
          handledBy: row.updated_by || null,
          bookingStatus: 'not_booked',
          importBatchId: batchId,
          parsedPhones: phones
        });

        for (const note of row.notes || []) {
          insertNote.run(contactId, note.note_type, note.body, note.is_pinned ? 1 : 0, row.updated_by || 'import', batchId);
        }

        if (row.column1 || row.nextFollowupAt || row.firstRemark) {
          insertInteraction.run(
            contactId,
            row.updated_by || null,
            row.column1 || null,
            row.firstRemark || null,
            row.nextFollowupAt || null,
            batchId
          );
        }

        insertedContacts++;
      }

      return {
        batchId,
        profile,
        insertedContacts,
        skippedExisting,
        updatedBlanks
      };
    });
  }

  rollbackImportBatch(batchId) {
    const id = Number(batchId);
    const batch = this.db.prepare('SELECT * FROM import_batches WHERE id = ?').get(id);
    if (!batch) {
      throw new AppError(404, 'NOT_FOUND', 'Import batch not found', 'batchId');
    }
    if (batch.status === 'rolled_back') {
      throw new AppError(409, 'ALREADY_ROLLED_BACK', 'This import batch has already been rolled back', 'batchId');
    }

    this.backupSnapshot(`pre-rollback-${id}`);

    return this.transaction(() => {
      const batchContacts = this.db.prepare(`
        SELECT id, company_id, full_name, edited_after_import FROM contacts WHERE import_batch_id = ?
      `).all(id);

      const keptContacts = [];
      const deletedContactIds = [];
      const candidateCompanyIds = new Set();

      const countExternalInteractions = this.db.prepare(`
        SELECT COUNT(*) AS cnt FROM interactions
        WHERE contact_id = ? AND (import_batch_id IS NULL OR import_batch_id != ?)
      `);

      for (const c of batchContacts) {
        candidateCompanyIds.add(c.company_id);
        const externalInteractions = countExternalInteractions.get(c.id, id).cnt;

        if (c.edited_after_import || externalInteractions > 0) {
          keptContacts.push({
            id: c.id,
            full_name: c.full_name,
            reason: c.edited_after_import ? 'edited_since_import' : 'new_interactions_logged'
          });
        } else {
          deletedContactIds.push(c.id);
        }
      }

      if (deletedContactIds.length) {
        const placeholders = deletedContactIds.map(() => '?').join(',');
        this.db.prepare(`DELETE FROM contacts WHERE id IN (${placeholders})`).run(...deletedContactIds);
      }

      this.db.prepare('DELETE FROM interactions WHERE import_batch_id = ?').run(id);
      this.db.prepare('DELETE FROM contact_notes WHERE import_batch_id = ?').run(id);

      let deletedCompanies = 0;
      const countRemaining = this.db.prepare('SELECT COUNT(*) AS cnt FROM contacts WHERE company_id = ?');
      const deleteCompany = this.db.prepare('DELETE FROM companies WHERE id = ?');
      for (const compId of candidateCompanyIds) {
        if (countRemaining.get(compId).cnt === 0) {
          deleteCompany.run(compId);
          deletedCompanies++;
        }
      }

      this.db.prepare("UPDATE import_batches SET status = 'rolled_back' WHERE id = ?").run(id);

      return {
        batchId: id,
        deletedContacts: deletedContactIds.length,
        deletedCompanies,
        keptContacts
      };
    });
  }

  getExportSnapshot() {
    const rows = this.db.prepare(`
      SELECT
        c.*,
        comp.name AS company_name,
        comp.address AS company_address,
        comp.city AS city
      FROM contacts c
      JOIN companies comp ON comp.id = c.company_id
      ORDER BY COALESCE(c.source_sheet, 'Sheet1'), c.id ASC
    `).all();

    const phonesByContact = new Map();
    for (const p of this.db.prepare('SELECT contact_id, phone_number FROM contact_phones ORDER BY is_primary DESC, id ASC').all()) {
      if (!phonesByContact.has(p.contact_id)) phonesByContact.set(p.contact_id, []);
      phonesByContact.get(p.contact_id).push(p.phone_number);
    }

    const notesByContact = new Map();
    for (const n of this.db.prepare('SELECT contact_id, body FROM contact_notes ORDER BY id ASC').all()) {
      if (!notesByContact.has(n.contact_id)) notesByContact.set(n.contact_id, []);
      notesByContact.get(n.contact_id).push(n.body);
    }

    return rows.map((r) => ({
      ...r,
      phones: phonesByContact.get(r.id) || [],
      notes: notesByContact.get(r.id) || []
    }));
  }
}
