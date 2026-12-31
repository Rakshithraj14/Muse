/** One JSON value in this browser's storage. Unreadable data counts as none. */
export class StoredValue<Value> {
  #listeners = new Set<() => void>();
  #cachedRaw: string | null = null;
  #cached: Value | null = null;

  constructor(
    private readonly storage: Storage,
    private readonly key: string,
    private readonly isValid: (value: unknown) => boolean,
  ) {}

  /** Returns the same object until the stored data changes. Do not change it. */
  get = (): Value | null => {
    const raw = this.storage.getItem(this.key);
    if (raw !== this.#cachedRaw) {
      this.#cached = this.#parse(raw);
      this.#cachedRaw = raw;
    }
    return this.#cached;
  };

  /** Throws if the browser refuses, for example when storage is full or blocked. */
  set(value: Value): void {
    this.storage.setItem(this.key, JSON.stringify(value));
    this.notify();
  }

  /** Changes a copy and stores it. Always starts from what is stored, as other tabs write too. */
  change(edit: (value: Value) => void): void {
    const value = this.#parse(this.storage.getItem(this.key));
    if (!value) return;
    edit(value);
    this.set(value);
  }

  clear(): void {
    this.storage.removeItem(this.key);
    this.notify();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  notify = (): void => {
    for (const listener of this.#listeners) listener();
  };

  #parse(raw: string | null): Value | null {
    if (!raw) return null;
    try {
      const value: unknown = JSON.parse(raw);
      return this.isValid(value) ? (value as Value) : null;
    } catch {
      return null;
    }
  }
}
