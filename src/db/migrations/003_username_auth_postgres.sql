-- Migration 003 (PostgreSQL / Supabase): Username login & profile support

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS username TEXT;

-- Enforce case-insensitive uniqueness on non-null usernames
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_username_lower
  ON user_profiles (LOWER(username))
  WHERE username IS NOT NULL;
