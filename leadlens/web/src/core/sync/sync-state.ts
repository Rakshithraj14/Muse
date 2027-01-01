import type { User } from "@leadlens/shared";
import { StoredValue } from "./stored-value";

export type TableName = "events" | "leads";
export type FieldValue = string | number | boolean | null | ReadonlyArray<unknown> | Record<string, unknown>;
export type Fields = Record<string, FieldValue>;

/** A record as the API last confirmed it. What differs from it now is still to be sent. */
export interface BaseRecord {
  version: number;
  createdAt: string;
  updatedAt: string;
  fields: Fields;
  /** A newer copy was seen but not used, because the record had unsent changes. */
  stale?: true;
}

/** Something the user did here that lost to another device. They decide what happens. */
export type Conflict = { table: TableName; id: string } & (
  | { kind: "changed"; /** The user's values that were not kept. */ mine: Fields }
  | {
      kind: "deleted";
      /** The whole record, which was deleted elsewhere. */
      item: { id: string };
      /** The leads a deleted event had, to put them back into a restored one. */
      leadIds?: string[];
      /** The id it is restored under, so that a second attempt does not add it twice. */
      restoredId?: string;
    }
  /** Deleted here, but changed elsewhere, so it was kept. */
  | { kind: "kept" }
);

export interface SyncData {
  /** Whose account the records here belong to, also while signed out. */
  userId: string;
  email: string;
  cursors: Record<TableName, string | null>;
  base: Record<TableName, Record<string, BaseRecord>>;
  /**
   * What the user deleted and the API does not know yet. Written down rather than worked out
   * from what is missing, so that lost local data never deletes anything from the account.
   */
  removed: Record<TableName, string[]>;
  /** New records that were sent without getting an answer, as they were first sent. */
  unanswered: Record<TableName, Record<string, Fields>>;
  /** The user chose to sign out, so there is no need to ask them back. */
  signedOut?: boolean;
  conflicts: Conflict[];
}

export type SyncState = StoredValue<SyncData>;

export function openSyncState(storage: Storage): SyncState {
  return new StoredValue<SyncData>(storage, "leadlens.sync.v1", isSyncData);
}

/** Everything on the device counts as new to this account. */
export function newSyncData({ id, email }: User): SyncData {
  return {
    userId: id,
    email,
    cursors: { events: null, leads: null },
    base: { events: {}, leads: {} },
    removed: { events: [], leads: [] },
    unanswered: { events: {}, leads: {} },
    conflicts: [],
  };
}

function isSyncData(value: unknown): boolean {
  const data = value as Partial<SyncData> | null;
  return Boolean(
    data &&
      typeof data.userId === "string" &&
      data.cursors &&
      data.base?.events &&
      data.base.leads &&
      Array.isArray(data.removed?.events) &&
      Array.isArray(data.removed.leads) &&
      data.unanswered?.events &&
      data.unanswered.leads &&
      Array.isArray(data.conflicts),
  );
}
