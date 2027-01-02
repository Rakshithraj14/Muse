import type { AiScoreLead, ContactFields, ScanQuota, User } from "@leadlens/shared";
import { companyProfileFingerprint } from "@leadlens/shared/schemas";
import { HttpError } from "../http";
import type { Env } from "../router";
import { checkLeadScore } from "./answer";
import { findProfile } from "./company-profile";
import { findScoringCriteria } from "./scoring-criteria";
import { TIMEOUT_MS } from "./gpunet";
import { leadScorer, ProviderError, type LeadScorer } from "./provider";
import {
  CountedFailure,
  getScanQuota,
  isStoredLeadScore,
  reserveScan,
  settleScan,
  type StoredLeadScore,
} from "./scan-quota";

const FALLBACK = "This request was not counted.";
const COUNTED = "This request counts toward your monthly AI limit.";

/** Changes when the lead, the profile or the criteria do. Hashed, as it outlives the lead. */
async function fingerprint(contact: ContactFields, profileHash: string): Promise<string> {
  const { name, phone, email, company, website } = contact;
  const text = JSON.stringify([name, phone, email, company, website, profileHash]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function newScanId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Scores an existing lead against the user's saved company profile using the GPUNET scoring model.
 * Shares the monthly AI scan quota with `POST /ai/scan`; a score, a refusal or an unusable answer counts as 1 scan.
 */
export async function scoreLead(
  env: Env,
  user: User,
  input: { id?: string } & ContactFields,
): Promise<AiScoreLead> {
  const quota = await getScanQuota(env, user.id);
  if (quota.limit === 0) throw limitReached(quota);

  const profile = await findProfile(env.DB, user.id);
  if (!profile) {
    throw new HttpError(
      422,
      "profile_required",
      `Save your company profile in Settings before scoring leads. ${FALLBACK}`,
    );
  }

  const scoreWithAi = leadScorer(env);
  if (!scoreWithAi) {
    console.error("AI lead scoring is off: set GPUNET_API_KEY.");
    throw new HttpError(503, "ai_unavailable", `AI scoring is not available right now. ${FALLBACK}`);
  }

  const id = input.id ?? newScanId();
  const contact: ContactFields = {
    name: input.name,
    phone: input.phone,
    email: input.email,
    company: input.company,
    website: input.website,
  };
  const scoring = await findScoringCriteria(env.DB, user.id);
  const profileHash = companyProfileFingerprint(profile, scoring);
  // The app sends the lead's id again on every visit. A lead the AI could not score is only worth
  // another scan once something about it changed.
  const asked = await fingerprint(contact, profileHash);
  const reservation = await reserveScan(env, user.id, id, asked);
  if (reservation.kind === "limit") throw limitReached(reservation.quota);
  if (reservation.kind === "pending") {
    throw new HttpError(409, "scan_running", "This lead is already being scored.", {}, { "Retry-After": "3" });
  }
  if (reservation.kind === "done") {
    if (!isStoredLeadScore(reservation.reading)) {
      throw new HttpError(409, "id_conflict", "This request ID was already used for another operation.");
    }
    return {
      id,
      score: reservation.reading.score,
      profileHash: reservation.reading.profileHash,
      quota: reservation.quota,
    };
  }

  const settle = async (result: StoredLeadScore | CountedFailure | null) => {
    try {
      await settleScan(env.DB, user.id, id, reservation.startedAt, result, asked);
    } catch (error) {
      // Return the score to the user even if D1 blips; the pending row expires on its own.
      console.error("A lead score could not be settled.", error);
    }
  };

  try {
    // One deadline for both tries, so the reservation cannot run out while the second is running.
    const deadline = Date.now() + TIMEOUT_MS;
    const tryOnce = async () => checkLeadScore(await ask(scoreWithAi, contact, profile, deadline, scoring));
    // If the second try gets no answer at all, the first one still decides: an unusable answer,
    // not an outage, so the app goes on with the next lead. `ask` has logged the reason. It is not
    // counted then, because the AI going away took the second try from the user.
    let wasCutShort = false;
    const score =
      (await tryOnce()) ??
      (await tryOnce().catch((error: unknown) => {
        wasCutShort = !(error instanceof CountedFailure);
        return null;
      }));
    if (!score) {
      const message = "The AI's answer could not be used.";
      throw wasCutShort
        ? new HttpError(502, "ai_bad_answer", `${message} ${FALLBACK}`)
        : new CountedFailure(502, "ai_bad_answer", `${message} ${COUNTED}`);
    }
    await settle({ kind: "score_lead", score, profileHash });
    return { id, score, profileHash, quota: reservation.quota };
  } catch (error) {
    const failure = error instanceof CountedFailure ? error.withQuota(reservation.quota) : null;
    await settle(failure);
    throw failure ?? error;
  }
}

async function ask(
  scoreWithAi: LeadScorer,
  contact: ContactFields,
  profile: Parameters<LeadScorer>[1],
  deadline: number,
  scoring: Parameters<LeadScorer>[3],
): Promise<unknown> {
  try {
    return await scoreWithAi(contact, profile, deadline, scoring);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`AI lead scoring failed (${error.kind}).`, error);
    if (error.kind === "refused") {
      throw new CountedFailure(422, "lead_refused", `The AI could not score this lead. ${COUNTED}`);
    }
    if (error.kind === "auth") {
      throw new HttpError(503, "ai_unavailable", `AI scoring is not available right now. ${FALLBACK}`);
    }
    const [code, message] =
      error.kind === "timeout"
        ? ["ai_timeout", "AI scoring took too long."]
        : ["ai_unavailable", "AI scoring is not available right now."];
    throw new HttpError(503, code!, `${message} ${FALLBACK}`, {}, { "Retry-After": "30" });
  }
}

function limitReached(quota: ScanQuota): HttpError {
  return quota.limit === 0
    ? new HttpError(402, "plan_required", "AI lead scoring is part of the paid plans.", { quota })
    : new HttpError(402, "scan_limit_reached", `All ${quota.limit} AI scans of this month are used.`, { quota });
}
