import type { SyncedLead } from "@leadlens/shared";
import { HttpError } from "../http";
import type { Env } from "../router";
import { leads } from "../routes/leads";
import { nextVersion, type SyncRow } from "../sync/store";

export const MAX_PHOTO_BYTES = 4_200_000;

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function photoKeyFor(userId: string, leadId: string): string {
  return `leads/${userId}/${leadId}`;
}

/** Checks that the first bytes match the declared image type. */
export function matchesImageType(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }
  return false;
}

export function normalizeImageType(contentType: string | null): string {
  const mimeType = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  if (!ALLOWED_TYPES.has(mimeType)) {
    throw new HttpError(415, "unsupported_media_type", "Upload a JPEG, PNG or WebP image.");
  }
  return mimeType;
}

export async function readPhotoBytes(request: Request): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "too_large", "Photo must be at most 4 MB.");
  if (Number(request.headers.get("Content-Length")) > MAX_PHOTO_BYTES) throw tooLarge();
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new HttpError(400, "empty_photo", "No image data was received.");
  }
  if (buffer.byteLength > MAX_PHOTO_BYTES) throw tooLarge();
  return new Uint8Array(buffer);
}

function requireBucket(env: Env): R2Bucket {
  if (!env.PHOTOS || typeof env.PHOTOS.put !== "function") {
    console.error("Photo storage is off: PHOTOS R2 binding is missing.");
    throw new HttpError(503, "storage_unavailable", "Photo storage is not available right now.");
  }
  return env.PHOTOS;
}

function storageUnavailable(): HttpError {
  return new HttpError(503, "storage_unavailable", "Photo storage is temporarily unavailable.", {}, {
    "Retry-After": "5",
  });
}

export async function uploadLeadPhoto(
  env: Env,
  userId: string,
  leadId: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ lead: SyncedLead; photoKey: string }> {
  const bucket = requireBucket(env);
  if (!matchesImageType(bytes, mimeType)) {
    throw new HttpError(400, "invalid_image", "The file does not match its image type.");
  }

  const existing = await env.DB.prepare(
    "SELECT id FROM leads WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL",
  )
    .bind(userId, leadId)
    .first<{ id: string }>();
  if (!existing) throw new HttpError(404, "not_found", "Lead not found.");

  const key = photoKeyFor(userId, leadId);
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType: mimeType } });
  } catch (error) {
    console.error("R2 photo upload failed.", error);
    throw storageUnavailable();
  }

  let updated: SyncRow | null;
  try {
    updated = await env.DB.prepare(
      `UPDATE leads
       SET photo_key = ?3, version = ${nextVersion("leads")}
       WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL
       RETURNING *`,
    )
      .bind(userId, leadId, key)
      .first<SyncRow>();
  } catch (error) {
    // Keep R2 tidy if the database write failed; ignore cleanup error so original error surfaces.
    await bucket.delete(key).catch((cleanupError: unknown) => {
      console.error("Failed to remove orphan R2 photo after DB error.", cleanupError);
    });
    throw error;
  }

  if (!updated) {
    // Lead was deleted between check and update; clean up the uploaded object.
    await bucket.delete(key).catch((cleanupError: unknown) => {
      console.error("Failed to remove R2 photo for deleted lead.", cleanupError);
    });
    throw new HttpError(404, "not_found", "Lead not found.");
  }

  return { lead: leads.toItem(updated), photoKey: key };
}

export async function getLeadPhoto(
  env: Env,
  userId: string,
  leadId: string,
): Promise<Response> {
  const bucket = requireBucket(env);
  const row = await env.DB.prepare(
    "SELECT photo_key FROM leads WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL",
  )
    .bind(userId, leadId)
    .first<{ photo_key: string | null }>();
  if (!row || !row.photo_key) throw new HttpError(404, "photo_not_found", "No photo is stored for this lead.");

  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(row.photo_key);
  } catch (error) {
    console.error("R2 photo fetch failed.", error);
    throw storageUnavailable();
  }
  if (!object) throw new HttpError(404, "photo_not_found", "No photo is stored for this lead.");

  const headers = new Headers();
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "image/jpeg");
  headers.set("ETag", object.httpEtag);
  return new Response(object.body, { status: 200, headers });
}

export async function deleteLeadPhoto(
  env: Env,
  userId: string,
  leadId: string,
): Promise<{ lead: SyncedLead }> {
  const existing = await env.DB.prepare(
    "SELECT photo_key FROM leads WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL",
  )
    .bind(userId, leadId)
    .first<{ photo_key: string | null }>();
  if (!existing) throw new HttpError(404, "not_found", "Lead not found.");

  const updated = await env.DB.prepare(
    `UPDATE leads
     SET photo_key = NULL, version = ${nextVersion("leads")}
     WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL
     RETURNING *`,
  )
    .bind(userId, leadId)
    .first<SyncRow>();
  if (!updated) throw new HttpError(404, "not_found", "Lead not found.");

  if (existing.photo_key && env.PHOTOS && typeof env.PHOTOS.delete === "function") {
    await env.PHOTOS.delete(existing.photo_key).catch((error: unknown) => {
      console.error("R2 photo delete failed; object may remain orphaned.", error);
    });
  }

  return { lead: leads.toItem(updated) };
}
