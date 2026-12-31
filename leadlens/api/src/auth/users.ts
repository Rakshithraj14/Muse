import type { User } from "@leadlens/shared";
import type { GoogleProfile } from "./google";

interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  created_at: string;
}

/**
 * Creates the user on first sign-in and refreshes the profile on later ones. One statement,
 * so two first sign-ins at once still make one user.
 */
export async function saveUser(db: D1Database, profile: GoogleProfile): Promise<User> {
  const row = await db
    .prepare(
      `INSERT INTO users (id, google_sub, email, name, avatar_url, created_at, updated_at)
       VALUES (?1, ?2, ?3, COALESCE(?4, ''), ?5, ?6, ?6)
       ON CONFLICT (google_sub) DO UPDATE SET
         email = excluded.email,
         name = COALESCE(?4, name),
         avatar_url = COALESCE(?5, avatar_url),
         updated_at = excluded.updated_at
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      profile.sub,
      profile.email,
      profile.name,
      profile.avatarUrl,
      new Date().toISOString(),
    )
    .first<UserRow>();
  if (!row) throw new Error("The user was not saved.");
  return toUser(row);
}

export async function findUser(db: D1Database, id: string): Promise<User | null> {
  const row = await db.prepare("SELECT * FROM users WHERE id = ?1").bind(id).first<UserRow>();
  return row && toUser(row);
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
  };
}
