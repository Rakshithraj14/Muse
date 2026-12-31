import type { Plan, User } from "@leadlens/shared";
import { planAt } from "../billing/entitlement";
import type { GoogleProfile } from "./google";

interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  created_at: string;
  current_plan: Plan;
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
       RETURNING id`,
    )
    .bind(
      crypto.randomUUID(),
      profile.sub,
      profile.email,
      profile.name,
      profile.avatarUrl,
      new Date().toISOString(),
    )
    .first<{ id: string }>();
  const user = row && (await findUser(db, row.id));
  if (!user) throw new Error("The user was not saved.");
  return user;
}

export async function findUser(db: D1Database, id: string): Promise<User | null> {
  const row = await db
    .prepare(`SELECT *, ${planAt("?2")} AS current_plan FROM users WHERE id = ?1`)
    .bind(id, new Date().toISOString())
    .first<UserRow>();
  return row && toUser(row);
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatar_url,
    plan: row.current_plan,
    createdAt: row.created_at,
  };
}
