import type { AiScan, ScanQuota, User } from "@leadlens/shared";
import { HttpError } from "../http";
import type { Env } from "../router";
import { checkAnswer, type CardReading } from "./answer";
import { findProfile } from "./company-profile";
import { findScoringCriteria } from "./scoring-criteria";
import { cardReader, ProviderError, type CardImage, type CardReader } from "./provider";
import { CountedFailure, isStoredCardReading, reserveScan, settleScan } from "./scan-quota";

const KEPT = "The details read on your device are still there to check and save.";
const FALLBACK = `${KEPT} This scan was not counted.`;
const COUNTED = `${KEPT} This scan counts toward your monthly AI limit.`;

/** Reads and scores one card. Counts against the plan's limit once the AI answered, also if it refused. */
export async function scanCard(
  env: Env,
  user: User,
  { id, image }: { id: string; image: CardImage },
): Promise<AiScan> {
  const read = cardReader(env);
  if (!read) {
    console.error("AI scans are off: set GPUNET_API_KEY (or GEMINI_API_KEY and GEMINI_MODEL for Gemini).");
    throw new HttpError(503, "ai_unavailable", `AI review is not available. ${FALLBACK}`);
  }
  const profile = await findProfile(env.DB, user.id);
  const scoring = profile ? await findScoringCriteria(env.DB, user.id) : null;
  const reservation = await reserveScan(env, user.id, id);
  if (reservation.kind === "limit") throw limitReached(reservation.quota);
  if (reservation.kind === "pending") {
    throw new HttpError(409, "scan_running", "This card is already being read.", {}, { "Retry-After": "3" });
  }
  if (reservation.kind === "done") {
    if (!isStoredCardReading(reservation.reading)) {
      throw new HttpError(409, "id_conflict", "This scan ID was already used for another operation.");
    }
    return { id, ...reservation.reading, quota: reservation.quota };
  }

  const settle = async (outcome: CardReading | CountedFailure | null) => {
    try {
      await settleScan(env.DB, user.id, id, reservation.startedAt, outcome);
    } catch (error) {
      // The user still gets the answer. The scan stays pending and stops counting by itself.
      console.error("A scan could not be settled.", error);
    }
  };
  try {
    const reading = checkAnswer(await ask(read, image, profile, scoring), profile !== null);
    if (!reading) {
      throw new CountedFailure(502, "ai_bad_answer", `The AI's answer could not be used. ${COUNTED}`);
    }
    await settle(reading);
    return { id, ...reading, quota: reservation.quota };
  } catch (error) {
    const failure = error instanceof CountedFailure ? error.withQuota(reservation.quota) : null;
    await settle(failure);
    throw failure ?? error;
  }
}

async function ask(read: CardReader, ...input: Parameters<CardReader>): Promise<unknown> {
  try {
    return await read(...input);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`AI scan failed (${error.kind}).`, error);
    if (error.kind === "refused") {
      throw new CountedFailure(422, "card_refused", `The AI could not read this photo. ${COUNTED}`);
    }
    if (error.kind === "too_large") {
      throw new HttpError(413, "image_too_large", `This photo is too large for AI review. ${FALLBACK}`);
    }
    if (error.kind === "auth") {
      throw new HttpError(503, "ai_unavailable", `AI review is not available right now. ${FALLBACK}`);
    }
    const [code, message] =
      error.kind === "timeout"
        ? ["ai_timeout", "AI review took too long."]
        : ["ai_unavailable", "AI review is not available right now."];
    throw new HttpError(503, code!, `${message} ${FALLBACK}`, {}, { "Retry-After": "30" });
  }
}

function limitReached(quota: ScanQuota): HttpError {
  return quota.limit === 0
    ? new HttpError(402, "plan_required", "AI review is part of the paid plans.", { quota })
    : new HttpError(402, "scan_limit_reached", `All ${quota.limit} AI scans of this month are used.`, { quota });
}
