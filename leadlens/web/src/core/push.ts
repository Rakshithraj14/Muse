import type { PushSubscriptionInput } from "@leadlens/shared";
import { pushSubscriptionSchema } from "@leadlens/shared/schemas";

export const PUSH_META_KEY = "leadlens.push.v1";

export interface LocalPushMeta {
  enabled: boolean;
  endpointHost: string;
  updatedAt: string;
}

export type SubscribeResult =
  | { status: "subscribed"; subscription: PushSubscriptionInput; meta: LocalPushMeta }
  | { status: "unsupported"; message: string }
  | { status: "not-configured"; message: string }
  | { status: "denied"; message: string }
  | { status: "dismissed"; message: string }
  | { status: "error"; message: string };

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export function loadLocalPushMeta(storage: Storage): LocalPushMeta | null {
  try {
    const raw = storage.getItem(PUSH_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalPushMeta>;
    if (
      typeof parsed.enabled !== "boolean" ||
      typeof parsed.endpointHost !== "string" ||
      typeof parsed.updatedAt !== "string"
    ) {
      return null;
    }
    return { enabled: parsed.enabled, endpointHost: parsed.endpointHost, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

export function saveLocalPushMeta(storage: Storage, meta: LocalPushMeta): void {
  try {
    storage.setItem(PUSH_META_KEY, JSON.stringify(meta));
  } catch {
    // Storage may be blocked or full; do not crash notification toggle.
  }
}

export function clearLocalPushMeta(storage: Storage): void {
  try {
    storage.removeItem(PUSH_META_KEY);
  } catch {
    // Ignore blocked storage.
  }
}

/** Converts a base64url VAPID public key into the Uint8Array expected by PushManager.subscribe. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

/** Extracts and validates the JSON shape required by `POST /push/subscriptions`. */
export function serializePushSubscription(
  raw: { endpoint?: string; keys?: { p256dh?: string; auth?: string } },
  userAgent?: string,
): PushSubscriptionInput | null {
  const parsed = pushSubscriptionSchema.safeParse({
    endpoint: raw.endpoint ?? "",
    keys: {
      p256dh: raw.keys?.p256dh ?? "",
      auth: raw.keys?.auth ?? "",
    },
    ...(userAgent ? { userAgent: userAgent.slice(0, 300) } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export async function subscribeToPush(options: {
  vapidPublicKey: string | null;
  saveRemote: (sub: PushSubscriptionInput) => Promise<void>;
  storage: Storage;
}): Promise<SubscribeResult> {
  if (!isPushSupported()) {
    return {
      status: "unsupported",
      message: "This browser does not support Web Push notifications.",
    };
  }
  if (!options.vapidPublicKey?.trim()) {
    return {
      status: "not-configured",
      message: "Push notifications are not enabled on this server yet (VAPID keys are not set).",
    };
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch {
    return { status: "error", message: "Could not request notification permission." };
  }
  if (permission === "denied") {
    return {
      status: "denied",
      message: "Notifications are blocked in your browser settings.",
    };
  }
  if (permission !== "granted") {
    return {
      status: "dismissed",
      message: "Notification permission was not granted.",
    };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    const browserSub =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(options.vapidPublicKey) as BufferSource,
      }));
    const json = browserSub.toJSON();
    const payload = serializePushSubscription(json, navigator.userAgent);
    if (!payload) {
      return { status: "error", message: "Browser returned an invalid push subscription." };
    }
    await options.saveRemote(payload);
    const meta: LocalPushMeta = {
      enabled: true,
      endpointHost: new URL(payload.endpoint).host,
      updatedAt: new Date().toISOString(),
    };
    saveLocalPushMeta(options.storage, meta);
    return { status: "subscribed", subscription: payload, meta };
  } catch {
    return {
      status: "error",
      message: "Could not save your push subscription. Please try again later.",
    };
  }
}

export async function unsubscribeFromPush(options: {
  removeRemote: (endpoint: string) => Promise<void>;
  storage: Storage;
}): Promise<{ ok: boolean; message?: string }> {
  try {
    if (isPushSupported()) {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        const endpoint = existing.endpoint;
        await existing.unsubscribe();
        await options.removeRemote(endpoint);
      }
    }
    clearLocalPushMeta(options.storage);
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not turn off push notifications right now." };
  }
}
