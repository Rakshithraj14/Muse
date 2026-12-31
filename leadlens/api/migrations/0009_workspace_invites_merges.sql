-- Invites end after a while, workspaces can have one open join link, and duplicates in the
-- shared pool can be merged.

ALTER TABLE workspace_invites ADD COLUMN expires_at TEXT;
UPDATE workspace_invites SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+7 days');

-- Anyone who has the link can join as a member until it ends or is replaced.
CREATE TABLE workspace_links (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- A merged lead leaves the pool but stays in the list of the person who scanned it. The row
-- keeps that person's credit, and stops a repeated share request from bringing it back.
CREATE TABLE workspace_lead_merges (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  kept_user_id TEXT NOT NULL,
  kept_lead_id TEXT NOT NULL,
  -- Made anew for each merge, so its later statements only run if the first one did.
  merge_id TEXT NOT NULL,
  merged_by TEXT NOT NULL,
  merged_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, lead_id),
  FOREIGN KEY (user_id, lead_id) REFERENCES leads (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (kept_user_id, kept_lead_id) REFERENCES leads (user_id, id) ON DELETE CASCADE
);

CREATE INDEX workspace_lead_merges_kept ON workspace_lead_merges (workspace_id, kept_user_id, kept_lead_id);
CREATE INDEX workspace_lead_merges_lead ON workspace_lead_merges (user_id, lead_id);
CREATE INDEX workspace_lead_merges_merge ON workspace_lead_merges (merge_id);
