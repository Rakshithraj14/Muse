import { StoredValue } from "./sync/stored-value";

export const CONSENT_STORAGE_KEY = "leadlens.consent.v1";

export interface ConsentState {
  /** ISO timestamp when user acknowledged responsibility for scanned personal contact details. */
  scannedInfoAcknowledgedAt: string | null;
  /** ISO timestamp when user explicitly allowed sending card photos to third-party AI review. */
  aiPhotoConsentAt: string | null;
}

const EMPTY_CONSENT: ConsentState = {
  scannedInfoAcknowledgedAt: null,
  aiPhotoConsentAt: null,
};

function isConsentState(value: unknown): value is ConsentState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const isStampOrNull = (v: unknown) => v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v)));
  return (
    "scannedInfoAcknowledgedAt" in candidate &&
    "aiPhotoConsentAt" in candidate &&
    isStampOrNull(candidate.scannedInfoAcknowledgedAt) &&
    isStampOrNull(candidate.aiPhotoConsentAt)
  );
}

/**
 * Tracks explicit privacy acknowledgements and AI photo send consent.
 * Never throws when site storage is blocked (falls back to in-memory for the session).
 */
export class ConsentStore {
  readonly #stored: StoredValue<ConsentState>;
  readonly #listeners = new Set<() => void>();
  #memory: ConsentState | null = null;
  #snapshot: ConsentState = EMPTY_CONSENT;

  constructor(storage: Storage, private readonly now: () => Date = () => new Date()) {
    this.#stored = new StoredValue<ConsentState>(storage, CONSENT_STORAGE_KEY, isConsentState);
    this.#snapshot = this.#read();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  get = (): ConsentState => {
    const next = this.#read();
    if (
      next.scannedInfoAcknowledgedAt !== this.#snapshot.scannedInfoAcknowledgedAt ||
      next.aiPhotoConsentAt !== this.#snapshot.aiPhotoConsentAt
    ) {
      this.#snapshot = next;
    }
    return this.#snapshot;
  };

  acknowledgeScannedInfo(): void {
    this.#update({ ...this.#read(), scannedInfoAcknowledgedAt: this.now().toISOString() });
  }

  grantAiPhotoConsent(): void {
    const stamp = this.now().toISOString();
    const current = this.#read();
    this.#update({
      scannedInfoAcknowledgedAt: current.scannedInfoAcknowledgedAt ?? stamp,
      aiPhotoConsentAt: stamp,
    });
  }

  revokeAiPhotoConsent(): void {
    this.#update({ ...this.#read(), aiPhotoConsentAt: null });
  }

  clear(): void {
    this.#memory = null;
    try {
      this.#stored.clear();
    } catch (error) {
      console.warn("Consent state could not be cleared.", error);
    }
    this.#snapshot = EMPTY_CONSENT;
    this.#notify();
  }

  storageChanged(): void {
    this.#memory = null;
    this.#snapshot = this.#read();
    this.#notify();
  }

  #read(): ConsentState {
    if (this.#memory) return this.#memory;
    try {
      return this.#stored.get() ?? EMPTY_CONSENT;
    } catch {
      return EMPTY_CONSENT;
    }
  }

  #update(next: ConsentState): void {
    this.#snapshot = next;
    try {
      this.#stored.set(next);
      this.#memory = null;
    } catch (error) {
      console.warn("Consent preference could not be stored.", error);
      this.#memory = next;
    }
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
