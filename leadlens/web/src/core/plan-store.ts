import type { Entitlements, Plan } from "@leadlens/shared";
import { currentMonthlyCycle } from "@leadlens/shared/scan-cycle";
import { ApiError, type ApiClient } from "./sync/api-client";
import { StoredValue } from "./sync/stored-value";

/** Photos that can be read per calendar month without an account. The API has the same for its Free plan. */
export const FREE_SCANS = 10;
/** What the API said last counts this long without asking again, such as at a fair without a connection. */
const TRUSTED_MS = 7 * 86_400_000;
/** A scan waits this long for the API, and then goes on without it. */
const PATIENCE_MS = 4_000;

export interface PlanStatus {
  /** The user's own plan. */
  plan: Plan;
  /** A paid plan, or a place in a team that runs. Without it there are no ratings, mail or WhatsApp. */
  hasPaidAccess: boolean;
  /** Photos read in the current monthly cycle (UTC). A limit of null means no limit. */
  scans: { used: number; limit: number | null; resetsAt: string };
}

interface Saved {
  /** The month that `scans` and `unsent` belong to, such as "2026-07". */
  period: string;
  /** The photos that were counted on this device. */
  scans: string[];
  /** Those the API does not know of yet. Without a user, whoever signs in next gets them, like the leads. */
  unsent: Array<{ userId: string | null; id: string }>;
  /** What the API said last, by user id, as several people may use one browser. */
  known: Record<string, { entitlements: Entitlements; checkedAt: number }>;
}

interface Options {
  storage: Storage;
  /** Null while accounts are switched off. */
  api: ApiClient | null;
  /** The signed-in user, or null. `plan` is the one at sign-in. */
  session: () => { token: string; userId: string; plan: Plan; createdAt?: string } | null;
  /** Also set once the session has run out by itself. */
  accountId: () => string | null;
  now?: () => number;
}

const isSaved = (value: unknown) => {
  const saved = value as Saved | null;
  return (
    typeof saved?.period === "string" &&
    Array.isArray(saved.scans) &&
    Array.isArray(saved.unsent) &&
    typeof saved.known === "object" &&
    saved.known !== null
  );
};

/**
 * What the user may do right now, also without a connection, and how many photos they have read.
 * The API counts for signed-in users. Nothing here ever throws, as no scan may fail because of it.
 */
export class PlanStore {
  readonly #options: Options;
  readonly #now: () => number;
  readonly #saved: StoredValue<Saved>;
  readonly #listeners = new Set<() => void>();
  /** Used once the browser refuses to store anything. */
  #memory: Saved | null = null;
  #status: PlanStatus | null = null;
  #token: string | null = null;
  /** One request after the other, so that an older answer never replaces a newer one. */
  #work: Promise<void> = Promise.resolve();
  #nextRefresh: Promise<void> | null = null;
  /** The API did not answer in time. Scans do not wait for it again until it does. */
  #isStalled = false;

