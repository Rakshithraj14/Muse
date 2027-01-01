-- Roadmap #7: AI post-event summary stored as JSON on events.
ALTER TABLE events ADD COLUMN ai_summary TEXT;

-- Roadmap #8: Favourite and archive state on leads.
ALTER TABLE leads ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1));
ALTER TABLE leads ADD COLUMN archived_at TEXT;

CREATE INDEX IF NOT EXISTS leads_user_fav_arch
  ON leads (user_id, is_favorite, archived_at)
  WHERE deleted_at IS NULL;

-- Roadmap #9: Profile photo and Calendly link on e-visiting cards (linkedin already exists from 0014).
ALTER TABLE cards ADD COLUMN photo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD COLUMN calendly TEXT NOT NULL DEFAULT '';
