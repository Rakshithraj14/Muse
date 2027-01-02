import type {
  AnalyticsSummary,
  BillingHistory,
  Card,
  CompanyProfile,
  PlanInfo,
  ScanQuota,
  SubscriptionInfo,
} from "@leadlens/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AccountCache,
  accountCacheKey,
  beginAccountRead,
  clearAccountCache,
  commitAccountRead,
  getCachedAccount,
  invalidateAccountCache,
  setAccountCache,
} from "./account-cache";

const proSub: SubscriptionInfo = {
  plan: "pro",
  status: "active",
  periodEnd: "2027-01-31T00:00:00.000Z",
  nextPlan: null,
  nextPeriodEnd: null,
};

const freeSub: SubscriptionInfo = {
  plan: "free",
  status: "none",
  periodEnd: null,
  nextPlan: null,
  nextPeriodEnd: null,
};

const profile: CompanyProfile = {
  company: "Northline Textiles",
  offering: "Woven fabrics",
  idealCustomer: "Apparel brands",
};

const quota: ScanQuota = {
  used: 12,
  limit: 200,
  resetsAt: "2027-02-01T00:00:00.000Z",
};

const card: Card = {
  slug: "asha-rao",
  visibility: "public",
  hiddenFields: [],
  leadForm: true,
  name: "Asha Rao",
  title: "Founder",
  company: "Northline",
  phone: "",
  email: "asha@example.com",
  website: "",
  location: "Bengaluru",
  bio: "",
};

const analytics: AnalyticsSummary = {
  totalLeads: 10,
  leadsLast7Days: 3,
  leadsLast30Days: 8,
  withPhone: 7,
  withEmail: 8,
  withBoth: 6,
  missingContact: 1,
  scansPerDay: [],
  byStatus: { "follow-up": 4, contacted: 3, connected: 3 },
  byRating: { hot: 2, warm: 3, cold: 1, unrated: 4 },
  opportunities: 5,
  openFollowUps: 3,
  remindersDue: { overdue: 1, today: 2, upcoming: 3, completed: 4 },
  byEvent: [],
  aiScansThisMonth: 5,
  sequencesActive: 2,
  sequencesReplied: 1,
  responseRate: 50,
};

const plans: PlanInfo[] = [
  { id: "free", name: "Free", scansPerMonth: 0, ocrScansPerMonth: 10, pricePaise: null },
  { id: "pro", name: "Pro", scansPerMonth: 200, ocrScansPerMonth: null, pricePaise: 49900 },
];

beforeEach(() => {
  clearAccountCache();
});

describe("accountCacheKey", () => {
  it("returns null when userId or token is missing", () => {
    expect(accountCacheKey(null, "tok")).toBeNull();
    expect(accountCacheKey("", "tok")).toBeNull();
    expect(accountCacheKey("user-1", null)).toBeNull();
    expect(accountCacheKey("user-1", "")).toBeNull();
  });

  it("isolates distinct users and distinct tokens without delimiter collisions", () => {
    expect(accountCacheKey("a", "b")).not.toBe(accountCacheKey("a", "c"));
    expect(accountCacheKey("a", "b")).not.toBe(accountCacheKey("x", "b"));
    expect(accountCacheKey("a:b", "c")).not.toBe(accountCacheKey("a", "b:c"));
  });
});

