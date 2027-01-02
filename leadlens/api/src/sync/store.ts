import type { SyncPage } from "@leadlens/shared";
import { HttpError } from "../http";
import type { Env } from "../router";

/** Columns that every synced table has. */
export interface SyncRow {
  user_id: string;
  id: string;
  created_at: string;
  updated_at: string;
  version: number;
  deleted_at: string | null;
}

type Fields = Record<string, unknown>;

export interface SyncTable<Item> {
  /** Table and column names go into the SQL as they are, so they must be constants. */
  name: "leads" | "events" | "reminders";
  /** The column of each field a user can change. */
  columns: Record<string, string>;
  /** Default values used when an optional field is omitted (e.g. from older clients). */
  defaults?: Record<string, unknown>;
  toItem: (row: any) => Item;
  /**
   * Adjusts a later edit that was made on an older copy, for fields where replacing the saved
   * value would lose what another device added to it. Gets the saved values as they are stored.
   */
  mergeStale?: (saved: Fields, changes: Fields) => Fields;
  /** Throws an HttpError if a record may not be saved like this. */
  check?: (fields: Fields) => void;
  /**
   * The part of `check` that also refuses an edit that loses to a newer copy, so that the answer
   * does not depend on which of two edits arrives first. Everything else is a conflict then.
   */
  checkBeforeConflict?: (fields: Fields) => void;
  /**
   * Runs in the same transaction as a deletion, just before it. Must change nothing unless
   * the record still has this version and is not deleted.
   */
  beforeDelete?: (db: D1Database, userId: string, id: string, version: number) => D1PreparedStatement;
  /** Cleans up outside the database once a record is deleted. Must not throw: the deletion stands. */
  afterDelete?: (env: Env, userId: string, item: Item) => Promise<void>;
}

/** When a user made a change, by the clock of their device. */
interface Edit {
  version: number;
  updatedAt: string;
}

/** Writes that lost to another one are tried again on the newer copy, at most this often. */
const MAX_ATTEMPTS = 5;

/**
 * One user's records in one table. Every query is limited to that user, so the records of
 * others look like they do not exist.
 *
 * Each write is a single statement or transaction that names the version it is based on.
 * If another request got in between, it changes nothing and is decided again.
 */
export class SyncStore<Item> {
  constructor(
    private readonly db: D1Database,
    private readonly table: SyncTable<Item>,
    private readonly userId: string,
  ) {}

  /** What changed after the cursor, deleted records included. */
  async list(after: string | null, limit: number): Promise<SyncPage<Item>> {
    const [version, id] = after?.split(".") ?? ["0", ""];
    const { results } = await this.db
      .prepare(
        `SELECT * FROM ${this.table.name}
         WHERE user_id = ?1 AND (version, id) > (?2, ?3)
         ORDER BY version, id LIMIT ?4`,
      )
      .bind(this.userId, Number(version), id, limit + 1)
      .all<SyncRow>();
    const rows = results.slice(0, limit);
    const last = rows.at(-1);
    return {
      items: rows.map(this.table.toItem),
      cursor: last ? `${last.version}.${last.id}` : after,
      hasMore: results.length > limit,
    };
  }

  async get(id: string): Promise<Item> {
    const row = await this.#find(id);
    if (!row || row.deleted_at) throw notFound();
    return this.table.toItem(row);
  }

