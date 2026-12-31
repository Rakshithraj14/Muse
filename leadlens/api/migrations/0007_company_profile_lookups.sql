-- Rate-limit log for POST /ai/company-profile lookups per user.
CREATE TABLE company_profile_lookups (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE INDEX company_profile_lookups_user_time ON company_profile_lookups (user_id, created_at);
