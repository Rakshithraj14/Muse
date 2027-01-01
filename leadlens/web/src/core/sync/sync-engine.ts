import type { Lead, LeadEvent, LeadVoiceNote } from "@leadlens/shared";
import { mergeVoiceNotes } from "@leadlens/shared/schemas";
import type { EventStore } from "../events";
import type { LeadStore } from "../lead-store";
import { createId, type LocalList } from "../local-list";
import { ApiClient, ApiError, NetworkError, type SyncedRecord } from "./api-client";
import type { SessionStore } from "./session";
import { newSyncData, type BaseRecord, type Conflict, type Fields, type SyncData, type SyncState, type TableName } from "./sync-state";

type Item = { id: string; createdAt: string; updatedAt: string };
type Table = { name: TableName; store: LocalList<Item>; keys: readonly string[] };

const LEAD_KEYS = [
  "name",
  "phone",
  "email",
  "company",
  "website",
  "notes",
  "status",
  "eventId",
  "followUpDate",
  "scoreRating",
  "scorePoints",
  "scoreWhy",
  "scorePitch",
  "scoreBreakdown",
  "scoreProfileHash",
  "voiceNotes",
  "isFavorite",
  "archivedAt",
] as const satisfies ReadonlyArray<keyof Lead>;
const BOOLEAN_KEYS = new Set(["isFavorite"]);
const NULLABLE_KEYS = new Set([
  "eventId",
  "followUpDate",
  "scoreRating",
  "scorePoints",
  "scoreWhy",
  "scorePitch",
  "scoreBreakdown",
  "scoreProfileHash",
  "voiceNotes",
  "archivedAt",
  "aiSummary",
]);
const OPTIONAL_KEYS = new Set([
  "followUpDate",
  "scoreRating",
  "scorePoints",
  "scoreWhy",
  "scorePitch",
  "scoreBreakdown",
  "scoreProfileHash",
  "voiceNotes",
  "isFavorite",
  "archivedAt",
  "aiSummary",
]);
/** Made by the AI. Losing one is no question for the user: the leads page fetches it again. */
const isScoreKey = (key: string) => key.startsWith("score");
const EVENT_KEYS = ["name", "date", "location", "aiSummary"] as const satisfies ReadonlyArray<keyof LeadEvent>;

const PAGE_SIZE = 200;
/** A record can need a second request, for example after a conflict. More is left for later. */
const MAX_ROUNDS = 3;
/** One record the server fails on must not hold up the rest, but a server that is down should. */
const MAX_SERVER_FAILURES = 3;

/** The user signed out, or someone else signed in, while a request was on its way. */
export class SyncStopped extends Error {}

export interface Rejected {
  table: TableName;
  id: string;
  message: string;
}

interface Options {
  api: ApiClient;
  session: SessionStore;
  state: SyncState;
  leads: LeadStore;
  events: EventStore;
}

/**
 * Keeps the leads and events of this browser and those of the account the same.
 *
 * There is no list of requests to replay. What has to be sent is the difference between the
 * local records and the copies the API last confirmed, so it survives a reload at any moment
 * and is always current. Every request of the API can be repeated.
 *
 * Local records are written before the state that describes them. If the app is closed in
 * between, the difference is sent once more, and the API answers that it has it already.
 */
export class SyncEngine {
  readonly #options: Options;
  readonly #tables: Record<TableName, Table>;
  /** Records the API refuses as they are, for example for a name that is too long. */
  readonly #rejected = new Map<string, Rejected & { fields: string | null }>();
  #token = "";
  #serverFailures: ApiError[] = [];
  #again = false;
  /** True while writing what came from the API, to tell it from edits of the user. */
  applying = false;

  constructor(options: Options) {
    this.#options = options;
    const { leads, events } = options;
    this.#tables = {
      leads: { name: "leads", store: leads as unknown as LocalList<Item>, keys: LEAD_KEYS },
      events: { name: "events", store: events as unknown as LocalList<Item>, keys: EVENT_KEYS },
    };
    for (const { name, store } of Object.values(this.#tables)) {
      store.onRemove = (ids) => this.#noteRemoval(name, ids);
    }
  }

