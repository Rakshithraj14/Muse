import type { CompanyProfile, ScoringCriteriaConfig, ScoringCriterion } from "@leadlens/shared";
import { scoringCriteriaConfigSchema } from "@leadlens/shared/schemas";
import { defaultScoringConfig, normalizePointsTo100 } from "@leadlens/shared/scoring";
import { HttpError } from "../http";
import type { Env } from "../router";
import { findProfile } from "./company-profile";
import { reserveLookup } from "./company-profile-ai";
import { TIMEOUT_MS } from "./gpunet";
import { criteriaAllocator, ProviderError, type CriteriaAllocator } from "./provider";
import { getScanQuota } from "./scan-quota";

interface ScoringRow {
  criteria_json: string;
  mode: ScoringCriteriaConfig["mode"];
}

export async function findScoringCriteria(
  db: D1Database,
  userId: string,
): Promise<ScoringCriteriaConfig> {
  const row = await db
    .prepare("SELECT criteria_json, mode FROM scoring_criteria WHERE user_id = ?1")
    .bind(userId)
    .first<ScoringRow>();
  if (!row) return defaultScoringConfig();
  try {
    const parsed = scoringCriteriaConfigSchema.safeParse({
      criteria: JSON.parse(row.criteria_json),
      mode: row.mode,
    });
    if (parsed.success) return parsed.data;
  } catch {
    // Corrupted row falls back safely to defaults rather than crashing reads.
  }
  console.warn(`Invalid scoring_criteria row for user ${userId}; returning defaults.`);
  return defaultScoringConfig();
}

export async function saveScoringCriteria(
  db: D1Database,
  userId: string,
  config: ScoringCriteriaConfig,
): Promise<ScoringCriteriaConfig> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO scoring_criteria (user_id, criteria_json, mode, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (user_id) DO UPDATE SET
         criteria_json = excluded.criteria_json,
         mode = excluded.mode,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, JSON.stringify(config.criteria), config.mode, now)
    .run();
  return config;
}

export async function deleteScoringCriteria(db: D1Database, userId: string): Promise<ScoringCriteriaConfig> {
  await db.prepare("DELETE FROM scoring_criteria WHERE user_id = ?1").bind(userId).run();
  return defaultScoringConfig();
}

/**
 * Validates and normalizes AI-allocated criteria so that every input criterion is preserved
 * in order and integer points ALWAYS sum to exactly 100.
 */
export function checkAllocatedCriteria(
  answer: unknown,
  inputCriteria: ReadonlyArray<ScoringCriterion>,
): ScoringCriterion[] | null {
  const rawList = (answer as { criteria?: unknown } | null | undefined)?.criteria;
  const arr = Array.isArray(rawList) ? rawList : Array.isArray(answer) ? answer : null;
  if (!arr || arr.length === 0) return null;

  const byId = new Map<string, { points: number; guidance?: string }>();
  const byName = new Map<string, { points: number; guidance?: string }>();

  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const rawPoints = Number(record.points);
    if (!Number.isFinite(rawPoints) || rawPoints < 0) continue;
    const entry = {
      points: rawPoints,
      guidance: typeof record.guidance === "string" ? record.guidance.trim().slice(0, 400) : undefined,
    };
    if (typeof record.id === "string" && record.id.trim()) {
      byId.set(record.id.trim(), entry);
    }
    if (typeof record.name === "string" && record.name.trim()) {
      byName.set(record.name.trim().toLowerCase(), entry);
    }
  }

  let matched = 0;
  const raw = inputCriteria.map((criterion) => {
    const found = byId.get(criterion.id) ?? byName.get(criterion.name.trim().toLowerCase());
    if (found) matched++;
    return {
      id: criterion.id,
      name: criterion.name,
      guidance: found?.guidance || criterion.guidance,
      points: found ? found.points : 0,
    };
  });

  if (matched === 0) return null;
  const normalized = normalizePointsTo100(raw);
  const sum = normalized.reduce((acc, item) => acc + item.points, 0);
  if (sum !== 100) return null;
  return normalized;
}

/**
 * Asks the AI scoring model to allocate 100 points across the user's scoring criteria based on
 * their saved company profile. Does not auto-save and does not consume monthly AI scan quota, so
 * it has an hourly limit of its own.
 */
export async function allocateScoringCriteria(
  env: Env,
  userId: string,
  requestedCriteria?: ScoringCriterion[],
): Promise<ScoringCriteriaConfig> {
  const quota = await getScanQuota(env, userId);
  if (quota.limit === 0) {
    throw new HttpError(402, "plan_required", "AI criteria allocation is part of the paid plans.", { quota });
  }
  if (quota.used >= quota.limit) {
    throw new HttpError(
      402,
      "scan_limit_reached",
      `All ${quota.limit} AI scans of this month are used.`,
      { quota },
    );
  }

  const profile: CompanyProfile | null = await findProfile(env.DB, userId);
  if (!profile) {
    throw new HttpError(
      422,
      "profile_required",
      "Save your company profile in AI settings before allocating scoring weights.",
    );
  }

  const allocate = criteriaAllocator(env);
  if (!allocate) {
    console.error("AI criteria allocation is off: set GPUNET_API_KEY.");
    throw new HttpError(503, "ai_unavailable", "AI allocation is not available right now.");
  }

  const base =
    requestedCriteria && requestedCriteria.length > 0
      ? requestedCriteria
      : (await findScoringCriteria(env.DB, userId)).criteria;

  await reserveLookup(env.DB, userId, "allocation");
  const deadline = Date.now() + TIMEOUT_MS;
  const answer = await ask(allocate, profile, base, deadline);
  const criteria = checkAllocatedCriteria(answer, base);
  if (!criteria) {
    throw new HttpError(502, "ai_bad_answer", "The AI returned weights that could not be used. Try again.");
  }
  return { criteria, mode: "ai" };
}

async function ask(
  allocate: CriteriaAllocator,
  profile: CompanyProfile,
  criteria: ReadonlyArray<ScoringCriterion>,
  deadline: number,
): Promise<unknown> {
  try {
    return await allocate(profile, criteria, deadline);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`AI criteria allocation failed (${error.kind}).`, error);
    if (error.kind === "refused") {
      throw new HttpError(422, "criteria_refused", "The AI could not allocate weights for this profile.");
    }
    if (error.kind === "auth") {
      throw new HttpError(503, "ai_unavailable", "AI allocation is not available right now.");
    }
    const [code, message] =
      error.kind === "timeout"
        ? ["ai_timeout", "AI allocation took too long."]
        : ["ai_unavailable", "AI allocation is not available right now."];
    throw new HttpError(503, code!, message!, {}, { "Retry-After": "30" });
  }
}
