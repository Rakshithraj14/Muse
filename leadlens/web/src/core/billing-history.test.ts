import type { BillingExtraPayment, BillingOrder, BillingRefund } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import {
  describeExtraPaymentState,
  describeOrderState,
  describeRefund,
  formatBillingAmount,
  formatBillingDate,
  formatBillingPlanName,
  orderDateInfo,
  splitBillingOrders,
} from "./billing-history";

const fmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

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

function makeExtra(overrides: Partial<BillingExtraPayment> = {}): BillingExtraPayment {
  return {
    paymentId: "pay_2",
    amountPaise: 49_900,
    currency: "INR",
    state: "duplicate_kept",
    createdAt: "2026-12-10T09:02:00.000Z",
    refundedPaise: 0,
    refunds: [],
    ...overrides,
  };
}

describe("formatBillingAmount", () => {
  it("formats whole rupees with no decimals", () => {
    expect(formatBillingAmount(0)).toBe("₹0");
    expect(formatBillingAmount(49_900)).toBe("₹499");
    expect(formatBillingAmount(100_000)).toBe("₹1,000");
  });

  it("formats paise remainders with two decimals", () => {
    expect(formatBillingAmount(49_950)).toBe("₹499.50");
    expect(formatBillingAmount(49_905)).toBe("₹499.05");
    expect(formatBillingAmount(12_345_675)).toBe("₹1,23,456.75");
  });

  it("uses Indian lakh and crore digit grouping", () => {
    expect(formatBillingAmount(12_345_600)).toBe("₹1,23,456");
    expect(formatBillingAmount(1_000_000_000)).toBe("₹1,00,00,000");
  });

  it("formats non-INR currencies without mislabelling them as rupees", () => {
    expect(formatBillingAmount(49_900, "USD")).toContain("499");
    expect(formatBillingAmount(49_900, "USD")).not.toContain("₹");
    expect(formatBillingAmount(49_950, "usd")).toContain("499.50");
  });

  it("falls back cleanly for an unrecognized currency code", () => {
    expect(formatBillingAmount(12_300, "INVALID")).toBe("INVALID 123");
    expect(formatBillingAmount(12_345, "INVALID")).toBe("INVALID 123.45");
  });
});

describe("formatBillingDate and formatBillingPlanName", () => {
  it("handles valid, missing, and invalid dates", () => {
    expect(formatBillingDate("2026-12-10T09:00:00.000Z", fmt)).toBe("10 Dec 2026");
    expect(formatBillingDate(null, fmt)).toBeNull();
    expect(formatBillingDate(undefined, fmt)).toBeNull();
    expect(formatBillingDate("not-a-date", fmt)).toBeNull();
  });

  it("capitalizes paid plan names", () => {
    expect(formatBillingPlanName("pro")).toBe("Pro");
    expect(formatBillingPlanName("team")).toBe("Team");
  });
});

describe("orderDateInfo", () => {
  it("prefers chargedAt over paidAt and createdAt for paid orders", () => {
    const info = orderDateInfo(
      makeOrder({
        createdAt: "2026-12-01T00:00:00.000Z",
        paidAt: "2026-12-02T00:00:00.000Z",
        chargedAt: "2026-12-05T00:00:00.000Z",
      }),
      fmt,
    );
    expect(info.label).toBe("Charged");
    expect(info.iso).toBe("2026-12-05T00:00:00.000Z");
    expect(info.date).toBe("5 Dec 2026");
  });

  it("falls back to paidAt then createdAt when chargedAt is null", () => {
    const withPaidAt = orderDateInfo(
      makeOrder({
        createdAt: "2026-12-01T00:00:00.000Z",
        paidAt: "2026-12-02T00:00:00.000Z",
        chargedAt: null,
      }),
      fmt,
    );
    expect(withPaidAt.iso).toBe("2026-12-02T00:00:00.000Z");

    const withCreatedAt = orderDateInfo(
      makeOrder({
        createdAt: "2026-12-01T00:00:00.000Z",
        paidAt: null,
        chargedAt: null,
      }),
      fmt,
    );
    expect(withCreatedAt.iso).toBe("2026-12-01T00:00:00.000Z");
  });

  it("uses createdAt and Started label for incomplete checkouts", () => {
    const info = orderDateInfo(
      makeOrder({
        state: "checkout_incomplete",
        status: "created",
        paymentId: null,
        createdAt: "2026-12-03T00:00:00.000Z",
        paidAt: null,
        chargedAt: null,
        monthEnd: null,
      }),
      fmt,
    );
    expect(info.label).toBe("Started");
    expect(info.date).toBe("3 Dec 2026");
  });
});