  /**
   * Sends what changed here and fetches what changed elsewhere. Throws if that was not
   * possible, with everything unsent kept for the next time.
   */
  async run(): Promise<void> {
    const { session, state } = this.#options;
    const current = session.get();
    if (!current) return;
    const data = state.get();
    if (!data) state.set(newSyncData(current.user));
    // Joining the records of two accounts is up to the user; see SyncClient.signIn.
    else if (data.userId !== current.user.id) return session.clear(current.token);
    this.#token = current.token;
    this.#serverFailures = [];

    for (let round = 0; round < MAX_ROUNDS; round++) {
      this.#again = false;
      await this.#pass();
      if (!this.#again) break;
    }
    if (this.#serverFailures[0]) throw this.#serverFailures[0];
  }

  async #pass(): Promise<void> {
    const { events, leads } = this.#tables;
    const removedBefore = structuredClone(this.#data.removed);
    this.#restoreLost(events);
    this.#restoreLost(leads);

    // Events come first, because the API refuses a lead in an event it does not know.
    await this.#catchUp(events);
    await this.#pushSaves(events);
    await this.#pull(events);
    this.#leaveMissingEvents();
    await this.#catchUp(leads);
    await this.#pushSaves(leads);
    await this.#pushRemovals(leads);
    // After the leads were taken out of them.
    await this.#pushRemovals(events);
    await this.#pull(leads);

    // Deleted before they were ever sent. The pull has shown that the API does not have them,
    // not even from a request whose answer was lost.
    if (removedBefore.events.length + removedBefore.leads.length === 0) return;
    this.#change((data) => {
      for (const name of ["events", "leads"] as const) {
        const isDone = (id: string) => !data.base[name][id] && removedBefore[name].includes(id);
        data.removed[name] = data.removed[name].filter((id) => !isDone(id));
      }
    });
  }

