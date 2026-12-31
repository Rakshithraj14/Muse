import type { CompanyProfileDraft } from "@leadlens/shared";
import { companyProfileDraftSchema, isHttpsWebsiteUrl } from "@leadlens/shared/schemas";

export const PROFILE_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const WEBSITE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const PROFILE_KEY_PREFIX = "profile:v1:";
const WEBSITE_KEY_PREFIX = "website:v1:";

export interface CachedWebsite {
  url: string;
  text: string;
}

export function normalizeCompanyName(company: string): string {
  return company.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeWebsiteUrl(website: string): string {
  const url = new URL(website.trim());
  url.hash = "";
  return url.toString();
}

export async function profileCacheKey(company: string, website?: string): Promise<string> {
  const normalizedCompany = normalizeCompanyName(company);
  const normalizedWebsite = website ? normalizeWebsiteUrl(website) : "";
  const digest = await sha256Hex(JSON.stringify([normalizedCompany, normalizedWebsite]));
  return `${PROFILE_KEY_PREFIX}${digest}`;
}

export async function websiteCacheKey(website: string): Promise<string> {
  const digest = await sha256Hex(normalizeWebsiteUrl(website));
  return `${WEBSITE_KEY_PREFIX}${digest}`;
}

/**
 * Only high/medium confidence drafts from grounded or name-only lookups are cached.
 * Low-confidence unknown results and transient website-fetch fallbacks are never cached.
 */
export function shouldCacheProfileDraft(
  draft: CompanyProfileDraft,
  websiteFallback: boolean,
): boolean {
  if (websiteFallback) return false;
  return draft.confidence === "high" || draft.confidence === "medium";
}

export async function getCachedProfileDraft(
  cache: KVNamespace | undefined,
  company: string,
  website?: string,
): Promise<CompanyProfileDraft | null> {
  if (!cache) return null;
  let raw: unknown;
  try {
    const key = await profileCacheKey(company, website);
    raw = await cache.get(key, "json");
  } catch (error) {
    console.warn("KV profile cache read failed:", errorMessage(error));
    return null;
  }
  if (raw === null || raw === undefined) return null;
  const parsed = companyProfileDraftSchema.safeParse(raw);
  if (!parsed.success || parsed.data.confidence === "low") {
    console.warn("KV profile cache entry ignored: invalid shape or low confidence.");
    return null;
  }
  return parsed.data;
}

export async function putCachedProfileDraft(
  cache: KVNamespace | undefined,
  company: string,
  website: string | undefined,
  draft: CompanyProfileDraft,
): Promise<void> {
  if (!cache) return;
  try {
    const key = await profileCacheKey(company, website);
    await cache.put(key, JSON.stringify(draft), { expirationTtl: PROFILE_CACHE_TTL_SECONDS });
  } catch (error) {
    console.warn("KV profile cache write failed:", errorMessage(error));
  }
}

export async function getCachedWebsite(
  cache: KVNamespace | undefined,
  website: string,
  maxTextChars: number,
): Promise<CachedWebsite | null> {
  if (!cache) return null;
  let raw: unknown;
  try {
    const key = await websiteCacheKey(website);
    raw = await cache.get(key, "json");
  } catch (error) {
    console.warn("KV website cache read failed:", errorMessage(error));
    return null;
  }
  if (raw === null || raw === undefined) return null;
  if (
    typeof raw !== "object" ||
    !("url" in raw) ||
    !("text" in raw) ||
    typeof raw.url !== "string" ||
    typeof raw.text !== "string" ||
    !isHttpsWebsiteUrl(raw.url) ||
    raw.text.length === 0 ||
    raw.text.length > maxTextChars
  ) {
    console.warn("KV website cache entry ignored: invalid shape.");
    return null;
  }
  return { url: raw.url, text: raw.text };
}

export async function putCachedWebsite(
  cache: KVNamespace | undefined,
  website: string,
  entry: CachedWebsite,
): Promise<void> {
  if (!cache) return;
  try {
    const key = await websiteCacheKey(website);
    await cache.put(key, JSON.stringify(entry), { expirationTtl: WEBSITE_CACHE_TTL_SECONDS });
  } catch (error) {
    console.warn("KV website cache write failed:", errorMessage(error));
  }
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
