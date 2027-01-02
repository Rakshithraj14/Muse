import type {
  AnalyticsSummary,
  BillingHistory,
  Card,
  CompanyProfile,
  PlanInfo,
  ScanQuota,
  SubscriptionInfo,
} from "@leadlens/shared";

export interface AccountResources {
  /** Only populated from live /subscription or subscription mutation API responses. */
  subscription: SubscriptionInfo;
  billingHistory: BillingHistory;
  companyProfile: CompanyProfile | null;
  quota: ScanQuota;
  card: Card | null;
  analytics: AnalyticsSummary;
}

export type AccountResourceKey = keyof AccountResources;

export interface AccountCacheEntry<T> {
  value: T;
  fetchedAt: number;
}

interface Slot<T = unknown> {
  entry?: AccountCacheEntry<T>;
  invalidatedAt: number;
  committedAt: number;
}

/**
 * In-memory stale-while-revalidate cache keyed by user ID and session token.
 *
 * Uses a monotonic sequence number so:
 * - In-flight reads started before an invalidate/mutation/clear are dropped.
 * - Older concurrent reads cannot overwrite newer committed reads.
 * - Distinct user/token pairs never share cached account data.
 * - `null` values (e.g. no card or company profile yet) are cached distinctly
 *   from a missing cache entry (`undefined`).
 */
export class AccountCache {
  readonly #slots = new Map<string, Map<AccountResourceKey, Slot>>();
  readonly #now: () => number;
  #seq = 0;
  #clearedAt = 0;
  #plansSlot: Slot<PlanInfo[]> = { invalidatedAt: 0, committedAt: 0 };

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get<K extends AccountResourceKey>(
    key: string | null,
    resource: K,
  ): AccountResources[K] | undefined {
    if (!key) return undefined;
    const slot = this.#slots.get(key)?.get(resource);
    return slot?.entry ? (slot.entry.value as AccountResources[K]) : undefined;
  }

  getEntry<K extends AccountResourceKey>(
    key: string | null,
    resource: K,
  ): AccountCacheEntry<AccountResources[K]> | undefined {
    if (!key) return undefined;
    const slot = this.#slots.get(key)?.get(resource);
    return slot?.entry as AccountCacheEntry<AccountResources[K]> | undefined;
  }

  /** Capture a sequence token before starting an async read. */
  beginRead(): number {
    return ++this.#seq;
  }

  /**
   * Store the result of an async read only if no clear, invalidation, mutation,
   * or newer read has occurred since `readSeq` was captured.
   * Returns true if the value was committed.
   */
  commitRead<K extends AccountResourceKey>(
    key: string | null,
    resource: K,
    value: AccountResources[K],
    readSeq: number,
  ): boolean {
    if (!key) return false;
    if (readSeq <= this.#clearedAt) return false;
    const slot = this.#getOrCreateSlot(key, resource);
    if (readSeq <= slot.invalidatedAt) return false;
    if (readSeq < slot.committedAt) return false;
    slot.committedAt = readSeq;
    slot.entry = { value, fetchedAt: this.#now() };
    return true;
  }

  /** Store a live mutation response and reject any earlier in-flight reads. */
  set<K extends AccountResourceKey>(
    key: string | null,
    resource: K,
    value: AccountResources[K],
  ): void {
    if (!key) return;
    const writeSeq = ++this.#seq;
    const slot = this.#getOrCreateSlot(key, resource);
    slot.invalidatedAt = writeSeq;
    slot.committedAt = writeSeq;
    slot.entry = { value, fetchedAt: this.#now() };
  }

  /** Remove a cached resource and reject any earlier in-flight reads for it. */
  invalidate<K extends AccountResourceKey>(key: string | null, resource: K): void {
    if (!key) return;
    const invSeq = ++this.#seq;
    const slot = this.#getOrCreateSlot(key, resource);
    slot.invalidatedAt = invSeq;
    slot.committedAt = invSeq;
    slot.entry = undefined;
  }

  /** Drop every cached account entry (e.g. on sign-out or session switch). */
  clear(): void {
    this.#clearedAt = ++this.#seq;
    this.#slots.clear();
  }

  /** Public plan catalog (not user-specific; survives account sign-out). */
  getPlans(): PlanInfo[] | undefined {
    return this.#plansSlot.entry?.value;
  }

  commitPlansRead(plans: PlanInfo[], readSeq: number): boolean {
    if (plans.length === 0) return false;
    if (readSeq <= this.#plansSlot.invalidatedAt) return false;
    if (readSeq < this.#plansSlot.committedAt) return false;
    this.#plansSlot.committedAt = readSeq;
    this.#plansSlot.entry = { value: plans, fetchedAt: this.#now() };
    return true;
  }

  #getOrCreateSlot(key: string, resource: AccountResourceKey): Slot {
    let bucket = this.#slots.get(key);
    if (!bucket) {
      bucket = new Map();
      this.#slots.set(key, bucket);
    }
    let slot = bucket.get(resource);
    if (!slot) {
      slot = { invalidatedAt: 0, committedAt: 0 };
      bucket.set(resource, slot);
    }
    return slot;
  }
}

/** Builds a collision-free cache key scoped to both user ID and session token. */
export function accountCacheKey(userId: string | null | undefined, token: string | null | undefined): string | null {
  if (!userId || !token) return null;
  return `${userId}\0${token}`;
}

const accountCache = new AccountCache();

export const getCachedAccount = <K extends AccountResourceKey>(key: string | null, resource: K) =>
  accountCache.get(key, resource);
export const beginAccountRead = () => accountCache.beginRead();
export const commitAccountRead = <K extends AccountResourceKey>(
  key: string | null,
  resource: K,
  value: AccountResources[K],
  readSeq: number,
) => accountCache.commitRead(key, resource, value, readSeq);
export const setAccountCache = <K extends AccountResourceKey>(
  key: string | null,
  resource: K,
  value: AccountResources[K],
) => accountCache.set(key, resource, value);
export const invalidateAccountCache = <K extends AccountResourceKey>(
  key: string | null,
  resource: K,
) => accountCache.invalidate(key, resource);
export const clearAccountCache = () => accountCache.clear();
export const getCachedPlans = () => accountCache.getPlans();
export const commitPlansRead = (plans: PlanInfo[], readSeq: number) =>
  accountCache.commitPlansRead(plans, readSeq);