  /** How many records wait to be sent, and which the API refused. */
  pending(): { waiting: number; rejected: Rejected[] } {
    const data = this.#options.state.get();
    if (!data) return { waiting: 0, rejected: [] };
    let waiting = 0;
    const rejected: Rejected[] = [];
    for (const table of Object.values(this.#tables)) {
      for (const item of table.store.list()) {
        const refusal = this.#refusalOf(table, item);
        if (refusal) rejected.push({ table: table.name, id: item.id, message: refusal.message });
        else if (this.#isUnsent(table, item, data.base[table.name][item.id])) waiting++;
      }
      waiting += data.removed[table.name].filter((id) => data.base[table.name][id]).length;
    }
    return { waiting, rejected };
  }

  /** `again` repeats what the user did here; otherwise the account's copy stays. */
  resolve(conflict: Conflict, again: boolean): void {
    const { leads, events, state } = this.#options;
    const { table, id } = conflict;
    if (again && conflict.kind === "changed") {
      if (table === "leads") leads.update(id, conflict.mine);
      else {
        const event = events.list().find((item) => item.id === id);
        if (event) events.update(id, { ...event, ...conflict.mine });
      }
    } else if (again && conflict.kind === "deleted") {
      // The API never brings a deleted id back, so this becomes a new record.
      const newId = conflict.restoredId ?? createId();
      state.change((data) => {
        const stored = data.conflicts.find((other) => other.table === table && other.id === id);
        if (stored?.kind === "deleted") stored.restoredId = newId;
      });
      const item = { ...(conflict.item as Item), id: newId, updatedAt: new Date().toISOString() };
      this.#tables[table].store.applySynced((items) =>
        items.some((other) => other.id === newId) ? items : insert(items, [item]),
      );
      for (const lead of leads.list()) {
        if (conflict.leadIds?.includes(lead.id) && !lead.eventId) leads.update(lead.id, { eventId: item.id });
      }
    } else if (again) {
      if (table === "events") leads.leaveEvent(id);
      this.#tables[table].store.remove(id);
    }
    state.change((data) => {
      data.conflicts = data.conflicts.filter((other) => other.table !== table || other.id !== id);
    });
  }

  async #pushSaves(table: Table): Promise<void> {
    for (const { id } of table.store.list()) {
      // Read again each time: the user goes on working while requests are on their way.
      const item = find(table, id);
      const base = this.#data.base[table.name][id];
      if (!item || !this.#isUnsent(table, item, base) || this.#refusalOf(table, item)) continue;
      await this.#save(table, item, base);
    }
  }

  async #save(table: Table, item: Item, base: BaseRecord | undefined): Promise<void> {
    const { name, keys } = table;
    const { id, createdAt, updatedAt } = item;
    const sent = fieldsOf(item, keys);
    try {
      const saved = base
        ? await this.#call((api, token) =>
            // Without fields, this only asks for the newest copy.
            api.update(token, name, id, { ...changesOf(sent, base.fields), version: base.version, updatedAt }),
          )
        : await this.#call((api, token) => api.create(token, name, { ...sent, id, createdAt, updatedAt }));
      this.#rejected.delete(`${name}/${id}`);
      this.#accept(table, saved, sent);
    } catch (error) {
      if (!base && (error instanceof NetworkError || (error instanceof ApiError && error.status >= 500))) {
        // It may have been saved all the same. This tells later which edits came after it.
        this.#change((data) => (data.unanswered[name][id] ??= sent));
      }
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 409 && error.current) this.#lost(table, error.current, base);
      else if (error.status === 410) this.#deletedElsewhere(table, id, base);
      else if (error.status === 404 && base) {
        // The account no longer knows it, so it is sent as a new one.
        this.#change((data) => delete data.base[name][id]);
        this.#again = true;
      } else if ([400, 413, 422].includes(error.status)) {
        // An unknown event is not the lead's fault. The next run may know the event.
        const fields = error.code === "event_not_found" ? null : JSON.stringify(sent);
        this.#rejected.set(`${name}/${id}`, { table: name, id, message: error.message, fields });
      } else this.#skip(error);
    }
  }

  /** Takes over the API's copy, except for fields the user has changed since it was sent. */
  #accept(table: Table, saved: SyncedRecord, sent: Fields): void {
    const copy = baseOf(table, saved);
    const { fields } = copy;
    this.#apply(table, (items) => {
      const local = items.find(({ id }) => id === saved.id);
      if (!local) return items;
      const now = fieldsOf(local, table.keys);
      const untouched = table.keys.filter((key) => sameValue(now[key], sent[key]));
      const news = untouched.filter((key) => !sameValue(now[key], fields[key]));
      const notes = mergeNotes(sent, now, fields);
      const hasNewNotes =
        table.name === "leads" && !untouched.includes("voiceNotes") && !sameValue(notes, now.voiceNotes);
      if (news.length === 0 && !hasNewNotes) return items;
      const next = { ...local, ...pick(fields, news), ...(hasNewNotes && { voiceNotes: notes }) };
      if (untouched.length === table.keys.length) next.updatedAt = saved.updatedAt;
      return items.map((item) => (item === local ? next : item));
    });
    this.#setBase(table, saved.id, copy);
  }

  /** 409: the account's copy is newer. It is used here, and what the user had is kept aside. */
  #lost(table: Table, current: SyncedRecord, base: BaseRecord | undefined): void {
    const { name, keys } = table;
    const { id } = current;
    const local = find(table, id);
    // Deleted here meanwhile. With the old version, the API still protects the newer copy.
    if (!local && base) return;
    const copy = baseOf(table, current);
    if (local) {
      const theirs = copy.fields;
      const now = fieldsOf(local, keys);
      const sent = this.#data.unanswered[name][id];
      const known = base?.fields ?? sent;
      const edits = known ? changesOf(now, known) : now;
      // The API knew this record all along, only its answer was lost. So this is an ordinary
      // edit, and the later one counts, as the API would decide it.
      const isLater = !base && sent !== undefined && local.updatedAt > current.updatedAt;
      const changed = changesOf({ ...theirs, ...edits }, theirs);
      // Voice notes of both copies fit together, so they are no question for the user.
      const mine = pick(changed, Object.keys(changed).filter((key) => !isScoreKey(key) && key !== "voiceNotes"));
      const notes = "voiceNotes" in edits && { voiceNotes: mergeNotes(known, now, theirs) };
      if (notes && !sameValue(notes.voiceNotes, theirs.voiceNotes)) this.#again = true;
      if (isLater) this.#again = true;
      // Kept aside first, so that it cannot get lost if one of the next steps fails.
      else if (Object.keys(mine).length > 0) this.#addConflict({ table: name, id, kind: "changed", mine });
      const next = isLater
        ? { ...theirs, ...edits, ...notes }
        : { ...theirs, ...notes, updatedAt: current.updatedAt };
      this.#apply(table, (items) => items.map((item) => (item.id === id ? { ...item, ...next } : item)));
    }
    this.#setBase(table, id, copy);
  }

  #setBase({ name }: Table, id: string, copy: BaseRecord): void {
    this.#change((data) => {
      data.base[name][id] = copy;
      delete data.unanswered[name][id];
    });
  }

  /** 410: deleted on another device, while it was changed on this one. */
  #deletedElsewhere(table: Table, id: string, base: BaseRecord | undefined): void {
    const item = find(table, id);
    if (item && (!base || this.#isChanged(table, item, base))) this.#keepAside(table, item, base);
    this.#dropLocally(table, [id]);
  }

  /** Keeps a record that is about to go, for the user to restore. */
  #keepAside(table: Table, item: Item, base: BaseRecord | undefined): void {
    const { name, keys } = table;
    const earlier = this.#data.conflicts.find((other) => other.table === name && other.id === item.id);
    // An edit that already lost once and that the user has not decided on, unless typed over.
    const undecided = earlier?.kind === "changed" ? earlier.mine : {};
    const now = fieldsOf(item, keys);
    const untouched = Object.keys(undecided).filter((key) => !base || sameValue(now[key], base.fields[key]));
    const leadIds = this.#options.leads.list().filter(({ eventId }) => eventId === item.id).map(({ id }) => id);
    this.#addConflict({
      table: name,
      id: item.id,
      kind: "deleted",
      item: { ...item, ...pick(undecided, untouched) },
      ...(name === "events" && { leadIds }),
    });
  }

  #dropLocally(table: Table, ids: string[]): void {
    for (const { table: name, id, kind } of this.#data.conflicts) {
      const item = name === table.name && kind === "changed" && ids.includes(id) && find(table, id);
      if (item) this.#keepAside(table, item, this.#data.base[name][id]);
    }
    if (table.name === "events") {
      this.#asSync(() => ids.forEach((id) => this.#options.leads.leaveEvent(id)));
    }
    this.#apply(table, (items) => {
      const kept = items.filter(({ id }) => !ids.includes(id));
      return kept.length === items.length ? items : kept;
    });
    this.#change((data) => {
      for (const id of ids) {
        delete data.base[table.name][id];
        delete data.unanswered[table.name][id];
      }
      data.removed[table.name] = data.removed[table.name].filter((id) => !ids.includes(id));
      if (table.name === "events") {
        // The API takes the leads out of a deleted event as well, so that is no news to it.
        for (const { fields } of Object.values(data.base.leads)) {
          if (typeof fields.eventId === "string" && ids.includes(fields.eventId)) fields.eventId = null;
        }
      }
    });
  }

  async #pushRemovals(table: Table): Promise<void> {
    const { name } = table;
    for (const id of this.#data.removed[name]) {
      const base = this.#data.base[name][id];
      if (!base) continue;
      try {
        await this.#call((api, token) => api.remove(token, name, id, base.version));
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.status === 409 && error.current) {
          const { current } = error;
          this.#addConflict({ table: name, id, kind: "kept" });
          this.#apply(table, (items) =>
            items.some((item) => item.id === id) ? items : insert(items, [this.#toItem(table, baseOf(table, current), id)]),
          );
          this.#change((data) => {
            data.base[name][id] = baseOf(table, current);
            data.removed[name] = data.removed[name].filter((other) => other !== id);
          });
          continue;
        }
        if (error.status !== 404) {
          this.#skip(error);
          continue;
        }
      }
      this.#dropLocally(table, [id]);
    }
  }

  async #pull(table: Table): Promise<void> {
    const { name } = table;
    for (;;) {
      const after = this.#data.cursors[name];
      const page = await this.#call((api, token) => api.list(token, name, after, PAGE_SIZE));
      this.#applyPage(table, page.items, page.cursor);
      if (!page.hasMore) return;
      if (page.cursor === after) throw new NetworkError("The API did not move on to the next page.");
    }
  }

  /**
   * An earlier version of the app did not know every field, so it confirmed records without them.
   * Before anything is sent, they are fetched once more: an edit would overwrite them unseen.
   */
  async #catchUp(table: Table): Promise<void> {
    const isPartial = (copy: BaseRecord) => table.keys.some((key) => !(key in copy.fields));
    if (!Object.values(this.#data.base[table.name]).some(isPartial)) return;
    this.#change((data) => void (data.cursors[table.name] = null));
    await this.#pull(table);
    // What the API no longer lists has nothing to catch up with.
    this.#change((data) => {
      for (const copy of Object.values(data.base[table.name])) {
        if (isPartial(copy)) copy.fields = fieldsOf(copy.fields, table.keys);
      }
    });
  }

  #applyPage(table: Table, records: SyncedRecord[], cursor: string | null): void {
    const { name } = table;
    const data = this.#data;
    const local = new Map(table.store.list().map((item) => [item.id, item]));
    const removed = new Set(data.removed[name]);
    const base: Record<string, BaseRecord> = {};
    const put = new Map<string, BaseRecord>();
    const gone: string[] = [];
    /** Fields that an earlier version of the app left out. */
    const found = new Map<string, Fields>();

    for (const record of records) {
      const { id } = record;
      const known = data.base[name][id];
      // Often the echo of what this device has just sent.
      if (known && record.version <= known.version) {
        const missing = table.keys.filter((key) => !(key in known.fields));
        if (missing.length === 0) continue;
        const { fields } = baseOf(table, record);
        base[id] = { ...known, fields: { ...known.fields, ...pick(fields, missing) } };
        found.set(id, pick(fields, missing));
        continue;
      }
      const item = local.get(id);
      if (item && (!known || this.#isChanged(table, item, known))) {
        // Unsent changes. Sending them lets the API decide which copy is the later one.
        if (known) base[id] = { ...known, stale: true };
      } else if (record.deletedAt) gone.push(id);
      else if (removed.has(id)) {
        // Sent, deleted here before the answer came. Knowing the version, it can be deleted.
        if (!known) {
          base[id] = baseOf(table, record);
          this.#again = true;
        }
      } else {
        put.set(id, baseOf(table, record));
        base[id] = baseOf(table, record);
      }
    }

    if (gone.length > 0) this.#dropLocally(table, gone);
    if (found.size > 0) {
      this.#apply(table, (items) =>
        items.map((item) => {
          const fields = found.get(item.id);
          if (!fields) return item;
          const now = item as unknown as Fields;
          // What the user has set here since then stays, and is sent as an edit.
          const blank = Object.keys(fields).filter((key) => sameValue(valueOf(now, key), valueOf({}, key)));
          const notes = "voiceNotes" in fields && { voiceNotes: mergeNotes(undefined, now, fields) };
          return { ...item, ...pick(fields, blank), ...notes };
        }),
      );
    }
    if (put.size > 0) {
      this.#apply(table, (items) => {
        const updated = items.map((item) => {
          const copy = put.get(item.id);
          return copy ? { ...item, ...copy.fields, updatedAt: copy.updatedAt } : item;
        });
        const added = [...put].filter(([id]) => !local.has(id));
        return insert(updated, added.map(([id, copy]) => this.#toItem(table, copy, id)));
      });
    }
    if (cursor !== this.#data.cursors[name] || records.length > 0) {
      this.#change((next) => {
        Object.assign(next.base[name], base);
        next.cursors[name] = cursor;
      });
    }
  }

  /** Brings back what is missing here although nobody deleted it, such as after data loss. */
  #restoreLost(table: Table): void {
    const { base, removed } = this.#data;
    const local = new Set(table.store.list().map(({ id }) => id));
    const lost = Object.entries(base[table.name]).filter(
      ([id]) => !local.has(id) && !removed[table.name].includes(id),
    );
    if (lost.length === 0) return;
    this.#apply(table, (items) => insert(items, lost.map(([id, copy]) => this.#toItem(table, copy, id))));
  }

  /** The app shows such leads as having no event, but the API would refuse them. */
  #leaveMissingEvents(): void {
    const { leads, events } = this.#options;
    if (events.unreadable() !== null) return;
    const known = new Set(events.list().map(({ id }) => id));
    const missing = new Set(leads.list().flatMap(({ eventId }) => (eventId && !known.has(eventId) ? [eventId] : [])));
    this.#asSync(() => missing.forEach((id) => leads.leaveEvent(id)));
  }

  #noteRemoval(name: TableName, ids: string[]): void {
    try {
      this.#options.state.change((data) => {
        data.removed[name] = [...new Set([...data.removed[name], ...ids])];
        data.conflicts = data.conflicts.filter(({ table, id }) => table !== name || !ids.includes(id));
      });
    } catch (error) {
      // Storage is full. The records come back with the next sync and can be deleted again.
      console.error("A deletion could not be noted for sync.", error);
    }
  }

  #addConflict(conflict: Conflict): void {
    this.#change((data) => {
      const isSame = (other: Conflict) => other.table === conflict.table && other.id === conflict.id;
      const earlier = data.conflicts.find(isSame);
      if (earlier?.kind === "changed" && conflict.kind === "changed") {
        conflict = { ...conflict, mine: { ...earlier.mine, ...conflict.mine } };
      }
      data.conflicts = [...data.conflicts.filter((other) => !isSame(other)), conflict];
    });
  }

  #isUnsent(table: Table, item: Item, base: BaseRecord | undefined): boolean {
    return !base || base.stale === true || this.#isChanged(table, item, base);
  }

  #isChanged({ keys }: Table, item: Item, base: BaseRecord): boolean {
    const record = item as unknown as Fields;
    return keys.some((key) => !sameValue(valueOf(record, key), valueOf(base.fields, key)));
  }

  /** Why the API refused the record, until the user changes it. */
  #refusalOf({ name, keys }: Table, item: Item): Rejected | null {
    const refusal = this.#rejected.get(`${name}/${item.id}`);
    return refusal?.fields && refusal.fields === JSON.stringify(fieldsOf(item, keys)) ? refusal : null;
  }

  #toItem({ name }: Table, { fields, createdAt, updatedAt }: BaseRecord, id: string): Item {
    const item = { ...fields, id, createdAt, updatedAt };
    return name === "leads" ? { ...item, workspaceId: null, scannedBy: this.#data.userId } as Item : item;
  }

  #skip(error: ApiError): void {
    const isServerTrouble = error.status >= 500 || error.status === 429 || error.status === 408;
    this.#serverFailures.push(error);
    if (!isServerTrouble || error.status === 429 || this.#serverFailures.length >= MAX_SERVER_FAILURES) throw error;
  }

  async #call<Answer>(request: (api: ApiClient, token: string) => Promise<Answer>): Promise<Answer> {
    const { api, session } = this.#options;
    this.#checkSession();
    try {
      const answer = await request(api, this.#token);
      this.#checkSession();
      return answer;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) session.clear(this.#token);
      this.#checkSession();
      throw error;
    }
  }

  /** An answer for one user must never be saved for another. */
  #checkSession(): void {
    const { session, state } = this.#options;
    const current = session.get();
    if (!current || current.token !== this.#token || state.get()?.userId !== current.user.id) {
      throw new SyncStopped();
    }
  }

  get #data(): SyncData {
    const data = this.#options.state.get();
    if (!data) throw new SyncStopped();
    return data;
  }

  #change(edit: (data: SyncData) => void): void {
    this.#options.state.change(edit);
  }

  #apply({ store }: Table, change: (items: Item[]) => Item[]): void {
    this.#asSync(() => store.applySynced(change));
  }

  #asSync(write: () => void): void {
    this.applying = true;
    try {
      write();
    } finally {
      this.applying = false;
    }
  }
}

