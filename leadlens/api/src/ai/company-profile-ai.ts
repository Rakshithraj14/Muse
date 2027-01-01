import type { CompanyProfileDraft, ScanQuota, User } from "@leadlens/shared";
import { companyProfileDraftSchema } from "@leadlens/shared/schemas";
import { HttpError } from "../http";
import type { Env } from "../router";
import {
  getCachedProfileDraft,
  putCachedProfileDraft,
  shouldCacheProfileDraft,
} from "./cache";
import {
  companyProfileFetcher,
  ProviderError,
  type CompanyProfileContext,
  type CompanyProfileFetcher,
} from "./provider";
import { getScanQuota } from "./scan-quota";
import { fetchCompanyWebsite, parseAndCheckWebsiteUrl } from "./website-fetch";

const HOUR_MS = 3_600_000;
/** Limits repeated AI requests per signed-in user that do not touch the monthly scan counter, for each kind. */
export const MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR = 10;

const LOW_CONFIDENCE_FALLBACK_NOTE =
  "Limited reliable information available for this company. Review and fill in the fields manually before saving.";

export function checkCompanyProfileDraft(answer: unknown): CompanyProfileDraft | null {
  const parsed = companyProfileDraftSchema.safeParse(answer);
  if (!parsed.success) {
    console.warn(
      "AI company profile answer refused:",
      parsed.error.issues.map(({ path, code }) => `${path.join(".")} ${code}`).join(", "),
    );
    return null;
  }
  const draft = parsed.data;
  if (draft.confidence === "low" && !draft.notes) {
    return { ...draft, notes: LOW_CONFIDENCE_FALLBACK_NOTE };
  }
  return draft;
}

/**
 * Fetches an AI-drafted company profile using the GPUNET scoring model.
 * Never saves to `company_profiles`; the user reviews and edits before saving.
 */
export async function fetchCompanyProfile(
  env: Env,
  user: User,
  company: string,
  website?: string,
): Promise<{ draft: CompanyProfileDraft; quota: ScanQuota }> {
  const quota = await getScanQuota(env, user.id);
  if (quota.limit === 0) {
    throw new HttpError(
      402,
      "plan_required",
      "AI company profile lookup is part of the paid plans.",
      { quota },
    );
  }
  if (quota.used >= quota.limit) {
    throw new HttpError(
      402,
      "scan_limit_reached",
      `All ${quota.limit} AI scans of this month are used.`,
      { quota },
    );
  }

  // Reject invalid/blocked hosts synchronously before cache lookup or consuming a rate-limit slot.
  const validatedWebsite = website ? parseAndCheckWebsiteUrl(website).toString() : undefined;

  const cachedDraft = await getCachedProfileDraft(env.CACHE, company, validatedWebsite);
  if (cachedDraft) {
    return { draft: cachedDraft, quota };
  }

  const fetchDraft = companyProfileFetcher(env);
  if (!fetchDraft) {
    console.error("AI company profile lookup is off: set GPUNET_API_KEY.");
    throw new HttpError(
      503,
      "ai_unavailable",
      "AI company profile lookup is not available right now. Enter your details manually.",
    );
  }

  await reserveLookup(env.DB, user.id, "profile");

  let context: CompanyProfileContext | undefined;
  let fallbackNote: string | null = null;
  if (validatedWebsite) {
    const fetched = await fetchCompanyWebsite(validatedWebsite, env.CACHE);
    if (fetched.ok) {
      context = { websiteUrl: fetched.url, websiteText: fetched.text };
    } else {
      fallbackNote = `Could not fetch ${fetched.host} (${fetched.reason}). Drafted from company name instead.`;
    }
  }

  const raw = await ask(fetchDraft, company, context);
  const draft = checkCompanyProfileDraft(raw);
  if (!draft) {
    throw new HttpError(
      502,
      "ai_bad_answer",
      "The AI's answer could not be used. Enter your details manually or try again.",
    );
  }

  if (shouldCacheProfileDraft(draft, fallbackNote !== null)) {
    await putCachedProfileDraft(env.CACHE, company, validatedWebsite, draft);
  }

  return {
    draft: fallbackNote ? withWebsiteFallbackNote(draft, fallbackNote) : draft,
    quota,
  };
}

function withWebsiteFallbackNote(draft: CompanyProfileDraft, fallbackNote: string): CompanyProfileDraft {
  const combined = draft.notes ? `${fallbackNote} ${draft.notes}` : fallbackNote;
  return { ...draft, notes: combined.slice(0, 1000) };
}

/** Atomic sliding-window check and insert so parallel requests cannot exceed the limit. */
export async function reserveLookup(db: D1Database, userId: string, kind: "profile" | "allocation"): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowStartIso = new Date(nowMs - HOUR_MS).toISOString();
  const [added, window] = await db.batch<{ count: number; oldest: string | null }>([
    db
      .prepare(
        `INSERT INTO company_profile_lookups (id, user_id, created_at, kind)
         SELECT ?1, ?2, ?3, ?6
         WHERE (SELECT COUNT(*) FROM company_profile_lookups WHERE user_id = ?2 AND created_at > ?4 AND kind = ?6) < ?5
         RETURNING id`,
      )
      .bind(crypto.randomUUID(), userId, nowIso, windowStartIso, MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR, kind),
    db
      .prepare(
        `SELECT COUNT(*) AS count, MIN(created_at) AS oldest
         FROM company_profile_lookups
         WHERE user_id = ?1 AND created_at > ?2 AND kind = ?3`,
      )
      .bind(userId, windowStartIso, kind),
  ]);
  if (added!.results.length > 0) return;
  const oldestMs = window!.results[0]?.oldest ? Date.parse(window!.results[0].oldest) : nowMs;
  const retryAfter = Math.max(1, Math.ceil((oldestMs + HOUR_MS - nowMs) / 1000));
  throw new HttpError(
    429,
    "rate_limited",
    `Too many AI ${kind === "profile" ? "company profile lookups" : "weight allocations"}. Wait a bit and try again.`,
    {},
    { "Retry-After": String(retryAfter) },
  );
}

async function ask(
  fetchDraft: CompanyProfileFetcher,
  company: string,
  context?: CompanyProfileContext,
): Promise<unknown> {
  try {
    return await fetchDraft(company, context);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`AI company profile lookup failed (${error.kind}).`, error);
    if (error.kind === "refused") {
      throw new HttpError(
        422,
        "profile_refused",
        "The AI could not generate a profile for this company name. Enter your details manually.",
      );
    }
    if (error.kind === "auth") {
      throw new HttpError(
        503,
        "ai_unavailable",
        "AI company profile lookup is not available right now. Enter your details manually.",
      );
    }
    const [code, message] =
      error.kind === "timeout"
        ? ["ai_timeout", "AI company profile lookup took too long."]
        : ["ai_unavailable", "AI company profile lookup is not available right now."];
    throw new HttpError(
      503,
      code!,
      `${message} Enter your details manually or try again.`,
      {},
      { "Retry-After": "30" },
    );
  }
}
