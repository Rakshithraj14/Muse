import type { SyncedEvent } from "@leadlens/shared";
import { eventCreateSchema, eventPatchSchema, safeParseEventSummary } from "@leadlens/shared/schemas";
import { syncRoutes } from "../sync/routes";
import { nextVersion, type SyncRow, type SyncTable } from "../sync/store";

interface EventRow extends SyncRow {
  name: string;
  date: string;
  location: string;
  poster_key: string | null;
  ai_summary?: string | null;
}

const events: SyncTable<SyncedEvent> = {
  name: "events",
  columns: { name: "name", date: "date", location: "location", aiSummary: "ai_summary" },
  toItem: (row: EventRow) => ({
    id: row.id,
    name: row.name,
    date: row.date,
    location: row.location,
    posterKey: row.poster_key,
    aiSummary: safeParseEventSummary(row.ai_summary),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }),
  // Leads outlive their event, as in the web app. updated_at stays, because the user did not
  // edit the leads: an offline edit of one must not lose to this.
  beforeDelete: (db, userId, id, version) =>
    db
      .prepare(
        `UPDATE leads SET event_id = NULL, version = ${nextVersion("leads")}
         WHERE user_id = ?1 AND event_id = ?2 AND EXISTS (
           SELECT 1 FROM events WHERE user_id = ?1 AND id = ?2 AND version = ?3 AND deleted_at IS NULL)`,
      )
      .bind(userId, id, version),
};

export const eventRoutes = syncRoutes(events, { create: eventCreateSchema, patch: eventPatchSchema });
