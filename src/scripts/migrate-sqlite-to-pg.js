/**
 * One-time migration script: copies local data/sales.db into Supabase Postgres.
 * Usage:
 *   $env:DATABASE_URL="postgresql://..."
 *   node src/scripts/migrate-sqlite-to-pg.js
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { buildPgSsl } from '../db/postgres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const sqlitePath = process.env.SQLITE_PATH || path.join(ROOT, 'data', 'sales.db');
const pgUrl = process.env.DATABASE_URL;

if (!pgUrl) {
  console.error('Error: DATABASE_URL is required.');
  process.exit(1);
}

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
const pool = new pg.Pool({
  connectionString: pgUrl,
  max: 2,
  ssl: buildPgSsl(pgUrl)
});

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Disable triggers during historical import so contact_count matches SQLite exactly
    await client.query('ALTER TABLE interactions DISABLE TRIGGER trg_interactions_after_insert');
    await client.query('ALTER TABLE interactions DISABLE TRIGGER trg_interactions_after_delete');

    const companies = sqlite.prepare('SELECT * FROM companies ORDER BY id').all();
    for (const c of companies) {
      await client.query(
        `INSERT INTO companies (id, name, normalized_name, address, city, city_needs_review, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (normalized_name) DO NOTHING`,
        [c.id, c.name, c.normalized_name, c.address, c.city, c.city_needs_review || 0, c.created_at || new Date().toISOString()]
      );
    }

    const batches = sqlite.prepare('SELECT * FROM import_batches ORDER BY id').all();
    for (const b of batches) {
      await client.query(
        `INSERT INTO import_batches (id, file_name, imported_at, rows_read, rows_imported, rows_rejected, status, profile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO NOTHING`,
        [b.id, b.file_name, b.imported_at || new Date().toISOString(), b.rows_read || 0, b.rows_imported || 0, b.rows_rejected || 0, b.status || 'committed', b.profile || null]
      );
    }

    const contacts = sqlite.prepare('SELECT * FROM contacts ORDER BY id').all();
    for (const c of contacts) {
      await client.query(
        `INSERT INTO contacts (
          id, company_id, full_name, normalized_full_name, designation, email, email_invalid,
          branch_address, legacy_sl_no, source_sheet, updated_by, account_manager,
          quick_status, first_contacted_by, handled_by, contact_count, booking_status,
          last_contacted_at, import_batch_id, edited_after_import, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
        ON CONFLICT (id) DO NOTHING`,
        [
          c.id, c.company_id, c.full_name, c.normalized_full_name, c.designation, c.email, c.email_invalid || 0,
          c.branch_address, c.legacy_sl_no, c.source_sheet, c.updated_by, c.account_manager,
          c.quick_status, c.first_contacted_by, c.handled_by, c.contact_count || 0, c.booking_status || 'not_booked',
          c.last_contacted_at || null, c.import_batch_id || null, c.edited_after_import || 0, c.created_at || new Date().toISOString(), c.updated_at || new Date().toISOString()
        ]
      );
    }

    const phones = sqlite.prepare('SELECT * FROM contact_phones ORDER BY id').all();
    for (const p of phones) {
      await client.query(
        `INSERT INTO contact_phones (id, contact_id, phone_number, phone_digits, is_primary, warning)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.contact_id, p.phone_number, p.phone_digits, p.is_primary || 0, p.warning]
      );
    }

    const interactions = sqlite.prepare('SELECT * FROM interactions ORDER BY id').all();
    for (const i of interactions) {
      await client.query(
        `INSERT INTO interactions (id, contact_id, occurred_at, handled_by, outcome, summary, next_followup_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO NOTHING`,
        [i.id, i.contact_id, i.occurred_at || new Date().toISOString(), i.handled_by, i.outcome, i.summary, i.next_followup_at, i.created_at || new Date().toISOString()]
      );
    }

    const notes = sqlite.prepare('SELECT * FROM contact_notes ORDER BY id').all();
    for (const n of notes) {
      await client.query(
        `INSERT INTO contact_notes (id, contact_id, note_type, body, is_pinned, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [n.id, n.contact_id, n.note_type, n.body, n.is_pinned || 0, n.created_by, n.created_at || new Date().toISOString()]
      );
    }

    // Reset sequences so future inserts never collide
    for (const tbl of ['import_batches', 'companies', 'contacts', 'contact_phones', 'interactions', 'contact_notes']) {
      await client.query(`SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${tbl}), 1))`);
    }

    await client.query('ALTER TABLE interactions ENABLE TRIGGER trg_interactions_after_insert');
    await client.query('ALTER TABLE interactions ENABLE TRIGGER trg_interactions_after_delete');

    await client.query('COMMIT');
    console.log(`Migration complete: ${companies.length} companies, ${contacts.length} contacts, ${phones.length} phones, ${interactions.length} interactions, ${notes.length} notes.`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    sqlite.close();
  }
}

run();
