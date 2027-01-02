import type { BillingHistory, BillingOrder } from "@leadlens/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanStatus } from "./core/plan-store";

const mocks = vi.hoisted(() => ({
  syncStatus: null as { user: { id: string; name: string; email: string } | null } | null,
  syncClient: null as { getToken: () => string | null; getApi: () => unknown } | null,
}));

vi.mock("./plan", () => ({
  usePlan: (): PlanStatus => ({
    plan: "free",
    hasPaidAccess: false,
    scans: { used: 0, limit: 10, resetsAt: "2027-02-01T00:00:00.000Z" },
  }),
  planStore: { refresh: () => Promise.resolve() },
}));

vi.mock("./sync", () => ({
  useSyncStatus: () => mocks.syncStatus,
  get sync() {
    return mocks.syncClient;
  },
}));

const { BillingHistorySection, PlansPanel } = await import("./components/PlansPanel");

function makeOrder(overrides: Partial<BillingOrder> = {}): BillingOrder {
  return {
    orderId: "order_1",
    plan: "pro",
    amountPaise: 49_900,
    currency: "INR",
    status: "paid",
    state: "paid",
    paymentId: "pay_1",
    createdAt: "2026-12-10T09:00:00.000Z",
    paidAt: "2026-12-10T09:01:00.000Z",
    chargedAt: "2026-12-10T09:01:00.000Z",
    monthEnd: "2027-01-10T09:00:00.000Z",
    refundedAt: null,
    refundedPaise: 0,
    refunds: [],
    extraPayments: [],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.syncStatus = null;
  mocks.syncClient = null;
});

describe("PlansPanel billing history visibility", () => {
  it("hides the billing history section when signed out", () => {
    const html = renderToStaticMarkup(createElement(PlansPanel));
    expect(html).not.toContain("Billing history");
  });

  it("shows the billing history section when signed in", () => {
    mocks.syncStatus = { user: { id: "u1", name: "Asha", email: "asha@example.com" } };
    mocks.syncClient = { getToken: () => "tok", getApi: () => ({}) };
    const html = renderToStaticMarkup(createElement(PlansPanel));
    expect(html).toContain("Billing history");
    expect(html).toContain("Loading billing history");
  });
});

describe("BillingHistorySection", () => {
  it("renders loading, error with retry, and empty states", () => {
    const loading = renderToStaticMarkup(
      createElement(BillingHistorySection, { history: null, phase: "loading", onRetry: () => {} }),
    );
    expect(loading).toContain('role="status"');
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain("Loading billing history");

    const error = renderToStaticMarkup(
      createElement(BillingHistorySection, { history: null, phase: "error", onRetry: () => {} }),
    );
    expect(error).toContain('role="alert"');
    expect(error).toContain("Could not load billing history.");
    expect(error).toContain("Retry");

    const empty = renderToStaticMarkup(
      createElement(BillingHistorySection, { history: { orders: [] }, phase: "ready", onRetry: () => {} }),
    );
    expect(empty).toContain("No payments yet.");
    expect(empty).not.toContain("<details");
  });

  it("renders all order states, refunds, duplicate charges, and collapsed incomplete checkouts with real list semantics", () => {
    const history: BillingHistory = {
      orders: [
        makeOrder({
          orderId: "o_paid",
          plan: "pro",
          amountPaise: 49_900,
          state: "paid",
        }),
        makeOrder({
          orderId: "o_part",
          plan: "team",
          amountPaise: 150_000,
          state: "partially_refunded",
          refundedPaise: 50_050,
          refunds: [
            { id: "r2", amountPaise: 30_050, currency: "INR", createdAt: "2026-12-12T09:00:00.000Z" },
            { id: "r1", amountPaise: 20_000, currency: "INR", createdAt: "2026-12-11T09:00:00.000Z" },
          ],
          extraPayments: [
            {
              paymentId: "p_dup_1",
              amountPaise: 150_000,
              currency: "INR",
              state: "duplicate_kept",
              createdAt: "2026-12-10T09:05:00.000Z",
              refundedPaise: 0,
              refunds: [],
            },
            {
              paymentId: "p_dup_2",
              amountPaise: 150_000,
              currency: "INR",
              state: "duplicate_partially_refunded",
              createdAt: "2026-12-10T09:06:00.000Z",
              refundedPaise: 40_000,
              refunds: [{ id: "rd1", amountPaise: 40_000, currency: "INR", createdAt: "2026-12-11T10:00:00.000Z" }],
            },
            {
              paymentId: "p_dup_3",
              amountPaise: 150_000,
              currency: "INR",
              state: "duplicate_refunded",
              createdAt: "2026-12-10T09:07:00.000Z",
              refundedPaise: 150_000,
              refunds: [{ id: "rd2", amountPaise: 150_000, currency: "INR", createdAt: "2026-12-12T10:00:00.000Z" }],
            },
          ],
        }),
        makeOrder({
          orderId: "o_ref_done",
          state: "refunded",
          refundedPaise: 49_900,
          refundedAt: "2026-12-13T09:00:00.000Z",
        }),
        makeOrder({
          orderId: "o_ref_pending",
          state: "refunded",
          refundedPaise: 49_900,
          refundedAt: null,
          refunds: [{ id: "rf_usd", amountPaise: 49_900, currency: "USD", createdAt: "2026-12-14T09:00:00.000Z" }],
        }),
        makeOrder({
          orderId: "o_inc",
          state: "checkout_incomplete",
          status: "created",
          paymentId: null,
          paidAt: null,
          chargedAt: null,
          monthEnd: null,
        }),
      ],
    };

    const html = renderToStaticMarkup(
      createElement(BillingHistorySection, { history, phase: "ready", onRetry: () => {} }),
    );
    expect(html).toContain("<ul");
    expect(html).toContain("<li");
    expect(html).toContain("Paid, month runs to");
    expect(html).toContain("₹500.50 refunded of ₹1,500");
    expect(html).toContain("₹300.50");
    expect(html).toContain("₹200");
    expect(html).toContain("Fully refunded, month taken back on");
    expect(html).toContain("Fully refunded, month update pending");
    expect(html).toContain("Not counted in INR total");
    expect(html).toContain("Charged twice: ₹1,500, not refunded");
    expect(html).not.toContain("refund pending");
    expect(html).toContain("Charged twice: ₹1,500, ₹400 refunded of ₹1,500");
    expect(html).toContain("Charged twice: ₹1,500, refunded");
    expect(html).toContain("1 incomplete checkout (not charged)");
    expect(html).toContain("Checkout not completed, no charge");
    expect(html).toContain("<details");
    expect(html).not.toContain("<details open");
    expect(html).not.toContain("—");
  });

  it("shows empty notice alongside collapsed incomplete checkouts when no charge succeeded", () => {
    const history: BillingHistory = {
      orders: [
        makeOrder({
          orderId: "o_inc_1",
          state: "checkout_incomplete",
          status: "created",
          paymentId: null,
          paidAt: null,
          chargedAt: null,
          monthEnd: null,
        }),
        makeOrder({
          orderId: "o_inc_2",
          state: "checkout_incomplete",
          status: "created",
          paymentId: null,
          paidAt: null,
          chargedAt: null,
          monthEnd: null,
        }),
      ],
    };
    const html = renderToStaticMarkup(
      createElement(BillingHistorySection, { history, phase: "ready", onRetry: () => {} }),
    );
    expect(html).toContain("No payments yet.");
    expect(html).toContain("2 incomplete checkouts (not charged)");
    expect(html).not.toContain('aria-label="Completed charges"');
  });
});
