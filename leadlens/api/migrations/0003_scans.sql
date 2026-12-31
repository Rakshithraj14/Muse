-- What the user sells and to whom. AI scans score leads against it.
CREATE TABLE company_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  company TEXT NOT NULL,
  offering TEXT NOT NULL,
  ideal_customer TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One row per AI scan, under an id made on the device. The rows are the quota counter: a scan
-- is only added while fewer than the plan allows are pending or done.
CREATE TABLE scans (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  -- Calendar month in UTC, e.g. "2026-12".
  period TEXT NOT NULL,
  -- Failed scans do not count. Nor do pending ones after a while: their request died.
  status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')),
  started_at TEXT NOT NULL,
  -- JSON, to answer a repeated request without a second scan.
  result TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX scans_period ON scans (user_id, period, status);
