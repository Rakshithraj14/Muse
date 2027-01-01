-- Asking the AI to allocate scoring points is limited per hour like company profile lookups, each on its own.
ALTER TABLE company_profile_lookups ADD COLUMN kind TEXT NOT NULL DEFAULT 'profile'
  CHECK (kind IN ('profile', 'allocation'));
