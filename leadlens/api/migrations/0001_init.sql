-- Times are ISO 8601 text in UTC with milliseconds, so they sort as text.
-- An empty string in a contact field means "not found", as in the web app.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  -- Google's stable account id. An email address can move to another account.
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Ids of events and leads are made on the device, so they are only unique per user.
--
-- version: the user's change counter for the table, taken anew on every write. It tells
-- whether a device edited the latest copy, and it is the cursor for fetching changes.
-- updated_at cannot be that cursor: an offline edit can arrive long after it was made.
--
-- Deleted rows stay, with deleted_at set, so other devices learn about the deletion.

CREATE TABLE events (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  location TEXT NOT NULL,
  -- Object key in R2. Set by the server only.
  poster_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX events_changes ON events (user_id, version, id);

CREATE TABLE leads (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT NOT NULL,
  website TEXT NOT NULL,
  notes TEXT NOT NULL,
  status TEXT NOT NULL,
  event_id TEXT,
  -- Object key in R2. Set by the server only.
  photo_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (user_id, id),
  -- Includes the user, so a lead can never point at another user's event.
  FOREIGN KEY (user_id, event_id) REFERENCES events (user_id, id)
);

CREATE INDEX leads_changes ON leads (user_id, version, id);
CREATE INDEX leads_event ON leads (user_id, event_id);
