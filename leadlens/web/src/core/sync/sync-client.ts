import type { Session, User } from "@leadlens/shared";
import { clearAccountCache } from "../account-cache";
import type { EventStore } from "../events";
import type { LeadStore } from "../lead-store";
import { ApiClient, ApiError } from "./api-client";
import { SessionStore } from "./session";
import { SyncEngine, type Rejected } from "./sync-engine";
import { SyncRunner, type SyncPhase } from "./sync-runner";
import { newSyncData, openSyncState, type Conflict, type SyncState } from "./sync-state";

export interface SyncStatus {
  /** Null when signed out. */
  user: User | null;
  /** Whose session ended by itself, or who is signed in. Null after signing out. */
  accountId: string | null;
  /** Whose records are on this device, also while signed out. */
  ownerEmail: string | null;
  /** The session ended by itself, so new leads are no longer saved in the account. */
  hasLapsed: boolean;
  phase: SyncPhase;
  /** Records with changes that are not in the account yet. */
  waiting: number;
  rejected: Rejected[];
  conflicts: Conflict[];
  lastSyncedAt: number | null;
}

export type SignInResult =
  | { kind: "signed-in" }
  /** The records here belong to another account. Nothing happens until `accept` is called. */
  | { kind: "other-account"; ownerEmail: string; email: string; accept: () => SignInResult }
  | { kind: "failed"; message: string };

interface ClientOptions {
  storage: Storage;
  leads: LeadStore;
  events: EventStore;
  api: ApiClient;
  exclusive?: (work: () => Promise<void>) => Promise<void>;
}

/** Everything the app needs of accounts and sync. Exists only when the feature is on. */
export class SyncClient {
  readonly #api: ApiClient;
  readonly #session: SessionStore;
  readonly #state: SyncState;
  readonly #engine: SyncEngine;
  readonly #runner: SyncRunner;
  readonly #listeners = new Set<() => void>();
  #phase: SyncPhase = "idle";
  #lastSyncedAt: number | null = null;
  #status: SyncStatus | null = null;

  constructor({ storage, leads, events, api, exclusive = (work) => work() }: ClientOptions) {
    this.#api = api;
    this.#session = new SessionStore(storage);
    this.#state = openSyncState(storage);
    const engine = new SyncEngine({ api, session: this.#session, state: this.#state, leads, events });
    this.#engine = engine;
    this.#runner = new SyncRunner({
      run: async () => {
        await engine.run();
        this.#lastSyncedAt = Date.now();
      },
      exclusive,
      onPhase: (phase) => {
        this.#phase = phase;
        this.#changed();
      },
    });

    for (const store of [leads, events]) {
      store.subscribe(() => {
        this.#changed();
        if (!engine.applying && this.#session.get()) this.#runner.soon();
      });
    }
    this.#session.subscribe(() => {
      if (!this.#session.get()) clearAccountCache();
      this.#changed();
      if (this.#session.get()) this.#runner.soon();
    });
    this.#state.subscribe(() => this.#changed());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Returns the same object until something changes. */
  getStatus = (): SyncStatus => {
    const user = this.#session.get()?.user ?? null;
    // A session also ends by itself, without anything being written.
    if (!this.#status || this.#status.user !== user) {
      const data = this.#state.get();
      this.#status = {
        user,
        accountId: user?.id ?? (data && !data.signedOut ? data.userId : null),
        ownerEmail: data?.email ?? null,
        hasLapsed: !user && data !== null && !data.signedOut,
        phase: user ? this.#phase : "idle",
        ...this.#engine.pending(),
        conflicts: data?.conflicts ?? [],
        lastSyncedAt: this.#lastSyncedAt,
      };
    }
    return this.#status;
  };

  /** Never throws. `credential` is the ID token from Google. */
  async signIn(credential: string): Promise<SignInResult> {
    let session: Session;
    try {
      session = await this.#api.signIn(credential);
    } catch (error) {
      console.warn("Signing in failed.", error);
      return {
        kind: "failed",
        message:
          error instanceof ApiError && error.status < 500
            ? error.message
            : "LeadLens could not be reached. Check your connection and try again.",
      };
    }
    const owner = this.#state.get();
    const { user } = session;
    if (owner && owner.userId !== user.id) {
      return {
        kind: "other-account",
        ownerEmail: owner.email,
        email: user.email,
        accept: () => this.#open(session, true),
      };
    }
    return this.#open(session, !owner);
  }

  /** The records stay on the device, as before signing in. */
  signOut(): void {
    this.#runner.stop();
    clearAccountCache();
    // First, so that the end of the session is not taken for one that ran out.
    try {
      this.#state.change((data) => {
        data.signedOut = true;
      });
    } catch (error) {
      console.warn("Signing out could not be noted, so the app will ask to sign in again.", error);
    }
    this.#session.clear();
  }

  /** After the server confirms account deletion: drops both session and sync state cleanly. */
  forgetAccount(): void {
    this.#runner.stop();
    clearAccountCache();
    try {
      this.#state.clear();
    } catch (error) {
      console.warn("Sync state could not be cleared.", error);
    }
    this.#session.clear();
    this.#lastSyncedAt = null;
    this.#changed();
  }

  /** Call when the app is opened, comes back into view or online, and when the user asks. */
  syncNow = (): void => {
    if (this.#session.get()) this.#runner.now();
    // Sessions end without an event, so this is where an open app notices.
    else if (this.#status?.user) this.#changed();
  };

  /** Another tab changed the storage. */
  storageChanged(): void {
    this.#session.notify();
    this.#state.notify();
  }

  resolve(conflict: Conflict, again: boolean): void {
    this.#engine.resolve(conflict, again);
  }

  /** The active session token, or null when signed out or expired. */
  getToken(): string | null {
    return this.#session.get()?.token ?? null;
  }

  /** The underlying API client for account features (AI, billing, card, analytics). */
  getApi(): ApiClient {
    return this.#api;
  }

  #open(session: Session, startOver: boolean): SignInResult {
    try {
      if (startOver) {
        clearAccountCache();
        // Open questions stay: they can hold the only copy of an edit.
        const conflicts = this.#state.get()?.conflicts ?? [];
        this.#state.set({ ...newSyncData(session.user), conflicts });
      } else {
        this.#state.change((data) => {
          delete data.signedOut;
        });
      }
      this.#session.set(session);
    } catch (error) {
      console.warn("The session could not be stored.", error);
      return { kind: "failed", message: "This browser's storage is full or blocked." };
    }
    this.#runner.now();
    return { kind: "signed-in" };
  }

  #changed(): void {
    this.#status = null;
    for (const listener of this.#listeners) listener();
  }
}
