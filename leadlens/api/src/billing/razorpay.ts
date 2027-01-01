import { z } from "@leadlens/shared/schemas";
import { HttpError } from "../http";
import type { Env } from "../router";

const API_URL = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;

const orderSchema = z.object({ id: z.string().min(1), amount: z.number(), currency: z.string() });

export interface NewOrder {
  amountPaise: number;
  currency: string;
  /** Shown in the Razorpay dashboard, at most 40 characters. */
  receipt: string;
}

/** Null while payments are not set up. */
export function razorpayKeyId(env: Env): string | null {
  return env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET ? env.RAZORPAY_KEY_ID : null;
}

/** Makes an order for the checkout to collect. Nothing is charged yet. */
export async function createOrder(env: Env, { amountPaise, currency, receipt }: NewOrder): Promise<string> {
  try {
    const response = await fetch(`${API_URL}/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`,
      },
      body: JSON.stringify({ amount: amountPaise, currency, receipt }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Razorpay answered ${response.status}: ${(await response.text()).slice(0, 500)}`);
    }
    const order = orderSchema.parse(await response.json());
    if (order.amount !== amountPaise || order.currency !== currency) {
      throw new Error("Razorpay made an order for another amount.");
    }
    return order.id;
  } catch (error) {
    console.error("A payment order could not be made.", error);
    throw new HttpError(
      503,
      "payments_unavailable",
      "Payments are not available right now. Nothing was charged. Please try again.",
      {},
      { "Retry-After": "10" },
    );
  }
}

/** The signature is the hex HMAC-SHA256 of the exact body with the webhook's own secret. */
export async function isSignedByRazorpay(body: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  const bytes = Uint8Array.from(signature.match(/../g)!, (hex) => parseInt(hex, 16));
  // Compares in constant time.
  return crypto.subtle.verify("HMAC", key, bytes, encoder.encode(body));
}

/** The parts used here of `order.paid` and `payment.captured`. */
export const paymentEventSchema = z.object({
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: z.string().min(1),
        order_id: z.string().nullish(),
        amount: z.number(),
        currency: z.string(),
        status: z.string(),
      }),
    }),
  }),
});

/** The parts used here of `refund.processed`. The amount is in paise, and may be a part of the payment. */
export const refundEventSchema = z.object({
  payload: z.object({
    refund: z.object({
      entity: z.object({
        id: z.string().min(1),
        payment_id: z.string().min(1),
        amount: z.number().int().positive(),
        currency: z.string(),
        status: z.string(),
      }),
    }),
  }),
});

export type Refund = z.output<typeof refundEventSchema>["payload"]["refund"]["entity"];
export type Payment = z.output<typeof paymentEventSchema>["payload"]["payment"]["entity"];
