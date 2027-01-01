-- A team has one owner, and everyone else is a member. The CHECKs of these tables still allow
-- "manager", as SQLite cannot change them, but nothing writes it any more.
UPDATE workspace_members SET role = 'member' WHERE role = 'manager';
UPDATE workspace_invites SET role = 'member' WHERE role = 'manager';
-- What managers sent out. Only the owner invites now.
DELETE FROM workspace_invites WHERE accepted_at IS NULL
  AND invited_by != (SELECT owner_id FROM workspaces WHERE id = workspace_id);
DELETE FROM workspace_links
  WHERE created_by != (SELECT owner_id FROM workspaces WHERE id = workspace_id);

-- The owner offers the team to a member, who becomes the owner by accepting. One offer at a time.
CREATE TABLE workspace_transfers (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  from_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