  constructor(options: Options) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#saved = new StoredValue<Saved>(options.storage, "leadlens.plan.v1", isSaved);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Returns the same object until something changes. */
  getStatus = (): PlanStatus => {
    const status = this.#findStatus();
    if (JSON.stringify(status) !== JSON.stringify(this.#status)) this.#status = status;
    return this.#status!;
  };

  /** Call when the user may have changed. */
  sessionChanged(): void {
    const token = this.#options.session()?.token ?? null;
    if (token === this.#token) return;
    this.#token = token;
    this.#isStalled = false;
    this.#changed();
    void this.refresh();
  }

  /** Another tab changed the storage. */
  storageChanged(): void {
    this.#changed();
  }

  /** Sends what the API does not know yet, and asks what the user may do. */
  refresh(): Promise<void> {
    // One that has not started yet does the same.
    this.#nextRefresh ??= this.#queue(async () => {
      this.#nextRefresh = null;
      await this.#sendScans();
      await this.#ask((api, token) => api.getEntitlements(token));
    });
    return this.#nextRefresh;
  }

  /** Only if the last answer is older than that. */
  refreshAfter(ms: number): void {
    const id = this.#options.session()?.userId;
    const checkedAt = id ? this.#read().known[id]?.checkedAt : undefined;
    if (id && (checkedAt === undefined || Math.abs(this.#now() - checkedAt) >= ms)) void this.refresh();
  }

  /** Whether the photo may be read. `id` is made once per photo, and one that was counted can be read again. */
  async canScan(id: string): Promise<boolean> {
    if (this.#isAllowed(id)) return true;
    // The user may have a better plan since, or a place in a team.
    await this.#wait(this.refresh());
    return this.#isAllowed(id);
  }

  /** Counts a photo in which contact details were found. False if none are left, such as after a scan on another device. */
  async claim(id: string): Promise<boolean> {
    if (!(await this.canScan(id))) return false;
    if (this.getStatus().scans.limit === null || this.#read().scans.includes(id)) return true;
    const userId = this.#options.accountId();
    this.#write((saved) => {
      saved.scans.push(id);
      saved.unsent.push({ userId, id });
    });
    await this.#wait(this.#queue(() => this.#sendScans()));
    return this.#read().scans.includes(id);
  }

  #isAllowed(id: string): boolean {
    const { used, limit } = this.getStatus().scans;
    return limit === null || used < limit || this.#read().scans.includes(id);
  }

  #findStatus(): PlanStatus {
    const { scans, unsent, known } = this.#read();
    const now = this.#now();
    const sessionCreatedAt = this.#options.session()?.createdAt;
    const resetsAt = sessionCreatedAt
      ? currentMonthlyCycle(sessionCreatedAt, new Date(now)).resetsAt
      : startOfNextMonth(now);
    const userId = this.#options.accountId();
    const last = userId ? known[userId] : undefined;
    if (last && now - last.checkedAt < TRUSTED_MS) {
      const { plan, hasTeamAccess, ocr } = last.entitlements;
      const rawResetMs = Date.parse(ocr.resetsAt);
      const hasValidReset = Number.isFinite(rawResetMs);
      const cycleRolled = hasValidReset && rawResetMs <= now;
      const counted = cycleRolled ? 0 : ocr.used;
      const cycleResetsAt =
        hasValidReset && !cycleRolled
          ? ocr.resetsAt
          : currentMonthlyCycle(
              sessionCreatedAt ?? (hasValidReset ? ocr.resetsAt : null),
              new Date(now),
            ).resetsAt;
      const waiting = unsent.filter((scan) => scan.userId === userId || scan.userId === null).length;
      return {
        plan,
        hasPaidAccess: plan !== "free" || hasTeamAccess,
        scans: { used: counted + waiting, limit: ocr.limit, resetsAt: cycleResetsAt },
      };
    }
    const plan = (!last && this.#options.session()?.plan) || "free";
    return {
      plan,
      hasPaidAccess: plan !== "free",
      scans: { used: scans.length, limit: plan === "free" ? FREE_SCANS : null, resetsAt },
    };
  }

  async #sendScans(): Promise<void> {
    const userId = this.#options.session()?.userId;
    if (!userId) return;
    for (const { userId: owner, id } of this.#read().unsent) {
      if (owner !== null && owner !== userId) continue;
      const isRefused = await this.#ask((api, token) => api.countOcrScan(token, id));
      this.#write((saved) => {
        saved.unsent = saved.unsent.filter((scan) => scan.id !== id);
        // Those made before signing in still count once signed out again.
        if (isRefused && owner) saved.scans = saved.scans.filter((scan) => scan !== id);
      });
    }
  }

  /** Stores the answer. True if the API refused. Throws if there is no answer, or the user has changed since. */
  async #ask(request: (api: ApiClient, token: string) => Promise<Entitlements>): Promise<boolean> {
    const { api, session } = this.#options;
    const current = session();
    if (!api || !current) return false;
    const { token, userId } = current;
    let entitlements: Entitlements;
    let isRefused = false;
    try {
      entitlements = await request(api, token).catch((error: unknown) => {
        if (!(error instanceof ApiError) || error.code !== "ocr_limit_reached") throw error;
        isRefused = true;
        return api.getEntitlements(token);
      });
    } finally {
      this.#isStalled = false;
    }
    if (session()?.token !== token) throw new Error("The user has changed.");
    this.#write((saved) => (saved.known[userId] = { entitlements, checkedAt: this.#now() }));
    return isRefused;
  }

  #queue(work: () => Promise<void>): Promise<void> {
    this.#work = this.#work
      .then(work)
      .catch((error: unknown) => console.warn("The plan could not be checked. The next sync tries again.", error));
    return this.#work;
  }

  async #wait(work: Promise<void>): Promise<void> {
    if (this.#isStalled || !this.#options.session()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.#isStalled = true;
        resolve();
      }, PATIENCE_MS);
    });
    await Promise.race([work, patience]);
    clearTimeout(timer);
  }

  #read(): Saved {
    const saved = this.#memory ?? this.#saved.get();
    const period = new Date(this.#now()).toISOString().slice(0, 7);
    if (saved?.period === period) return saved;
    const unsent = (saved?.unsent ?? []).filter((scan) => scan.userId !== null);
    return { period, scans: [], unsent, known: saved?.known ?? {} };
  }

  #write(edit: (saved: Saved) => void): void {
    const saved = structuredClone(this.#read());
    edit(saved);
    try {
      this.#saved.set(saved);
      this.#memory = null;
    } catch (error) {
      console.warn("The scans of this month could not be stored.", error);
      this.#memory = saved;
    }
    this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

function startOfNextMonth(now: number): string {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1)).toISOString();
}
