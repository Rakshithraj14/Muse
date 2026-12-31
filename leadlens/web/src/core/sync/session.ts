import type { Session } from "@leadlens/shared";
import { isSession } from "./api-client";
import { StoredValue } from "./stored-value";

/** The signed-in user of this browser. The API's sessions last seven days. */
export class SessionStore {
  readonly #stored: StoredValue<Session>;
  readonly subscribe: StoredValue<Session>["subscribe"];
  readonly notify: StoredValue<Session>["notify"];

  constructor(storage: Storage) {
    this.#stored = new StoredValue<Session>(storage, "leadlens.session.v1", isSession);
    this.subscribe = this.#stored.subscribe;
    this.notify = this.#stored.notify;
  }

  /** Null when signed out or when the session has run out. */
  get = (): Session | null => {
    const session = this.#stored.get();
    return session && Date.parse(session.expiresAt) > Date.now() ? session : null;
  };

  set(session: Session): void {
    this.#stored.set(session);
  }

  /** With a token, only if it is still that session: another tab may have signed in again. */
  clear(token?: string): void {
    if (token && this.#stored.get()?.token !== token) return;
    this.#stored.clear();
  }
}
