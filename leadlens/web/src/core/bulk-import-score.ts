import type { AiScoreLead, ContactFields, Lead, ScanQuota } from "@leadlens/shared";
import { isLeadScoringInFlight, markLeadScoringInFlight, unmarkLeadScoringInFlight } from "./auto-score";
import { getLeadScore } from "./lead-score";
import type { LeadStore } from "./lead-store";
import { ApiError } from "./sync/api-client";

export interface BatchScoreProgress {
  total: number;
  scored: number;
  failed: number;
  skipped: number;
  hot: number;
  warm: number;
  cold: number;
  currentName: string;
  done: boolean;
  stopped: boolean;
  quota: ScanQuota;
  message: string;
}

export interface BatchScoreOptions {
  store: Pick<LeadStore, "list" | "setScore">;
  leads: readonly Lead[];
  quota: ScanQuota;
  request: (id: string, contact: ContactFields) => Promise<AiScoreLead>;
  isSameSession: () => boolean;
  shouldStop: () => boolean;
  onProgress: (progress: BatchScoreProgress) => void;
  onQuota: (quota: ScanQuota) => void;
}

/**
 * Scores a specific batch of imported leads sequentially, respecting paid quota,
 * sharing the in-flight lock with AutoScoreVisit, and stopping cleanly on outage/limit/cancel.
 */
export async function scoreImportedLeads(options: BatchScoreOptions): Promise<BatchScoreProgress> {
  const { store, request, isSameSession, shouldStop, onProgress, onQuota } = options;
  let quota = options.quota;
  const remaining = Math.max(0, quota.limit - quota.used);

  const candidates = options.leads.filter((lead) => !getLeadScore(lead) && hasContact(lead));
  const targetCount = Math.min(candidates.length, remaining);

  const progress: BatchScoreProgress = {
    total: candidates.length,
    scored: 0,
    failed: 0,
    skipped: Math.max(0, candidates.length - targetCount),
    hot: 0,
    warm: 0,
    cold: 0,
    currentName: "",
    done: false,
    stopped: false,
    quota,
    message: "",
  };

  if (quota.limit === 0) {
    progress.done = true;
    progress.message = "AI scoring requires a paid plan or running team.";
    onProgress({ ...progress });
    return progress;
  }

  if (remaining === 0) {
    progress.done = true;
    progress.message = quota.shared
      ? "Your team's monthly AI limit is reached."
      : "Monthly AI limit reached.";
    onProgress({ ...progress });
    return progress;
  }

  if (candidates.length === 0) {
    progress.done = true;
    progress.message = "All imported leads already have scores.";
    onProgress({ ...progress });
    return progress;
  }

  for (const lead of candidates) {
    if (shouldStop() || !isSameSession()) {
      progress.stopped = true;
      progress.message = shouldStop()
        ? `Stopped after scoring ${progress.scored} of ${progress.total} leads.`
        : "Signed out before scoring finished.";
      break;
    }

    const left = Math.max(0, quota.limit - quota.used);
    if (left <= 0) {
      progress.message = quota.shared
        ? "Your team's monthly AI limit was reached."
        : "Monthly AI limit reached.";
      break;
    }

    if (isLeadScoringInFlight(lead.id)) {
      progress.skipped++;
      continue;
    }

    progress.currentName = lead.name || lead.company || lead.email || lead.phone || "Lead";
    onProgress({ ...progress });

    markLeadScoringInFlight(lead.id);
    try {
      const result = await request(lead.id, {
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        company: lead.company,
        website: lead.website,
      });
      if (!isSameSession()) {
        progress.stopped = true;
        progress.message = "Signed out before scoring finished.";
        break;
      }
      quota = result.quota;
      progress.quota = quota;
      onQuota(quota);

      const current = store.list().find((item) => item.id === lead.id);
      if (current && !getLeadScore(current)) {
        try {
          store.setScore(lead.id, result.score, result.profileHash);
        } catch {
          progress.stopped = true;
          progress.message = "Browser storage is full. Remaining scores were not saved.";
          break;
        }
      }
      progress.scored++;
      progress[result.score.rating]++;
    } catch (error) {
      if (error instanceof ApiError && error.quota && isSameSession()) {
        quota = error.quota;
        progress.quota = quota;
        onQuota(quota);
      }
      if (isLeadSpecificError(error)) {
        progress.failed++;
        continue;
      }
      progress.failed++;
      progress.stopped = true;
      progress.message =
        error instanceof ApiError && error.code === "scan_limit_reached"
          ? "Monthly AI limit reached."
          : error instanceof ApiError && error.code === "profile_required"
            ? "Save your company profile in Settings to score leads."
            : error instanceof ApiError && error.status === 401
              ? "Your session expired. Sign in again to continue scoring."
              : "AI scoring stopped because the service could not be reached. You can score remaining leads later from Leads.";
      break;
    } finally {
      unmarkLeadScoringInFlight(lead.id);
    }
    onProgress({ ...progress });
  }

  progress.done = true;
  progress.currentName = "";
  if (!progress.message) {
    const parts = [`Scored ${progress.scored} ${progress.scored === 1 ? "lead" : "leads"}`];
    if (progress.failed > 0) parts.push(`${progress.failed} could not be scored`);
    if (progress.skipped > 0) parts.push(`${progress.skipped} left unscored (quota cap)`);
    progress.message = `${parts.join(", ")}.`;
  }
  onProgress({ ...progress });
  return progress;
}

function hasContact({ name, phone, email, company, website }: Lead): boolean {
  return [name, phone, email, company, website].some((value) => value.trim());
}

function isLeadSpecificError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    [400, 409, 422, 502].includes(error.status) &&
    error.code !== "profile_required"
  );
}