describe("AccountCache", () => {
  it("returns undefined before any live API response is stored", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");
    expect(cache.get(key, "subscription")).toBeUndefined();
    expect(cache.get(key, "billingHistory")).toBeUndefined();
    expect(cache.get(key, "companyProfile")).toBeUndefined();
    expect(cache.get(key, "quota")).toBeUndefined();
    expect(cache.get(key, "card")).toBeUndefined();
    expect(cache.get(key, "analytics")).toBeUndefined();
  });

  it("distinguishes cached null (confirmed absent on server) from uncached undefined", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");
    const seq = cache.beginRead();
    expect(cache.commitRead(key, "card", null, seq)).toBe(true);
    expect(cache.commitRead(key, "companyProfile", null, seq)).toBe(true);
    expect(cache.get(key, "card")).toBeNull();
    expect(cache.get(key, "companyProfile")).toBeNull();
    expect(cache.get(key, "subscription")).toBeUndefined();
  });

  it("never leaks data across user IDs or tokens", () => {
    const cache = new AccountCache();
    const keyA = accountCacheKey("u1", "t1");
    const keyARenewed = accountCacheKey("u1", "t2");
    const keyB = accountCacheKey("u2", "t1");

    cache.set(keyA, "subscription", proSub);
    const history: BillingHistory = { orders: [] };
    cache.set(keyA, "billingHistory", history);
    cache.set(keyA, "card", card);
    cache.set(keyA, "companyProfile", profile);
    cache.set(keyA, "quota", quota);
    cache.set(keyA, "analytics", analytics);

    expect(cache.get(keyA, "subscription")).toEqual(proSub);
    expect(cache.get(keyA, "billingHistory")).toEqual(history);
    expect(cache.get(keyARenewed, "subscription")).toBeUndefined();
    expect(cache.get(keyARenewed, "billingHistory")).toBeUndefined();
    expect(cache.get(keyB, "billingHistory")).toBeUndefined();
    expect(cache.get(keyB, "card")).toBeUndefined();
    expect(cache.get(keyB, "analytics")).toBeUndefined();
  });

  it("drops an in-flight read if invalidate ran before it resolved", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");

    cache.set(key, "subscription", freeSub);
    const staleRead = cache.beginRead();
    cache.invalidate(key, "subscription");

    expect(cache.commitRead(key, "subscription", freeSub, staleRead)).toBe(false);
    expect(cache.get(key, "subscription")).toBeUndefined();

    const freshRead = cache.beginRead();
    expect(cache.commitRead(key, "subscription", proSub, freshRead)).toBe(true);
    expect(cache.get(key, "subscription")).toEqual(proSub);
  });

  it("drops an in-flight read if a mutation wrote newer data first", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");

    const staleRead = cache.beginRead();
    const updatedCard: Card = { ...card, name: "Asha Updated" };
    cache.set(key, "card", updatedCard);

    expect(cache.commitRead(key, "card", card, staleRead)).toBe(false);
    expect(cache.get(key, "card")).toEqual(updatedCard);
  });

  it("drops an older concurrent read when a newer read committed first", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");

    const slowOldRead = cache.beginRead();
    const fastNewRead = cache.beginRead();

    expect(cache.commitRead(key, "quota", { ...quota, used: 15 }, fastNewRead)).toBe(true);
    expect(cache.commitRead(key, "quota", { ...quota, used: 12 }, slowOldRead)).toBe(false);
    expect(cache.get(key, "quota")?.used).toBe(15);
  });

  it("drops in-flight reads started before clear (sign-out), even after signing back in", () => {
    const cache = new AccountCache();
    const key = accountCacheKey("u1", "t1");

    const preSignOutRead = cache.beginRead();
    cache.set(key, "subscription", proSub);
    cache.clear();

    expect(cache.get(key, "subscription")).toBeUndefined();
    expect(cache.commitRead(key, "subscription", proSub, preSignOutRead)).toBe(false);
    expect(cache.get(key, "subscription")).toBeUndefined();

    const postSignInRead = cache.beginRead();
    expect(cache.commitRead(key, "subscription", freeSub, postSignInRead)).toBe(true);
    expect(cache.get(key, "subscription")).toEqual(freeSub);
  });

  it("keeps public plan catalog across clear and ignores empty plan arrays", () => {
    const cache = new AccountCache();
    const seq1 = cache.beginRead();
    expect(cache.commitPlansRead([], seq1)).toBe(false);
    expect(cache.getPlans()).toBeUndefined();

    const seq2 = cache.beginRead();
    expect(cache.commitPlansRead(plans, seq2)).toBe(true);
    cache.clear();
    expect(cache.getPlans()).toEqual(plans);
  });

  it("tracks fetchedAt timestamp with injected clock", () => {
    let now = 1000;
    const cache = new AccountCache(() => now);
    const key = accountCacheKey("u1", "t1");
    cache.set(key, "companyProfile", profile);
    expect(cache.getEntry(key, "companyProfile")).toEqual({ value: profile, fetchedAt: 1000 });
    now = 5000;
    const seq = cache.beginRead();
    cache.commitRead(key, "companyProfile", { ...profile, company: "Updated" }, seq);
    expect(cache.getEntry(key, "companyProfile")).toEqual({
      value: { ...profile, company: "Updated" },
      fetchedAt: 5000,
    });
  });

  it("works cleanly through the module-level helpers", () => {
    const key = accountCacheKey("u1", "t1");
    const seq = beginAccountRead();
    expect(commitAccountRead(key, "subscription", proSub, seq)).toBe(true);
    expect(getCachedAccount(key, "subscription")).toEqual(proSub);
    invalidateAccountCache(key, "subscription");
    expect(getCachedAccount(key, "subscription")).toBeUndefined();
    setAccountCache(key, "analytics", analytics);
    clearAccountCache();
    expect(getCachedAccount(key, "analytics")).toBeUndefined();
  });

  it("silently ignores writes when key is null", () => {
    const cache = new AccountCache();
    const seq = cache.beginRead();
    cache.set(null, "subscription", proSub);
    cache.invalidate(null, "subscription");
    expect(cache.commitRead(null, "subscription", proSub, seq)).toBe(false);
    expect(cache.get(null, "subscription")).toBeUndefined();
  });
});
