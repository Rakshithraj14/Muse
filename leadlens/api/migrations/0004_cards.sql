-- The user's e-visiting card, one each. An empty string means "not given".
CREATE TABLE cards (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- Address of the public page: /c/<slug>.
  slug TEXT NOT NULL UNIQUE,
  -- "unlisted" is public, but asks search engines to stay away.
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'unlisted', 'private')),
  -- JSON list of fields that are kept but not shown.
  hidden_fields TEXT NOT NULL,
  lead_form INTEGER NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  website TEXT NOT NULL,
  location TEXT NOT NULL,
  bio TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Leads that visitors left on a card, to limit how many can be sent. The leads themselves are
-- in the leads table.
CREATE TABLE card_leads (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL,
  -- Keyed hash of the sender's IP address, or null if it is not known.
  sender TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lead_id)
);

CREATE INDEX card_leads_recent ON card_leads (user_id, created_at);
