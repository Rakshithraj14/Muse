import type { AiScoreLead, ContactFields, Lead, ScanQuota } from "@leadlens/shared";
import { getLeadScore } from "./lead-score";
import type { LeadStore } from "./lead-store";
import { ApiError } from "./sync/api-client";

interface VisitOptions {
  store: Pick<LeadStore, "list" | "setScore">;
  request: (id: string, contact: ContactFields) => Promise<AiScoreLead>;
  /** False once the user signed out or someone else signed in. Their answers are dropped. */
  isSameSession: () => boolean;
  onQuota: (quota: ScanQuota) => void;
}

/** Leads being scored now. Shared across AutoScoreVisit and bulk import so requests never duplicate. */
const inFlight = new Set<string>();

export function isLeadScoringInFlight(id: string): boolean {
  return inFlight.has(id);
}

export function markLeadScoringInFlight(id: string): void {
  inFlight.add(id);
}

export function unmarkLeadScoringInFlight(id: string): void {
  inFlight.delete(id);
}

/**
 * Scores the leads without a score, one at a time, while the leads are on screen. Each lead is
 * tried once per visit. Failures stay silent: the next visit tries again, and gets the same answer
 * without a new scan if the failure counted and the lead is unchanged.
 */
export class AutoScoreVisit {
  readonly #options: VisitOptions;
  readonly #tried = new Set<string>();
  #isRunning = false;
  #isOver = false;

  constructor(options: VisitOptions) {
    this.#options = options;
  }

  /** Call whenever leads or quota change. Never throws. */
  async run(quota: ScanQuota): Promise<void> {
    if (this.#isRunning) return;
    this.#isRunning = true;
    try {
      let left = quota.limit - quota.used;
      while (left > 0 && !this.#isOver && this.#options.isSameSession()) {
        const lead = this.#next();
        if (!lead) return;
        const latest = await this.#score(lead);
        if (latest) left = latest.limit - latest.used;
      }
    } finally {
      this.#isRunning = false;
    }
  }

  /** A score that is on its way is still saved. */
  stop(): void {
    this.#isOver = true;
  }

  #next(): Lead | undefined {
    return this.#options.store
      .list()
      .find(
        (lead) => !this.#tried.has(lead.id) && !inFlight.has(lead.id) && !getLeadScore(lead) && hasContact(lead),
      );
  }

  async #score({ id, name, phone, email, company, website }: Lead): Promise<ScanQuota | null> {
    const { store, request, isSameSession, onQuota } = this.#options;
    this.#tried.add(id);
    inFlight.add(id);
    try {
      // The lead's own id, so another tab, device or a lost answer never counts a second scan.
      const result = await request(id, { name, phone, email, company, website });
      if (!isSameSession()) return null;
      onQuota(result.quota);
      // It may have been deleted, or scored on another device, in the meantime.
      const current = store.list().find((lead) => lead.id === id);
      if (current && !getLeadScore(current)) store.setScore(id, result.score, result.profileHash);
      return result.quota;
    } catch (error) {
      console.warn("A lead could not be scored. The next visit tries again.", error);
      if (!isAboutThisLead(error)) this.#isOver = true;
      if (!(error instanceof ApiError) || !error.quota || !isSameSession()) return null;
      onQuota(error.quota);
      return error.quota;
    } finally {
      inFlight.delete(id);
    }
  }
}

function hasContact({ name, phone, email, company, website }: Lead): boolean {
  return [name, phone, email, company, website].some((value) => value.trim());
}

/** Anything else (offline, AI down, limit reached, full storage) would fail for the next lead too. */
function isAboutThisLead(error: unknown): boolean {
  return (
    error instanceof ApiError && [400, 409, 422, 502].includes(error.status) && error.code !== "profile_required"
  );
}
