-- Scheduled Gmail mail by rating: OAuth connection (encrypted refresh token), schedule settings,
-- rating-based templates, send queue with retry/stop-on-reply, and suppression list.

CREATE TABLE gmail_connections (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  gmail_email TEXT NOT NULL,
  scope TEXT NOT NULL,
  -- AES-256-GCM encrypted envelope: v1:<iv_b64>:<ct_b64>. Never exposed via API or export.
  encrypted_refresh_token TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('connected', 'revoked', 'error')),
  last_error TEXT,
  last_error_code TEXT,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_reply_check_at TEXT
);

-- Short-lived CSRF state tokens for the Gmail OAuth authorization code flow.
CREATE TABLE mail_oauth_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX mail_oauth_states_user ON mail_oauth_states (user_id);

CREATE TABLE mail_schedule_settings (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  days_of_week_json TEXT NOT NULL,
  send_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  daily_cap INTEGER NOT NULL DEFAULT 30 CHECK (daily_cap BETWEEN 1 AND 200),
  ratings_json TEXT NOT NULL,
  preview_confirmed_at TEXT,
  unsubscribe_text TEXT NOT NULL,
  links_json TEXT NOT NULL,
  templates_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE mail_suppression_list (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribe', 'bounce', 'manual', 'reply')),
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, email)
);

CREATE INDEX mail_suppression_user_created ON mail_suppression_list (user_id, created_at);

CREATE TABLE mail_queue (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  lead_id TEXT,
  lead_name TEXT NOT NULL DEFAULT '',
  to_email TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('hot', 'warm', 'cold')),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  unsubscribe_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'retry', 'failed', 'stopped', 'suppressed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  scheduled_for TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  sent_at TEXT,
  -- Local calendar day (YYYY-MM-DD in user's timezone) used for daily cap counting.
  sent_day TEXT,
  last_error TEXT,
  last_error_code TEXT,
  gmail_message_id TEXT,
  gmail_thread_id TEXT,
  replied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- At most one active queued email per lead at a time (atomic duplicate protection).
CREATE UNIQUE INDEX mail_queue_active_lead
  ON mail_queue (user_id, lead_id)
  WHERE status IN ('pending', 'sending', 'retry') AND lead_id IS NOT NULL;

CREATE INDEX mail_queue_due ON mail_queue (status, next_attempt_at);
CREATE INDEX mail_queue_user_sent_day ON mail_queue (user_id, sent_day, status);
CREATE INDEX mail_queue_user_lead ON mail_queue (user_id, lead_id);
