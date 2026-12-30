-- Migration 002 (PostgreSQL / Supabase): Optional B2B resort sales analytics fields (Wave 2)
-- Safe, additive migration — all new columns are nullable or defaulted so existing records stay intact.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS estimated_value NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS room_nights INTEGER CHECK (room_nights IS NULL OR room_nights >= 0),
  ADD COLUMN IF NOT EXISTS event_date DATE,
  ADD COLUMN IF NOT EXISTS lost_reason TEXT
    CHECK (
      lost_reason IS NULL
      OR lost_reason IN ('price', 'dates_unavailable', 'no_response', 'competitor', 'budget_cut', 'other')
    );

CREATE INDEX IF NOT EXISTS idx_contacts_event_date ON contacts(event_date);
CREATE INDEX IF NOT EXISTS idx_contacts_lost_reason ON contacts(lost_reason) WHERE booking_status = 'lost';