  /** Sending the same record again is fine and returns the saved one. */
  async create({
    id,
    createdAt,
    updatedAt,
    ...fields
  }: { id: string; createdAt: string; updatedAt: string } & Fields): Promise<{
    item: Item;
    created: boolean;
  }> {
    this.table.check?.(fields);
    const keys = Object.keys(this.table.columns);
    const eventId = fields.eventId ?? null;
    const row = await this.db
      .prepare(
        `INSERT INTO ${this.table.name}
           (user_id, id, created_at, updated_at, version, ${this.#columns(keys).join(", ")})
         SELECT ?1, ?2, ?3, ?4, ${this.#nextVersion()}, ${keys.map((_, i) => `?${i + 6}`).join(", ")}
         WHERE ${EVENT_EXISTS}
         ON CONFLICT (user_id, id) DO NOTHING
         RETURNING *`,
      )
      .bind(
        this.userId,
        id,
        notInFuture(createdAt),
        notInFuture(updatedAt),
        eventId,
        ...keys.map((key) => serializeField(fields[key] ?? this.table.defaults?.[key])),
      )
      .first<SyncRow>();
    if (row) return { item: this.table.toItem(row), created: true };

    const saved = await this.#find(id);
    if (!saved) throw eventNotFound();
    if (saved.deleted_at) throw this.#deleted(saved);
    if (!this.#matches(saved, fields)) throw this.#conflict(saved);
    return { item: this.table.toItem(saved), created: false };
  }

  /**
   * Changes the given fields. An edit made on an older copy only goes through if the user
   * made it later than the last saved one (last write wins); otherwise the caller gets the
   * saved copy back to decide again. A time in the future says nothing about which edit was
   * later, so it never wins over a copy the device has not seen.
   */
  async update(id: string, { version, updatedAt, ...edits }: Edit & Fields): Promise<Item> {
    const keys = Object.keys(edits);
    const editedAt = notInFuture(updatedAt);
    const clockIsAhead = editedAt !== updatedAt;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const saved = await this.#find(id);
      if (!saved) throw notFound();
      if (saved.deleted_at) throw this.#deleted(saved);
      const changes =
        version === saved.version ? edits : (this.table.mergeStale?.(this.#fields(saved), edits) ?? edits);
      const isLater = editedAt > saved.updated_at;
      const wins = version === saved.version || (isLater && !clockIsAhead);
      // Nothing to change. Also the answer to a request that is repeated because its response
      // got lost. A later edit is still saved, so that its time counts against older ones.
      if (keys.length === 0 || (this.#matches(saved, changes) && !(wins && isLater))) {
        return this.table.toItem(saved);
      }
      const next = { ...this.#fields(saved), ...changes };
      this.table.checkBeforeConflict?.(next);
      if (!wins) throw this.#conflict(saved);

      this.table.check?.(next);
      const row = await this.db
        .prepare(
          `UPDATE ${this.table.name}
           SET version = ${this.#nextVersion()}, updated_at = MAX(updated_at, ?4),
             ${this.#columns(keys).map((column, i) => `${column} = ?${i + 6}`).join(", ")}
           WHERE user_id = ?1 AND id = ?2 AND version = ?3 AND deleted_at IS NULL AND ${EVENT_EXISTS}
           RETURNING *`,
        )
        .bind(
          this.userId,
          id,
          saved.version,
          editedAt,
          next.eventId ?? null,
          ...keys.map((key) => serializeField(changes[key])),
        )
        .first<SyncRow>();
      if (row) return this.table.toItem(row);
      if (typeof changes.eventId === "string" && changes.eventId && !(await this.#eventExists(changes.eventId))) throw eventNotFound();
    }
    throw busy();
  }

  /**
   * Deleting twice is fine. A record that changed since the given version is kept, so that
   * a device never deletes an edit it has not seen.
   */
  async remove(id: string, version: number): Promise<Item> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const saved = await this.#find(id);
      if (!saved) throw notFound();
      if (saved.deleted_at) return this.table.toItem(saved);
      if (saved.version !== version) throw this.#conflict(saved);

      const before = this.table.beforeDelete?.(this.db, this.userId, id, version);
      const deletion = this.db
        .prepare(
          `UPDATE ${this.table.name}
           SET version = ${this.#nextVersion()}, updated_at = MAX(updated_at, ?4), deleted_at = ?4
           WHERE user_id = ?1 AND id = ?2 AND version = ?3 AND deleted_at IS NULL
           RETURNING *`,
        )
        .bind(this.userId, id, version, new Date().toISOString());
      const results = await this.db.batch<SyncRow>(before ? [before, deletion] : [deletion]);
      const row = results.at(-1)?.results[0];
      if (row) return this.table.toItem(row);
    }
    throw busy();
  }

  #find(id: string): Promise<SyncRow | null> {
    return this.db
      .prepare(`SELECT * FROM ${this.table.name} WHERE user_id = ?1 AND id = ?2`)
      .bind(this.userId, id)
      .first<SyncRow>();
  }

  async #eventExists(id: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT 1 FROM events WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL")
      .bind(this.userId, id)
      .first();
    return row !== null;
  }

  #nextVersion(): string {
    return nextVersion(this.table.name);
  }

  #columns(keys: string[]): string[] {
    return keys.map((key) => {
      const column = this.table.columns[key];
      if (!column) throw new Error(`Unknown field: ${key}`);
      return column;
    });
  }

  #fields(row: SyncRow): Fields {
    const values = row as unknown as Fields;
    return Object.fromEntries(
      Object.entries(this.table.columns).map(([key, column]) => [key, values[column] ?? null]),
    );
  }

  #matches(row: SyncRow, fields: Fields): boolean {
    const saved = this.#fields(row);
    return Object.keys(fields).every(
      (key) =>
        serializeField(fields[key] ?? this.table.defaults?.[key]) ===
        serializeField(saved[key] ?? this.table.defaults?.[key]),
    );
  }

  #conflict(row: SyncRow): HttpError {
    return new HttpError(409, "conflict", "This was changed on another device.", {
      current: this.table.toItem(row),
    });
  }

  #deleted(row: SyncRow): HttpError {
    return new HttpError(410, "deleted", "This was deleted.", { current: this.table.toItem(row) });
  }
}

/** ?1 is the user. Rows are never removed one by one, so the number only goes up. */
export function nextVersion(table: SyncTable<unknown>["name"]): string {
  return `(SELECT COALESCE(MAX(version), 0) + 1 FROM ${table} WHERE user_id = ?1)`;
}

/** ?1 is the user, ?5 the event a lead belongs to. Always true for null. */
const EVENT_EXISTS = `(?5 IS NULL OR EXISTS (
  SELECT 1 FROM events WHERE user_id = ?1 AND id = ?5 AND deleted_at IS NULL))`;

/** A clock that runs ahead must not make an edit win for as long as it is ahead. */
function notInFuture(time: string): string {
  const now = new Date().toISOString();
  return time < now ? time : now;
}

function serializeField(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "object") return JSON.stringify(value);
  return value as string | number;
}

function notFound(): HttpError {
  return new HttpError(404, "not_found", "Not found.");
}

function eventNotFound(): HttpError {
  return new HttpError(422, "event_not_found", "The event does not exist or was deleted.");
}

function busy(): HttpError {
  return new HttpError(503, "busy", "Please try again shortly.", {}, { "Retry-After": "1" });
}
