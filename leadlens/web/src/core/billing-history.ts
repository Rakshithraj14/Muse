import type {
  BillingExtraPayment,
  BillingOrder,
  BillingRefund,
} from "@leadlens/shared";
import { formatPaise } from "./razorpay-checkout";

export type BillingTone = "success" | "warning" | "danger" | "muted";
export type BillingHistoryLoadPhase = "idle" | "loading" | "ready" | "error";

export interface BillingStateLine {
  badge: string;
  text: string;
  tone: BillingTone;
  isDeemphasized: boolean;
}

export interface ExtraPaymentLine {
  badge: string;
  text: string;
  tone: BillingTone;
}

export interface BillingRefundLine {
  id: string;
  amount: string;
  date: string | null;
  iso: string;
  otherCurrencyNote: string | null;
}

const defaultDateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/**
 * Formats an amount from minor units (paise for INR).
 * Reuses `formatPaise` for INR so amounts match the rest of PlansPanel.
 */
export function formatBillingAmount(amountPaise: number, currency = "INR"): string {
  const normalized = currency.toUpperCase();
  if (normalized === "INR") return formatPaise(amountPaise);
  const major = amountPaise / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: normalized,
      maximumFractionDigits: major % 1 === 0 ? 0 : 2,
    }).format(major);
  } catch {
    return `${normalized} ${major % 1 === 0 ? major.toFixed(0) : major.toFixed(2)}`;
  }
}

export function formatBillingDate(
  iso: string | null | undefined,
  formatter: Intl.DateTimeFormat = defaultDateFormat,
): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatter.format(parsed);
}

export function formatBillingPlanName(plan: BillingOrder["plan"]): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

export function orderDateInfo(
  order: Pick<BillingOrder, "state" | "chargedAt" | "paidAt" | "createdAt">,
  formatter: Intl.DateTimeFormat = defaultDateFormat,
): { label: string; date: string | null; iso: string } {
  if (order.state === "checkout_incomplete") {
    return {
      label: "Started",
      date: formatBillingDate(order.createdAt, formatter),
      iso: order.createdAt,
    };
  }
  const iso = order.chargedAt ?? order.paidAt ?? order.createdAt;
  return {
    label: "Charged",
    date: formatBillingDate(iso, formatter),
    iso,
  };
}

export function describeOrderState(
  order: Pick<
    BillingOrder,
    "state" | "amountPaise" | "refundedPaise" | "currency" | "monthEnd" | "refundedAt"
  >,
  formatter: Intl.DateTimeFormat = defaultDateFormat,
): BillingStateLine {
  switch (order.state) {
    case "paid": {
      const monthEnd = formatBillingDate(order.monthEnd, formatter);
      return {
        badge: "Paid",
        text: monthEnd ? `Paid, month runs to ${monthEnd}` : "Paid",
        tone: "success",
        isDeemphasized: false,
      };
    }
    case "partially_refunded": {
      const refunded = formatBillingAmount(order.refundedPaise, order.currency);
      const total = formatBillingAmount(order.amountPaise, order.currency);
      return {
        badge: "Partly refunded",
        text: `${refunded} refunded of ${total}`,
        tone: "warning",
        isDeemphasized: false,
      };
    }
    case "refunded": {
      const refundedAt = formatBillingDate(order.refundedAt, formatter);
      return {
        badge: "Refunded",
        text: refundedAt
          ? `Fully refunded, month taken back on ${refundedAt}`
          : "Fully refunded, month update pending",
        tone: refundedAt ? "muted" : "warning",
        isDeemphasized: false,
      };
    }
    case "checkout_incomplete":
      return {
        badge: "Not charged",
        text: "Checkout not completed, no charge",
        tone: "muted",
        isDeemphasized: true,
      };
  }
}

export function describeExtraPaymentState(
  extra: Pick<BillingExtraPayment, "state" | "amountPaise" | "refundedPaise" | "currency">,
): ExtraPaymentLine {
  const amount = formatBillingAmount(extra.amountPaise, extra.currency);
  switch (extra.state) {
    case "duplicate_kept":
      // Refunds are started by hand, and the API only learns of one once it is processed. So this
      // must not promise that one is on its way.
      return {
        badge: "Duplicate charge",
        text: `Charged twice: ${amount}, not refunded`,
        tone: "danger",
      };
    case "duplicate_partially_refunded": {
      const refunded = formatBillingAmount(extra.refundedPaise, extra.currency);
      return {
        badge: "Duplicate charge",
        text: `Charged twice: ${amount}, ${refunded} refunded of ${amount}`,
        tone: "warning",
      };
    }
    case "duplicate_refunded":
      return {
        badge: "Duplicate charge",
        text: `Charged twice: ${amount}, refunded`,
        tone: "muted",
      };
  }
}

export function describeRefund(
  refund: BillingRefund,
  paymentCurrency: string,
  formatter: Intl.DateTimeFormat = defaultDateFormat,
): BillingRefundLine {
  const differentCurrency = refund.currency.toUpperCase() !== paymentCurrency.toUpperCase();
  return {
    id: refund.id,
    amount: formatBillingAmount(refund.amountPaise, refund.currency),
    date: formatBillingDate(refund.createdAt, formatter),
    iso: refund.createdAt,
    otherCurrencyNote: differentCurrency
      ? `Not counted in ${paymentCurrency.toUpperCase()} total`
      : null,
  };
}

/**
 * Separates real charge orders from incomplete checkouts while keeping newest-first order.
 * Abandoned checkouts must not look like charges or crowd out paid orders.
 */
export function splitBillingOrders(orders: BillingOrder[]): {
  charges: BillingOrder[];
  incomplete: BillingOrder[];
} {
  const charges: BillingOrder[] = [];
  const incomplete: BillingOrder[] = [];
  for (const order of orders) {
    if (order.state === "checkout_incomplete") incomplete.push(order);
    else charges.push(order);
  }
  return { charges, incomplete };
}
