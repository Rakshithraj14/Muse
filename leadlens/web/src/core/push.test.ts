import { describe, expect, it, vi } from "vitest";
import { memoryStorage } from "./memory-storage";
import {
  clearLocalPushMeta,
  loadLocalPushMeta,
  saveLocalPushMeta,
  serializePushSubscription,
  subscribeToPush,
  urlBase64ToUint8Array,
} from "./push";

const VALID_SUB = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  keys: {
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  },
};

describe("push groundwork helpers", () => {
  it("validates push subscription payloads and rejects insecure or malformed entries", () => {
    expect(serializePushSubscription(VALID_SUB, "Chrome/120")).toMatchObject({
      endpoint: VALID_SUB.endpoint,
      keys: VALID_SUB.keys,
      userAgent: "Chrome/120",
    });
    expect(serializePushSubscription({ ...VALID_SUB, endpoint: "http://example.com/push" })).toBeNull();
    expect(serializePushSubscription({ ...VALID_SUB, keys: { p256dh: "bad!", auth: "short" } })).toBeNull();
  });

  it("decodes base64url VAPID public keys safely", () => {
    const bytes = urlBase64ToUint8Array("AQIDBA");
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4]);
  });

  it("persists local push metadata safely and survives blocked storage", () => {
    const storage = memoryStorage();
    saveLocalPushMeta(storage, {
      enabled: true,
      endpointHost: "fcm.googleapis.com",
      updatedAt: "2027-01-01T00:00:00.000Z",
    });
    expect(loadLocalPushMeta(storage)?.endpointHost).toBe("fcm.googleapis.com");
    clearLocalPushMeta(storage);
    expect(loadLocalPushMeta(storage)).toBeNull();

    storage.setItem = () => {
      throw new Error("SecurityError");
    };
    expect(() =>
      saveLocalPushMeta(storage, { enabled: true, endpointHost: "x", updatedAt: "2027-01-01T00:00:00.000Z" }),
    ).not.toThrow();
  });

  it("returns unsupported gracefully in non-browser/test environments", async () => {
    const saveRemote = vi.fn();
    const res = await subscribeToPush({
      vapidPublicKey: null,
      saveRemote,
      storage: memoryStorage(),
    });
    expect(res.status).toBe("unsupported");
    expect(saveRemote).not.toHaveBeenCalled();
  });
});
