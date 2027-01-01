-- Card photos read on the device per calendar month (UTC). Null means no limit.
ALTER TABLE plans ADD COLUMN ocr_scans_per_month INTEGER CHECK (ocr_scans_per_month >= 0);
-- Free has 10 of these, and no AI at all.
UPDATE plans SET ocr_scans_per_month = 10, scans_per_month = 0 WHERE id = 'free';

-- One row per photo that gave contact details while the user had a limit, under an id made on the
-- device. The rows are the counter, so sending the same one again counts once.
CREATE TABLE ocr_scans (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  -- Calendar month in UTC, e.g. "2026-12".
  period TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX ocr_scans_period ON ocr_scans (user_id, period);
