import type { Env } from "../router";

/** Each lead has one place for its photo, so a new upload replaces the last one. */
export function photoKeyFor(userId: string, leadId: string): string {
  return `leads/${userId}/${leadId}`;
}

/** Without a binding, for instance before the bucket is created, photos are turned off. */
export function photoBucket({ PHOTOS }: Env): R2Bucket | null {
  return PHOTOS && typeof PHOTOS.put === "function" ? PHOTOS : null;
}

/** R2 takes no more than this in one call. */
const MAX_DELETED_AT_ONCE = 1000;

/**
 * After a lead was deleted. Never throws, as the lead is gone either way and its device does not ask
 * twice. What cannot be removed now keeps its key in the database, and goes with the user's next deletion.
 */
export async function removePhotosOfDeletedLeads(env: Env, userId: string, lead: { id: string }): Promise<void> {
  const bucket = photoBucket(env);
  if (!bucket) return;
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, photo_key AS photoKey FROM leads
       WHERE user_id = ?1 AND deleted_at IS NOT NULL AND photo_key IS NOT NULL
       LIMIT ${MAX_DELETED_AT_ONCE - 1}`,
    )
      .bind(userId)
      .all<{ id: string; photoKey: string }>();
    // A failed upload can leave a photo that the lead does not know about.
    const keys = new Set([photoKeyFor(userId, lead.id), ...results.map(({ photoKey }) => photoKey)]);
    await bucket.delete([...keys]);
    if (results.length === 0) return;
    await env.DB.prepare(
      `UPDATE leads SET photo_key = NULL
       WHERE user_id = ?1 AND deleted_at IS NOT NULL AND id IN (SELECT value FROM json_each(?2))`,
    )
      .bind(userId, JSON.stringify(results.map(({ id }) => id)))
      .run();
  } catch (error) {
    console.error(`Photos of deleted leads of user ${userId} were not all removed.`, error);
  }
}
