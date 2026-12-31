-- Migration 001 (PostgreSQL / Supabase): Resort Sales DBMS with RBAC

CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  username TEXT,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_username_lower
  ON user_profiles (LOWER(username))
  WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS companies (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  address TEXT,
  city TEXT,
  city_needs_review INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS import_batches (
  id BIGSERIAL PRIMARY KEY,
  file_name TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_imported INTEGER NOT NULL DEFAULT 0,
  rows_rejected INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'rolled_back')),
  profile TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  full_name TEXT,
  normalized_full_name TEXT,
  designation TEXT,
  email TEXT,
  email_invalid INTEGER NOT NULL DEFAULT 0,
  branch_address TEXT,
  legacy_sl_no TEXT,
  source_sheet TEXT,
  updated_by TEXT,
  account_manager TEXT,
  quick_status TEXT,
  first_contacted_by TEXT,
  handled_by TEXT,
  contact_count INTEGER NOT NULL DEFAULT 0,
  booking_status TEXT NOT NULL DEFAULT 'not_booked'
    CHECK (booking_status IN ('not_booked', 'in_progress', 'follow_up_later', 'booked', 'lost')),
  last_contacted_at TIMESTAMPTZ,
  import_batch_id BIGINT REFERENCES import_batches(id) ON DELETE SET NULL,
  edited_after_import INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_phones (
  id BIGSERIAL PRIMARY KEY,
  contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  phone_number TEXT NOT NULL,
  phone_digits TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  warning TEXT
);

CREATE TABLE IF NOT EXISTS interactions (
  id BIGSERIAL PRIMARY KEY,
  contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled_by TEXT,
  outcome TEXT,
  summary TEXT,
  next_followup_at TEXT,
  import_batch_id BIGINT REFERENCES import_batches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_notes (
  id BIGSERIAL PRIMARY KEY,
  contact_id BIGINT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  note_type TEXT NOT NULL CHECK (note_type IN ('remark', 'caution', 'legacy_import')),
  body TEXT NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  import_batch_id BIGINT REFERENCES import_batches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Maintain contact_count and last_contacted_at automatically
CREATE OR REPLACE FUNCTION fn_interactions_after_insert()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE contacts
  SET
    contact_count = contact_count + 1,
    last_contacted_at = CASE
      WHEN last_contacted_at IS NULL OR NEW.occurred_at > last_contacted_at THEN NEW.occurred_at
      ELSE last_contacted_at
    END,
    updated_at = NOW()
  WHERE id = NEW.contact_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_interactions_after_insert ON interactions;
CREATE TRIGGER trg_interactions_after_insert
AFTER INSERT ON interactions
FOR EACH ROW EXECUTE FUNCTION fn_interactions_after_insert();

CREATE OR REPLACE FUNCTION fn_interactions_after_delete()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE contacts
  SET
    contact_count = GREATEST(0, contact_count - 1),
    last_contacted_at = (
      SELECT MAX(occurred_at) FROM interactions WHERE contact_id = OLD.contact_id
    ),
    updated_at = NOW()
  WHERE id = OLD.contact_id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_interactions_after_delete ON interactions;
CREATE TRIGGER trg_interactions_after_delete
AFTER DELETE ON interactions
FOR EACH ROW EXECUTE FUNCTION fn_interactions_after_delete();

-- Auto-create user_profiles row on new Supabase Auth user (defaults to read-only member)
CREATE OR REPLACE FUNCTION fn_handle_new_auth_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.user_profiles (id, email, display_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
    'member'
  )
  ON CONFLICT (email) DO UPDATE SET
    id = EXCLUDED.id,
    display_name = EXCLUDED.display_name;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_on_auth_user_created ON auth.users;
CREATE TRIGGER trg_on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION fn_handle_new_auth_user();

-- Indexes for search, directory filtering, and timelines
CREATE INDEX IF NOT EXISTS idx_contacts_company_id ON contacts(company_id);
CREATE INDEX IF NOT EXISTS idx_contacts_account_manager ON contacts(account_manager);
CREATE INDEX IF NOT EXISTS idx_contacts_booking_status ON contacts(booking_status);
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email);
CREATE INDEX IF NOT EXISTS idx_contacts_source_sheet_sl ON contacts(source_sheet, legacy_sl_no);
CREATE INDEX IF NOT EXISTS idx_contacts_norm_name ON contacts(normalized_full_name);

CREATE INDEX IF NOT EXISTS idx_contact_phones_digits ON contact_phones(phone_digits);
CREATE INDEX IF NOT EXISTS idx_contact_phones_contact_id ON contact_phones(contact_id);

CREATE INDEX IF NOT EXISTS idx_interactions_contact_occurred ON interactions(contact_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_interactions_next_followup ON interactions(next_followup_at);

CREATE INDEX IF NOT EXISTS idx_contact_notes_contact_pinned ON contact_notes(contact_id, is_pinned DESC);

-- Enable Row Level Security (server connects via Transaction Pooler as postgres/service role)
-- Denying direct anon PostgREST access keeps customer data private behind authenticated API routes.
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_notes ENABLE ROW LEVEL SECURITY;

-- Example: Promote an existing user to admin after inviting them in Supabase Dashboard:
-- UPDATE public.user_profiles SET role = 'admin', display_name = 'Your Name' WHERE email = 'you@company.com';
