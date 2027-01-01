import { HttpError } from "../http";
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
/** The device waits for the answer, and sends its other changes only after it. */
const MAX_WAIT_MS = 3_000;

/**
 * After a lead was deleted. Never throws, as the lead is gone either way and its device does not ask
 * twice. What cannot be removed now keeps its key in the database, and goes with the user's next deletion.
 */
export async function removePhotosOfDeletedLeads(env: Env, userId: string, lead: { id: string }): Promise<void> {
  const bucket = photoBucket(env);
  if (!bucket) return;
  const ownKey = photoKeyFor(userId, lead.id);
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, photo_key AS photoKey FROM leads
       WHERE user_id = ?1 AND deleted_at IS NOT NULL AND photo_key IS NOT NULL
       LIMIT ${MAX_DELETED_AT_ONCE - 1}`,
    )
      .bind(userId)
      .all<{ id: string; photoKey: string }>();
    // A failed upload can leave a photo that the lead does not know about.
    const keys = new Set([ownKey, ...results.map(({ photoKey }) => photoKey)]);
    try {
      await inTime(bucket.delete([...keys]));
    } catch (error) {
      // Noted for the next time, as the lead may not know about its photo.
      await env.DB.prepare(
        "UPDATE leads SET photo_key = ?3 WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NOT NULL",
      )
        .bind(userId, lead.id, ownKey)
        .run();
      throw error;
    }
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

/**
 * For an account that is being deleted. Goes by what is in the bucket, as a photo can be there without
 * its lead knowing. Throws unless all of them are gone.
 */
export async function removeAllPhotos(env: Env, userId: string): Promise<void> {
  const bucket = photoBucket(env);
  try {
    if (!bucket) {
      const known = await env.DB.prepare("SELECT 1 FROM leads WHERE user_id = ?1 AND photo_key IS NOT NULL")
        .bind(userId)
        .first();
      if (known) throw new Error("There are photos, but the PHOTOS R2 binding is missing.");
      return;
    }
    // Always the first page, as what was on it is gone the next time.
    for (;;) {
      const { objects, truncated } = await inTime(
        bucket.list({ prefix: photoKeyFor(userId, ""), limit: MAX_DELETED_AT_ONCE }),
      );
      if (objects.length > 0) await inTime(bucket.delete(objects.map(({ key }) => key)));
      if (!truncated) return;
    }
  } catch (error) {
    console.error(`Photos of user ${userId} could not be removed.`, error);
    throw new HttpError(503, "storage_unavailable", "Your photos could not be removed just now. Please try again shortly.", {}, {
      "Retry-After": "5",
    });
  }
}

async function inTime<Result>(work: Promise<Result>): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Photo storage took too long.")), MAX_WAIT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
