import { describe, expect, it, vi } from "vitest";
import { CONSENT_STORAGE_KEY, ConsentStore } from "./consent";
import { memoryStorage } from "./memory-storage";

describe("ConsentStore", () => {
  it("starts empty and persists scanned info and AI photo consent", () => {
    const storage = memoryStorage();
    const store = new ConsentStore(storage, () => new Date("2027-01-01T10:00:00.000Z"));
    expect(store.get()).toEqual({ scannedInfoAcknowledgedAt: null, aiPhotoConsentAt: null });

    store.acknowledgeScannedInfo();
    expect(store.get().scannedInfoAcknowledgedAt).toBe("2027-01-01T10:00:00.000Z");
    expect(store.get().aiPhotoConsentAt).toBeNull();

    store.grantAiPhotoConsent();
    expect(store.get().aiPhotoConsentAt).toBe("2027-01-01T10:00:00.000Z");

    const reloaded = new ConsentStore(storage);
    expect(reloaded.get()).toEqual({
      scannedInfoAcknowledgedAt: "2027-01-01T10:00:00.000Z",
      aiPhotoConsentAt: "2027-01-01T10:00:00.000Z",
    });
  });

  it("revokes AI photo consent without clearing scanned-info acknowledgement", () => {
    const storage = memoryStorage();
    const store = new ConsentStore(storage, () => new Date("2027-01-01T10:00:00.000Z"));
    store.grantAiPhotoConsent();
    store.revokeAiPhotoConsent();
    expect(store.get()).toEqual({
      scannedInfoAcknowledgedAt: "2027-01-01T10:00:00.000Z",
      aiPhotoConsentAt: null,
    });
  });

  it("handles corrupted storage and clears cleanly", () => {
    const storage = memoryStorage();
    storage.setItem(CONSENT_STORAGE_KEY, "{broken");
    const store = new ConsentStore(storage);
    expect(store.get()).toEqual({ scannedInfoAcknowledgedAt: null, aiPhotoConsentAt: null });
    store.grantAiPhotoConsent();
    store.clear();
    expect(store.get()).toEqual({ scannedInfoAcknowledgedAt: null, aiPhotoConsentAt: null });
    expect(storage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
  });

  it("falls back to memory when storage refuses writes", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const blocked: Storage = {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
      clear: () => {},
    };
    const store = new ConsentStore(blocked, () => new Date("2027-01-01T10:00:00.000Z"));
    store.grantAiPhotoConsent();
    expect(store.get().aiPhotoConsentAt).toBe("2027-01-01T10:00:00.000Z");
    store.clear();
    expect(store.get().aiPhotoConsentAt).toBeNull();
    vi.restoreAllMocks();
  });
});
