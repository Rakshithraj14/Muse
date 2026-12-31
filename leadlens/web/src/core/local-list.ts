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

  constructor(
    private readonly storage: Storage,
    private readonly options: LocalListOptions<Item>,
  ) {}

  /** Returns the same array until the stored data changes. */
  list = (): Item[] => {
    const raw = this.storage.getItem(this.options.key);
    if (raw !== this.#cachedRaw) {
      this.#cachedItems = this.#parse(raw);
      this.#cachedRaw = raw;
    }
    return this.#cachedItems;
  };

  remove(id: string): void {
    this.write(this.list().filter((item) => item.id !== id));
  }

  clear(): void {
    this.storage.removeItem(this.options.key);
    this.notify();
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
    this.storage.setItem(this.options.recoveryKey, raw);
    return [];
  }
}

/** crypto.randomUUID needs HTTPS, which a phone testing over the LAN does not have. */
export function createId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
