-- Team workspaces behind WORKSPACES_ENABLED feature flag.
-- Per-seat limit, shared lead pool, and scanned-by attribution.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'team' CHECK (plan IN ('free', 'pro', 'team')),
  seat_limit INTEGER NOT NULL DEFAULT 5 CHECK (seat_limit >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'member')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX workspace_members_user ON workspace_members (user_id);

CREATE TABLE workspace_invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('manager', 'member')),
  invited_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  UNIQUE (workspace_id, email)
);

CREATE INDEX workspace_invites_email ON workspace_invites (email);

ALTER TABLE leads ADD COLUMN workspace_id TEXT REFERENCES workspaces (id) ON DELETE SET NULL;
ALTER TABLE leads ADD COLUMN scanned_by TEXT REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX leads_workspace ON leads (workspace_id, updated_at) WHERE workspace_id IS NOT NULL;
