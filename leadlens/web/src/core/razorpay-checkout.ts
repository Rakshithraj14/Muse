import type { Checkout, User } from "@leadlens/shared";

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  prefill?: { name?: string; email?: string };
  theme?: { color?: string };
  handler: (response: { razorpay_payment_id: string; razorpay_order_id: string }) => void;
  modal?: { ondismiss?: () => void };
}

interface RazorpayInstance {
  open(): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

export function paymentsEnabled(env: { VITE_PAYMENTS_ENABLED?: string } = import.meta.env): boolean {
  return env.VITE_PAYMENTS_ENABLED === "true";
}

let scriptPromise: Promise<void> | null = null;

/** Lazily loads Razorpay checkout.js only when the user actually starts checkout. */
export function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required."));
  if (window.Razorpay) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    const timer = setTimeout(() => {
      script.remove();
      scriptPromise = null;
      reject(new Error("Payment window took too long to load. Check your connection."));
    }, 15_000);
    script.onload = () => {
      clearTimeout(timer);
      if (window.Razorpay) resolve();
      else {
        script.remove();
        scriptPromise = null;
        reject(new Error("Payment window did not initialize."));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      scriptPromise = null;
      reject(new Error("Could not load Razorpay checkout. Check your connection or ad blocker."));
    };
    document.head.append(script);
  });

  return scriptPromise;
}

export async function openRazorpayCheckout(
  checkout: Checkout,
  planName: string,
  user: Pick<User, "name" | "email">,
  callbacks: {
    onSuccess: (paymentId: string) => void;
    onDismiss: () => void;
  },
): Promise<void> {
  await loadRazorpayScript();
  const instance = new window.Razorpay!({
    key: checkout.keyId,
    amount: checkout.amountPaise,
    currency: checkout.currency,
    order_id: checkout.orderId,
    name: "LeadLens",
    description: `${planName} plan (1 month)`,
    prefill: { name: user.name, email: user.email },
    theme: { color: "#c8f135" },
    handler: (response) => callbacks.onSuccess(response.razorpay_payment_id),
    modal: { ondismiss: callbacks.onDismiss },
  });
  instance.open();
}

export function formatPaise(paise: number | null): string {
  if (paise === null) return "Pricing TBD";
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}
