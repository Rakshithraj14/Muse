-- AI lead score fields so existing leads can be scored and synced across devices.
ALTER TABLE leads ADD COLUMN score_rating TEXT CHECK (score_rating IN ('hot', 'warm', 'cold'));
ALTER TABLE leads ADD COLUMN score_points INTEGER CHECK (score_points BETWEEN 0 AND 100);
ALTER TABLE leads ADD COLUMN score_why TEXT;
ALTER TABLE leads ADD COLUMN score_pitch TEXT;
ALTER TABLE leads ADD COLUMN score_profile_hash TEXT;
