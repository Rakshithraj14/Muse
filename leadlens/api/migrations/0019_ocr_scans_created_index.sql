-- Support monthly free-scan cycles anchored to users.created_at instead of calendar month.
CREATE INDEX IF NOT EXISTS ocr_scans_created ON ocr_scans (user_id, created_at);
