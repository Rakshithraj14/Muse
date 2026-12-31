import type { Card, HideableField, PublicCard } from "@leadlens/shared";
import { HttpError } from "../http";

const TEXT_FIELDS = ["name", "title", "company", "phone", "email", "website", "location", "bio"] as const;

type CardRow = Record<(typeof TEXT_FIELDS)[number], string> & {
  user_id: string;
  slug: string;
  visibility: Card["visibility"];
  hidden_fields: string;
  lead_form: number;
};

export async function findCard(db: D1Database, userId: string): Promise<Card | null> {
  const row = await db.prepare("SELECT * FROM cards WHERE user_id = ?1").bind(userId).first<CardRow>();
  return row && toCard(row);
}

/** Creates or replaces the user's card in one statement. */
export async function saveCard(db: D1Database, userId: string, card: Card): Promise<Card> {
  const columns = ["slug", "visibility", "hidden_fields", "lead_form", ...TEXT_FIELDS];
  try {
    const row = await db
      .prepare(
        `INSERT INTO cards (user_id, created_at, updated_at, ${columns.join(", ")})
         VALUES (?1, ?2, ?2, ${columns.map((_, i) => `?${i + 3}`).join(", ")})
         ON CONFLICT (user_id) DO UPDATE SET updated_at = excluded.updated_at,
           ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}
         RETURNING *`,
      )
      .bind(
        userId,
        new Date().toISOString(),
        card.slug,
        card.visibility,
        JSON.stringify([...new Set(card.hiddenFields)]),
        card.leadForm ? 1 : 0,
        ...TEXT_FIELDS.map((field) => card[field]),
      )
      .first<CardRow>();
    return toCard(row!);
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: cards\.slug/.test(error.message)) {
      throw new HttpError(409, "slug_taken", "This address is already in use. Choose another one.");
    }
    throw error;
  }
}

export async function deleteCard(db: D1Database, userId: string): Promise<void> {
  await db.prepare("DELETE FROM cards WHERE user_id = ?1").bind(userId).run();
}

/** A private card looks exactly like one that does not exist. */
export async function findPublicCard(
  db: D1Database,
  slug: string,
): Promise<{ ownerId: string; card: PublicCard } | null> {
  const row = await db
    .prepare("SELECT * FROM cards WHERE slug = ?1 AND visibility IN ('public', 'unlisted')")
    .bind(slug.toLowerCase())
    .first<CardRow>();
  if (!row) return null;
  const { hiddenFields, visibility, ...shown } = toCard(row);
  for (const field of hiddenFields) shown[field] = "";
  return { ownerId: row.user_id, card: { ...shown, isListed: visibility === "public" } };
}

function toCard(row: CardRow): Card {
  return {
    slug: row.slug,
    visibility: row.visibility,
    hiddenFields: JSON.parse(row.hidden_fields) as HideableField[],
    leadForm: row.lead_form === 1,
    name: row.name,
    title: row.title,
    company: row.company,
    phone: row.phone,
    email: row.email,
    website: row.website,
    location: row.location,
    bio: row.bio,
  };
}
