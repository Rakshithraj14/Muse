-- Follow-up date per lead (calendar day YYYY-MM-DD, nullable).
ALTER TABLE leads ADD COLUMN follow_up_date TEXT;

CREATE INDEX IF NOT EXISTS leads_user_follow_up
  ON leads (user_id, follow_up_date)
  WHERE deleted_at IS NULL AND follow_up_date IS NOT NULL;

-- Custom and lead-linked reminders synced per user using the same version/cursor model as leads/events.
CREATE TABLE reminders (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  lead_id TEXT,
  title TEXT NOT NULL CHECK (length(title) > 0),
  note TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL,
  due_time TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX reminders_user_version ON reminders (user_id, version, id);
CREATE INDEX reminders_user_due ON reminders (user_id, due_date) WHERE deleted_at IS NULL;

-- Browser Web Push subscriptions (storage groundwork; sending remains off until VAPID keys are set).
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
