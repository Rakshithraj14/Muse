import { describe, expect, it } from "vitest";
import {
  addMonth, cancel, checkPurchase, downgrade, pay, resume, running, type SubscriptionState,
} from "../src/billing/subscription";

const NOW = "2026-12-01T00:00:00.000Z";
const day = (days: number) => new Date(Date.parse(NOW) + days * 86_400_000).toISOString();
const state = (changes: Partial<SubscriptionState> = {}): SubscriptionState => ({
  plan: "pro", periodEnd: day(20), cancelAtEnd: false, nextPlan: null, nextPeriodEnd: null, ...changes,
});

describe("addMonth", () => {
  it.each([
    ["2026-12-15T10:00:00.000Z", "2027-01-15T10:00:00.000Z"],
    ["2027-01-31T10:00:00.000Z", "2027-02-28T10:00:00.000Z"],
    ["2028-01-31T10:00:00.000Z", "2028-02-29T10:00:00.000Z"],
    ["2026-08-31T23:59:59.999Z", "2026-09-30T23:59:59.999Z"],
  ])("%s becomes %s", (from, to) => expect(addMonth(from)).toBe(to));
});

describe("running", () => {
  it("ends at the end of the period, to the millisecond", () => {
    expect(running(state({ periodEnd: day(0) }), NOW)).toBeNull();
    expect(running(state({ periodEnd: "2026-12-01T00:00:00.001Z" }), NOW)).not.toBeNull();
  });
  it("moves on to a paid next period, but not to an unpaid one", () => {
    const ended = state({ plan: "team", periodEnd: day(-1), nextPlan: "pro" });
    expect(running(ended, NOW)).toBeNull();
    expect(running({ ...ended, nextPeriodEnd: day(30) }, NOW)).toEqual(state({ periodEnd: day(30) }));
    expect(running({ ...ended, nextPeriodEnd: day(-0.5) }, NOW)).toBeNull();
  });
});

describe("pay", () => {
  it("starts a month, also after an earlier one ended", () => {
    const started = state({ periodEnd: addMonth(NOW) });
    expect(pay(null, "pro", NOW)).toEqual(started);
    expect(pay(state({ periodEnd: day(-9), cancelAtEnd: true, nextPlan: "pro" }), "pro", NOW)).toEqual(started);
  });
  it("renews from the end of the period and takes back a cancellation", () => {
    expect(pay(state({ cancelAtEnd: true }), "pro", NOW)).toEqual(state({ periodEnd: addMonth(day(20)) }));
  });
  it("upgrades at once and keeps the days left on the lower plan for afterwards", () => {
    const next = pay(state(), "team", NOW);
    expect(next).toMatchObject({ plan: "team", periodEnd: addMonth(NOW), nextPlan: "pro" });
    expect(Date.parse(next.nextPeriodEnd!) - Date.parse(next.periodEnd)).toBe(20 * 86_400_000);
  });
  it("starts a lower plan after the period, and never drops a second payment", () => {
    const once = pay(state({ plan: "team", nextPlan: "pro" }), "pro", NOW);
    expect(once).toMatchObject({ plan: "team", periodEnd: day(20), nextPeriodEnd: addMonth(day(20)) });
    expect(pay(once, "pro", NOW).nextPeriodEnd).toBe(addMonth(addMonth(day(20))));
  });
  it("moves the paid next period when the current one is renewed", () => {
    const saved = state({ plan: "team", nextPlan: "pro", nextPeriodEnd: day(50) });
    const next = pay(saved, "team", NOW);
    expect(Date.parse(next.nextPeriodEnd!) - Date.parse(next.periodEnd)).toBe(30 * 86_400_000);
  });
});

describe("changes without a payment", () => {
  it("cancel keeps the paid time, and resume takes it back", () => {
    const canceled = cancel(state(), NOW);
    expect(canceled).toEqual(state({ cancelAtEnd: true }));
    expect(cancel(canceled, NOW)).toEqual(canceled);
    expect(resume(canceled, NOW)).toEqual(state());
  });
  it("downgrade waits for the end of the period", () => {
    const next = downgrade(state({ plan: "team", cancelAtEnd: true }), "pro", NOW);
    expect(next).toEqual(state({ plan: "team", nextPlan: "pro" }));
    expect(resume(next, NOW).nextPlan).toBeNull();
    expect(resume({ ...next, nextPeriodEnd: day(50) }, NOW).nextPlan).toBe("pro");
  });
  it("refuses what makes no sense", () => {
    const refusal = (code: string) => expect.objectContaining({ status: 409, code });
    expect(() => cancel(null, NOW)).toThrow(refusal("no_subscription"));
    expect(() => resume(state({ periodEnd: day(-1) }), NOW)).toThrow(refusal("no_subscription"));
    expect(() => downgrade(state(), "pro", NOW)).toThrow(refusal("not_a_downgrade"));
    expect(() => downgrade(state(), "team", NOW)).toThrow(refusal("not_a_downgrade"));
  });
});

describe("checkPurchase", () => {
  const team = state({ plan: "team", periodEnd: day(5) });
  it.each<[string, SubscriptionState | null, "pro" | "team"]>([
    ["a first plan", null, "pro"],
    ["an upgrade at any time", state(), "team"],
    ["a renewal in the last days", state({ periodEnd: day(7) }), "pro"],
    ["the lower plan once it is chosen", { ...team, nextPlan: "pro" }, "pro"],
  ])("allows %s", (_name, saved, plan) => expect(() => checkPurchase(saved, plan, NOW)).not.toThrow());
  it.each<[string, SubscriptionState, "pro" | "team", string]>([
    ["an early renewal", state({ periodEnd: day(7.1) }), "pro", "renewal_too_early"],
    ["a lower plan that was not chosen", team, "pro", "downgrade_first"],
    ["a next period that is paid", { ...team, nextPlan: "pro", nextPeriodEnd: day(35) }, "pro", "already_renewed"],
  ])("refuses %s", (_name, saved, plan, code) =>
    expect(() => checkPurchase(saved, plan, NOW)).toThrow(expect.objectContaining({ code })),
  );
});
