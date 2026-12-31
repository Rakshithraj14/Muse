import type { ContactFields, Lead } from "@leadlens/shared";

const STORAGE_KEY = "leadlens.leads.v1";
/** Unreadable data is moved here instead of being overwritten by the next save. */
const RECOVERY_KEY = "leadlens.leads.unreadable";

export type NewLead = ContactFields & { notes: string };

/** Free-tier lead storage: everything stays in this browser. Newest lead first. */
export class LeadStore {
  #listeners = new Set<() => void>();
  #cachedRaw: string | null = null;
  #cachedLeads: Lead[] = [];

  constructor(private readonly storage: Storage) {}

  /** Returns the same array until the stored data changes. */
  list = (): Lead[] => {
    const raw = this.storage.getItem(STORAGE_KEY);
    if (raw !== this.#cachedRaw) {
      this.#cachedLeads = this.#parse(raw);
      this.#cachedRaw = raw;
    }
    return this.#cachedLeads;
  };

  /** Throws if the browser refuses the write, for example when storage is full. */
  add(input: NewLead): Lead {
    const now = new Date().toISOString();
    const lead: Lead = {
      ...input,
      id: createId(),
      createdAt: now,
      updatedAt: now,
      workspaceId: null,
      scannedBy: null,
    };
    this.#write([lead, ...this.list()]);
    return lead;
  }

  remove(id: string): void {
    this.#write(this.list().filter((lead) => lead.id !== id));
  }

  clear(): void {
    this.storage.removeItem(STORAGE_KEY);
    this.notify();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  notify = (): void => {
    for (const listener of this.#listeners) listener();
  };

  #write(leads: Lead[]): void {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(leads));
    this.notify();
  }

  #parse(raw: string | null): Lead[] {
    if (!raw) return [];
    try {
      const data: unknown = JSON.parse(raw);
      if (Array.isArray(data)) return data as Lead[];
    } catch {
      // Handled below, together with valid JSON of the wrong shape.
    }
    this.storage.setItem(RECOVERY_KEY, raw);
    return [];
  }
}

/** crypto.randomUUID needs HTTPS, which a phone testing over the LAN does not have. */
function createId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
