import type { AiEventPoster, AiEventSummaryResult, ScanQuota, User } from "@leadlens/shared";
import { HttpError } from "../http";
import type { Env } from "../router";
import { checkEventPoster, checkEventSummary } from "./answer";
import { TIMEOUT_MS } from "./gpunet";
import { eventPosterReader, eventSummaryWriter, ProviderError, type CardImage } from "./provider";
import {
  CountedFailure,
  getScanQuota,
  isStoredEventPoster,
  isStoredEventSummary,
  reserveScan,
  settleScan,
  type StoredEventPoster,
  type StoredEventSummary,
} from "./scan-quota";

const FALLBACK = "This request was not counted.";
const COUNTED = "This request counts toward your monthly AI limit.";
const MAX_LEADS_IN_PROMPT = 100;

interface EventRow {
  id: string;
  name: string;
  date: string;
  location: string;
}

interface EventLeadRow {
  name: string;
  company: string;
  phone: string;
  email: string;
  status: string;
  notes: string;
  score_rating: string | null;
  score_points: number | null;
  score_why: string | null;
}

/** Extracts event name, date, and location from a poster photo for editable user review. */
export async function extractEventPoster(
  env: Env,
  user: User,
  { id, image }: { id: string; image: CardImage },
): Promise<AiEventPoster> {
  const read = eventPosterReader(env);
  if (!read) {
    console.error("AI event poster extraction is off: set GPUNET_API_KEY (or GEMINI_API_KEY and GEMINI_MODEL).");
    throw new HttpError(503, "ai_unavailable", `AI poster reading is not available. ${FALLBACK}`);
  }
  const reservation = await reserveScan(env, user.id, id);
  if (reservation.kind === "limit") throw limitReached(reservation.quota, "AI poster extraction");
  if (reservation.kind === "pending") {
    throw new HttpError(409, "scan_running", "This poster is already being read.", {}, { "Retry-After": "3" });
  }
  if (reservation.kind === "done") {
    if (!isStoredEventPoster(reservation.reading)) {
      throw new HttpError(409, "id_conflict", "This scan ID was already used for another operation.");
    }
    return { id, event: reservation.reading.event, unclear: reservation.reading.unclear, quota: reservation.quota };
  }

  const settle = async (result: StoredEventPoster | CountedFailure | null) => {
    try {
      await settleScan(env.DB, user.id, id, reservation.startedAt, result);
    } catch (error) {
      console.error("An event poster scan could not be settled.", error);
    }
  };

  try {
    const raw = await ask(() => read(image), "poster");
    const checked = checkEventPoster(raw);
    if (!checked) {
      throw new CountedFailure(502, "ai_bad_answer", `The AI's answer could not be used. ${COUNTED}`);
    }
    await settle({ kind: "event_poster", event: checked.event, unclear: checked.unclear });
    return { id, event: checked.event, unclear: checked.unclear, quota: reservation.quota };
  } catch (error) {
    const failure = error instanceof CountedFailure ? error.withQuota(reservation.quota) : null;
    await settle(failure);
    throw failure ?? error;
  }
}

/**
 * Generates an AI post-event summary from the user's event and non-deleted leads in D1.
 * Counts are always computed authoritatively by the server so the model cannot fabricate totals.
 */