describe("describeOrderState", () => {
  it("describes paid orders with and without monthEnd", () => {
    expect(describeOrderState(makeOrder(), fmt)).toEqual({
      badge: "Paid",
      text: "Paid, month runs to 10 Jan 2027",
      tone: "success",
      isDeemphasized: false,
    });
    expect(describeOrderState(makeOrder({ monthEnd: null }), fmt)).toEqual({
      badge: "Paid",
      text: "Paid",
      tone: "success",
      isDeemphasized: false,
    });
  });

  it("describes partially refunded orders with formatted refunded and total amounts", () => {
    expect(
      describeOrderState(
        makeOrder({ state: "partially_refunded", amountPaise: 12_345_600, refundedPaise: 20_050 }),
        fmt,
      ),
    ).toEqual({
      badge: "Partly refunded",
      text: "₹200.50 refunded of ₹1,23,456",
      tone: "warning",
      isDeemphasized: false,
    });
  });

  it("describes fully refunded orders both after and before refundedAt is set", () => {
    expect(
      describeOrderState(
        makeOrder({ state: "refunded", refundedPaise: 49_900, refundedAt: "2026-12-12T09:00:00.000Z" }),
        fmt,
      ),
    ).toEqual({
      badge: "Refunded",
      text: "Fully refunded, month taken back on 12 Dec 2026",
      tone: "muted",
      isDeemphasized: false,
    });
    expect(
      describeOrderState(makeOrder({ state: "refunded", refundedPaise: 49_900, refundedAt: null }), fmt),
    ).toEqual({
      badge: "Refunded",
      text: "Fully refunded, month update pending",
      tone: "warning",
      isDeemphasized: false,
    });
  });

  it("describes incomplete checkouts as de-emphasised and not charged", () => {
    const line = describeOrderState(
      makeOrder({ state: "checkout_incomplete", status: "created", paymentId: null, monthEnd: null }),
      fmt,
    );
    expect(line).toEqual({
      badge: "Not charged",
      text: "Checkout not completed, no charge",
      tone: "muted",
      isDeemphasized: true,
    });
    expect(line.text).not.toContain("—");
  });
});

describe("describeExtraPaymentState", () => {
  it("describes all duplicate payment states with their own amount and currency", () => {
    expect(describeExtraPaymentState(makeExtra({ state: "duplicate_kept", amountPaise: 49_900 }))).toEqual({
      badge: "Duplicate charge",
      text: "Charged twice: ₹499, not refunded",
      tone: "danger",
    });
    expect(
      describeExtraPaymentState(
        makeExtra({ state: "duplicate_partially_refunded", amountPaise: 150_000, refundedPaise: 50_050 }),
      ),
    ).toEqual({
      badge: "Duplicate charge",
      text: "Charged twice: ₹1,500, ₹500.50 refunded of ₹1,500",
      tone: "warning",
    });
    expect(
      describeExtraPaymentState(
        makeExtra({ state: "duplicate_refunded", amountPaise: 49_900, refundedPaise: 49_900 }),
      ),
    ).toEqual({
      badge: "Duplicate charge",
      text: "Charged twice: ₹499, refunded",
      tone: "muted",
    });
    const usd = describeExtraPaymentState(
      makeExtra({ state: "duplicate_kept", amountPaise: 1_200, currency: "USD" }),
    );
    expect(usd.text).toContain("12");
    expect(usd.text).not.toContain("₹");
  });

  it("never says that a refund is pending, as the API only knows processed ones", () => {
    for (const [state, refundedPaise] of [
      ["duplicate_kept", 0],
      ["duplicate_partially_refunded", 20_000],
      ["duplicate_refunded", 49_900],
    ] as const) {
      expect(describeExtraPaymentState(makeExtra({ state, refundedPaise })).text).not.toMatch(/pending|on its way/i);
    }
  });
});

describe("describeRefund", () => {
  it("formats same-currency refunds cleanly and flags different-currency refunds", () => {
    const same: BillingRefund = {
      id: "rfnd_1",
      amountPaise: 20_000,
      currency: "INR",
      createdAt: "2026-12-11T09:00:00.000Z",
    };
    expect(describeRefund(same, "INR", fmt)).toEqual({
      id: "rfnd_1",
      amount: "₹200",
      date: "11 Dec 2026",
      iso: "2026-12-11T09:00:00.000Z",
      otherCurrencyNote: null,
    });

    const foreign: BillingRefund = {
      id: "rfnd_2",
      amountPaise: 49_900,
      currency: "USD",
      createdAt: "2026-12-12T09:00:00.000Z",
    };
    const described = describeRefund(foreign, "INR", fmt);
    expect(described.amount).toContain("499");
    expect(described.amount).not.toContain("₹");
    expect(described.otherCurrencyNote).toBe("Not counted in INR total");
  });
});

describe("splitBillingOrders", () => {
  it("handles empty history", () => {
    expect(splitBillingOrders([])).toEqual({ charges: [], incomplete: [] });
  });

  it("separates incomplete checkouts while keeping newest-first ordering", () => {
    const orders = [
      makeOrder({ orderId: "o_inc_2", state: "checkout_incomplete", status: "created" }),
      makeOrder({ orderId: "o_paid_2", state: "paid" }),
      makeOrder({ orderId: "o_inc_1", state: "checkout_incomplete", status: "created" }),
      makeOrder({ orderId: "o_ref_1", state: "refunded" }),
    ];
    const result = splitBillingOrders(orders);
    expect(result.charges.map((o) => o.orderId)).toEqual(["o_paid_2", "o_ref_1"]);
    expect(result.incomplete.map((o) => o.orderId)).toEqual(["o_inc_2", "o_inc_1"]);
  });
});