function find({ store }: Table, id: string): Item | undefined {
  return store.list().find((item) => item.id === id);
}

/** Newest first, like the lists themselves. */
function insert(items: Item[], added: Item[]): Item[] {
  if (added.length === 0) return items;
  return [...added, ...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Compares primitive values directly and structured JSON fields (like scoreBreakdown) by value. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The records of the sync know their fields only as plain JSON. */
function mergeNotes(base: Fields | undefined, mine: Fields, theirs: Fields): Fields[string] {
  const notesOf = (fields: Fields | undefined) => fields?.voiceNotes as unknown as LeadVoiceNote[] | null | undefined;
  return mergeVoiceNotes(notesOf(base), notesOf(mine), notesOf(theirs)) as unknown as Fields[string];
}

/** Very old records may lack a field. */
function valueOf(record: Fields, key: string): Fields[string] {
  if (BOOLEAN_KEYS.has(key)) return Boolean(record[key]);
  return record[key] ?? (NULLABLE_KEYS.has(key) ? null : "");
}

function fieldsOf(record: object, keys: readonly string[]): Fields {
  return Object.fromEntries(keys.map((key) => [key, valueOf(record as Fields, key)]));
}

function changesOf(fields: Fields, base: Fields): Fields {
  return pick(fields, Object.keys(fields).filter((key) => !sameValue(valueOf(fields, key), valueOf(base, key))));
}

function pick(fields: Fields, keys: readonly string[]): Fields {
  return Object.fromEntries(keys.map((key) => [key, fields[key] ?? null]));
}

/** Throws if a required field is missing, which would otherwise be blanked on the device. */
function baseOf({ keys }: Table, record: SyncedRecord): BaseRecord {
  const missing = keys.filter(
    (key) => !OPTIONAL_KEYS.has(key) && (record as unknown as Fields)[key] === undefined,
  );
  if (missing.length > 0) throw new Error(`The API sent a record without ${missing.join(", ")}.`);
  const { version, createdAt, updatedAt } = record;
  return { version, createdAt, updatedAt, fields: fieldsOf(record, keys) };
}