export async function summarizeEvent(
  env: Env,
  user: User,
  { id, eventId }: { id: string; eventId: string },
): Promise<AiEventSummaryResult> {
  const quota = await getScanQuota(env, user.id);
  if (quota.limit === 0) throw limitReached(quota, "AI event summaries");

  const writeSummary = eventSummaryWriter(env);
  if (!writeSummary) {
    console.error("AI event summaries are off: set GPUNET_API_KEY.");
    throw new HttpError(503, "ai_unavailable", `AI event summary is not available right now. ${FALLBACK}`);
  }

  const event = await env.DB.prepare(
    "SELECT id, name, date, location FROM events WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL",
  )
    .bind(user.id, eventId)
    .first<EventRow>();
  if (!event) {
    throw new HttpError(404, "event_not_found", "This event does not exist or has not synced yet.");
  }

  const { results: leads } = await env.DB.prepare(
    `SELECT name, company, phone, email, status, notes, score_rating, score_points, score_why
     FROM leads
     WHERE user_id = ?1 AND event_id = ?2 AND deleted_at IS NULL
     ORDER BY COALESCE(score_points, -1) DESC, created_at DESC`,
  )
    .bind(user.id, eventId)
    .all<EventLeadRow>();

  if (leads.length === 0) {
    throw new HttpError(
      422,
      "no_leads",
      `Add or scan at least one lead for this event before generating a summary. ${FALLBACK}`,
    );
  }

  const reservation = await reserveScan(env, user.id, id);
  if (reservation.kind === "limit") throw limitReached(reservation.quota, "AI event summaries");
  if (reservation.kind === "pending") {
    throw new HttpError(409, "scan_running", "This event summary is already being generated.", {}, { "Retry-After": "3" });
  }
  if (reservation.kind === "done") {
    if (!isStoredEventSummary(reservation.reading)) {
      throw new HttpError(409, "id_conflict", "This request ID was already used for another operation.");
    }
    return { id, summary: reservation.reading.summary, quota: reservation.quota };
  }

  const settle = async (result: StoredEventSummary | CountedFailure | null) => {
    try {
      await settleScan(env.DB, user.id, id, reservation.startedAt, result);
    } catch (error) {
      console.error("An event summary could not be settled.", error);
    }
  };

  let hotCount = 0;
  let warmCount = 0;
  let coldCount = 0;
  let unscoredCount = 0;
  let withPhone = 0;
  let withEmail = 0;
  const byStatus: Record<string, number> = {};
  for (const lead of leads) {
    if (lead.score_rating === "hot") hotCount++;
    else if (lead.score_rating === "warm") warmCount++;
    else if (lead.score_rating === "cold") coldCount++;
    else unscoredCount++;
    if (lead.phone.trim()) withPhone++;
    if (lead.email.trim()) withEmail++;
    byStatus[lead.status] = (byStatus[lead.status] ?? 0) + 1;
  }

  const payload = {
    event: { name: event.name, date: event.date, location: event.location },
    stats: {
      leadCount: leads.length,
      hotCount,
      warmCount,
      coldCount,
      unscoredCount,
      withPhone,
      withEmail,
      byStatus,
    },
    leads: leads.slice(0, MAX_LEADS_IN_PROMPT).map((lead) => ({
      name: lead.name,
      company: lead.company,
      status: lead.status,
      rating: lead.score_rating,
      points: lead.score_points,
      why: (lead.score_why ?? "").slice(0, 200),
      notes: lead.notes.slice(0, 240),
    })),
  };

  try {
    const deadline = Date.now() + TIMEOUT_MS;
    const raw = await ask(() => writeSummary(payload, deadline), "summary");
    const summary = checkEventSummary(
      raw,
      { leadCount: leads.length, hotCount, warmCount, coldCount },
      new Date().toISOString(),
    );
    if (!summary) {
      throw new CountedFailure(502, "ai_bad_answer", `The AI's answer could not be used. ${COUNTED}`);
    }
    await settle({ kind: "event_summary", summary });
    return { id, summary, quota: reservation.quota };
  } catch (error) {
    const failure = error instanceof CountedFailure ? error.withQuota(reservation.quota) : null;
    await settle(failure);
    throw failure ?? error;
  }
}

async function ask(run: () => Promise<unknown>, kind: "poster" | "summary"): Promise<unknown> {
  const label = kind === "poster" ? "AI poster reading" : "AI event summary";
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.error(`${label} failed (${error.kind}).`, error);
    if (error.kind === "refused") {
      throw new CountedFailure(
        422,
        kind === "poster" ? "poster_refused" : "summary_refused",
        `The AI could not process this ${kind}. ${COUNTED}`,
      );
    }
    if (error.kind === "too_large") {
      throw new HttpError(413, "image_too_large", `This photo is too large for AI reading. ${FALLBACK}`);
    }
    if (error.kind === "auth") {
      throw new HttpError(503, "ai_unavailable", `${label} is not available right now. ${FALLBACK}`);
    }
    const [code, message] =
      error.kind === "timeout"
        ? ["ai_timeout", `${label} took too long.`]
        : ["ai_unavailable", `${label} is not available right now.`];
    throw new HttpError(503, code!, `${message} ${FALLBACK}`, {}, { "Retry-After": "30" });
  }
}

function limitReached(quota: ScanQuota, feature: string): HttpError {
  return quota.limit === 0
    ? new HttpError(402, "plan_required", `${feature} is part of the paid plans.`, { quota })
    : new HttpError(402, "scan_limit_reached", `All ${quota.limit} AI scans of this month are used.`, { quota });
}
