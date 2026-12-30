# Domain Glossary — Resort Sales DBMS (Phase 1)

Shared domain language for the codebase, API, and UI.

- **Company**: A real-world client organization (`companies`). Deduplicated by `normalized_name` (lowercase, punctuation and legal suffixes stripped). Holds primary `address` and canonical `city`.
- **Contact**: A person (or company-only record) at a Company (`contacts`). Carries ownership (`first_contacted_by`, `handled_by`, `account_manager`), `booking_status`, `contact_count`, `quick_status`, `legacy_sl_no`, `source_sheet`, and `import_batch_id`.
- **Contact Phone**: A phone number belonging to a Contact (`contact_phones`). Stores both raw `phone_number` and `phone_digits` (digits only) plus `is_primary`. Multi-number cells (`a/b`) split into separate rows.
- **Interaction**: A single logged call, visit, or message (`interactions`) with `occurred_at`, `handled_by`, `outcome`, `summary`, and optional `next_followup_at`. Inserting or deleting an interaction updates `contacts.contact_count` via database trigger.
- **Contact Note**: A `remark`, `caution`, or verbatim `legacy_import` note attached to a Contact (`contact_notes`). Pinned cautions surface in the top banner of the Company drawer.
- **Import Batch**: A logged workbook or CSV import run (`import_batches`) with counts (`rows_read`, `rows_imported`, `rows_rejected`), `status`, and `profile` JSON. Enables idempotent repeat imports and safe rollback.
- **Booking Status**: One of five enforced states on a Contact: `not_booked`, `in_progress`, `follow_up_later`, `booked`, `lost`.
- **Source Sheet**: The originating workbook tab name (`Sales`, `Sarah`, `Dolly`, `Sheet1`, `AYS Inquiries`, or custom CSV sheet name).
- **Account Manager**: The salesperson owning the relationship (e.g., `Monica`, `Kavita`, `Kaushik`), imported from `A/C maneger` / `A/C manager`.
- **First Contacted By**: Who reached the Contact first; set once from the first interaction or import's `Updated By` and changed only by explicit edit.
- **Handled By**: Who is following up now; defaults to the person logging the latest interaction.
- **Contact Count**: Total interactions logged for a Contact, maintained automatically by database triggers (SQLite in local mode, PL/pgSQL in Supabase Postgres). Company contact count is computed on read as the sum across its contacts.
