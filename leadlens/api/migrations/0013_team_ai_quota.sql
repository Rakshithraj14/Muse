-- Tracks which user's monthly AI quota pool paid for a scan (the owner of a running team
-- when a Free member uses the shared team pool, otherwise NULL / the user themselves).
-- ON DELETE SET NULL ensures deleting an owner leaves no dangling reference to their user id
-- in a former member's scan rows, while deleting a member cascades via user_id.
ALTER TABLE scans ADD COLUMN pool_user_id TEXT REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX scans_pool_period ON scans (pool_user_id, period, status);
