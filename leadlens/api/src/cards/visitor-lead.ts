import type { z } from "@leadlens/shared/schemas";
import type { cardLeadSchema } from "@leadlens/shared/schemas";
import { parseIpv6 } from "../ai/website-fetch";
import { HttpError } from "../http";
import { leads } from "../routes/leads";
import type { Env } from "../router";
import { SyncStore } from "../sync/store";

const HOUR_MS = 3_600_000;
/** High, because everyone at a trade show can share one address. */
const MAX_PER_SENDER_AND_HOUR = 60;
const MAX_PER_CARD_AND_DAY = 500;

interface Visit {
  ownerId: string;
  slug: string;
  /** The visitor's IP address, or null if it is not known. */
  address: string | null;
  input: z.output<typeof cardLeadSchema>;
}

/**
 * Saves a visitor's details as a lead of the card's owner, whose devices get it with their next
 * sync. Sending the same form again changes nothing. The caller is a stranger, so no answer
 * may tell anything about the owner's leads.
 */
export async function saveVisitorLead(env: Env, { ownerId, slug, address, input }: Visit): Promise<void> {
  // Not the visitor's id itself: it must not be able to hit a lead the owner already has.
  const id = (await keyedHash(env, `lead:${ownerId}:${input.id}`)).slice(0, 32);
  await countVisit(env.DB, ownerId, id, address && (await keyedHash(env, `sender:${networkOf(address)}`)));

  const now = new Date().toISOString();
  try {
    await new SyncStore(env.DB, leads, ownerId).create({
      id,
      createdAt: now,
      updatedAt: now,
      name: input.name,
      phone: input.phone,
      email: input.email,
      company: input.company,
      website: "",
      notes: [`From your card /c/${slug}.`, input.note].filter(Boolean).join("\n\n"),
      status: "follow-up",
      eventId: null,
    });
  } catch (error) {
    // Already there, and edited or deleted by the owner since. These errors hold that lead.
    if (error instanceof HttpError && [409, 410].includes(error.status)) return;
    throw error;
  }
}

/** A home or phone has a whole /64 of IPv6 addresses, and could send each form from a new one. */
function networkOf(address: string): string {
  const ipv6 = parseIpv6(address);
  const isIpv4 = ipv6 === null || ipv6 >> 32n === 0xffffn;
  return isIpv4 ? address : `${(ipv6 >> 64n).toString(16)}/64`;
}

/** Counting and adding are one statement, so parallel requests cannot go over the limits. */
async function countVisit(db: D1Database, ownerId: string, leadId: string, sender: string | null): Promise<void> {
  const now = Date.now();
  const [added, known] = await db.batch([
    db
      .prepare(
        `INSERT INTO card_leads (user_id, lead_id, sender, created_at)
         SELECT ?1, ?2, ?3, ?4
         WHERE (SELECT COUNT(*) FROM card_leads WHERE user_id = ?1 AND created_at > ?5) < ?6
           AND (?3 IS NULL OR
             (SELECT COUNT(*) FROM card_leads WHERE user_id = ?1 AND created_at > ?7 AND sender = ?3) < ?8)
         ON CONFLICT (user_id, lead_id) DO NOTHING
         RETURNING lead_id`,
      )
      .bind(
        ownerId,
        leadId,
        sender,
        new Date(now).toISOString(),
        new Date(now - 24 * HOUR_MS).toISOString(),
        MAX_PER_CARD_AND_DAY,
        new Date(now - HOUR_MS).toISOString(),
        MAX_PER_SENDER_AND_HOUR,
      ),
    // A repeated form. Its lead may be missing if saving it failed the first time.
    db.prepare("SELECT 1 FROM card_leads WHERE user_id = ?1 AND lead_id = ?2").bind(ownerId, leadId),
  ]);
  if (added!.results.length > 0 || known!.results.length > 0) return;
  console.warn("A lead from a card was refused: too many were sent.");
  throw new HttpError(429, "too_many", "Too many people are sending their details. Try again later.", {}, {
    "Retry-After": "600",
  });
}

async function keyedHash(env: Env, text: string): Promise<string> {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET is not set.");
  const encoder = new TextEncoder();
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.SESSION_SECRET), algorithm, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
