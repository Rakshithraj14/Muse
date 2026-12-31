-- Follow-up email sequences (day 0 / 3 / 7) linked to leads.
CREATE TABLE followup_sequences (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'replied', 'stopped', 'completed')),
  replied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, lead_id) REFERENCES leads (user_id, id) ON DELETE CASCADE
);

-- At most one active sequence per lead, enforced atomically by SQLite.
CREATE UNIQUE INDEX followup_sequences_active_lead
  ON followup_sequences (user_id, lead_id)
  WHERE status = 'active';

CREATE TABLE followup_steps (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sequence_id TEXT NOT NULL,
  day INTEGER NOT NULL CHECK (day IN (0, 3, 7)),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'sending', 'sent', 'stopped', 'failed')),
  scheduled_for TEXT NOT NULL,
  sent_at TEXT,
  provider_message_id TEXT,
  PRIMARY KEY (user_id, sequence_id, day),
  FOREIGN KEY (user_id, sequence_id) REFERENCES followup_sequences (user_id, id) ON DELETE CASCADE
);

CREATE INDEX followup_steps_sequence ON followup_steps (user_id, sequence_id);
