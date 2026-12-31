interface LocalListOptions<Item> {
  key: string;
  /** Unreadable data is moved here instead of being overwritten by the next save. */
  recoveryKey: string;
  /** Fills in what items saved by an older version lack. */
  upgrade: (item: Item) => Item;
}

/** A list kept as JSON in this browser's storage. */
export class LocalList<Item extends { id: string }> {
  #listeners = new Set<() => void>();
  #cachedRaw: string | null = null;
  #cachedItems: Item[] = [];
  /** Unreadable data that is still in place because there was no room to move it. */
  #stuck: string | null = null;
  /** Told about items the user removed. Not about those that `applySynced` takes out. */
  onRemove: ((ids: string[]) => void) | null = null;

  constructor(
    private readonly storage: Storage,
    private readonly options: LocalListOptions<Item>,
  ) {}

  /** Returns the same array until the stored data changes. */
  list = (): Item[] => {
    const raw = this.storage.getItem(this.options.key);
    if (raw !== this.#cachedRaw) {
      this.#stuck = null;
      this.#cachedItems = this.#parse(raw);
      // Read again, because unreadable data was moved away.
      this.#cachedRaw = this.storage.getItem(this.options.key);
    }
    return this.#cachedItems;
  };

  remove(id: string): void {
    this.write(this.list().filter((item) => item.id !== id));
    this.onRemove?.([id]);
  }

  /** Removes everything, also data that could not be read. */
  clear(): void {
    const ids = this.list().map(({ id }) => id);
    this.storage.removeItem(this.options.key);
    this.storage.removeItem(this.options.recoveryKey);
    this.#stuck = null;
    this.notify();
    if (ids.length > 0) this.onRemove?.(ids);
  }

  /** Data that was found damaged and set aside, or null. */
  unreadable = (): string | null => {
    this.list();
    return this.#stuck ?? this.storage.getItem(this.options.recoveryKey);
  };

  discardUnreadable(): void {
    this.list();
    if (this.#stuck !== null) this.storage.removeItem(this.options.key);
    else this.storage.removeItem(this.options.recoveryKey);
    this.#stuck = null;
    this.notify();
  }

  /** Saves what sync brought in. Return the same array to change nothing. */
  applySynced(change: (items: Item[]) => Item[]): void {
    const items = this.list();
    const next = change(items);
    if (next !== items) this.write(next);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  notify = (): void => {
    for (const listener of this.#listeners) listener();
  };

  /** Throws if the browser refuses, for example when storage is full or blocked. */
  protected write(items: Item[]): void {
    this.list();
    // Writing now would destroy the only copy.
    if (this.#stuck !== null) throw new Error("Unreadable data is in the way.");
    this.storage.setItem(this.options.key, JSON.stringify(items));
    this.notify();
  }

  /**
   * Saves the list with a photo if it fits the budget and the browser takes it, else
   * without. Contact details matter more than the photo. Returns whether it was kept.
   */
  protected writeWithPhoto(
    build: (photo: string | undefined) => Item[],
    photo: string | undefined,
    budget: number,
  ): boolean {
    if (photo) {
      const items = build(photo);
      if (JSON.stringify(items).length <= budget) {
        try {
          this.write(items);
          return true;
        } catch {
          // Tried again below without the photo.
        }
      }
    }
    this.write(build(undefined));
    return false;
  }

  #parse(raw: string | null): Item[] {
    if (!raw) return [];
    try {
      const data: unknown = JSON.parse(raw);
      if (Array.isArray(data)) return (data as Item[]).map(this.options.upgrade);
    } catch {
      // Handled below, together with valid JSON of the wrong shape.
    }
    this.#setAside(raw);
    return [];
  }

  /** Moves unreadable data out of the way of the next save. Never throws and never loses it. */
  #setAside(raw: string): void {
    const { key, recoveryKey } = this.options;
    const earlier = this.storage.getItem(recoveryKey);
    try {
      // First, as there may not be room for two copies.
      this.storage.removeItem(key);
      this.storage.setItem(recoveryKey, earlier ? `${earlier}\n${raw}` : raw);
    } catch {
      this.#stuck = raw;
      try {
        this.storage.setItem(key, raw);
      } catch (error) {
        console.error("Unreadable data could not be put back.", error);
      }
    }
  }
}

/** crypto.randomUUID needs HTTPS, which a phone testing over the LAN does not have. */
export function createId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
