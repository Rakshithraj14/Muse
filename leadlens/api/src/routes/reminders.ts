import type { SyncedReminder } from "@leadlens/shared";
import { reminderCreateSchema, reminderPatchSchema } from "@leadlens/shared/schemas";
import { syncRoutes } from "../sync/routes";
import type { SyncRow, SyncTable } from "../sync/store";

interface ReminderRow extends SyncRow {
  lead_id: string | null;
  title: string;
  note: string;
  due_date: string;
  due_time: string | null;
  completed_at: string | null;
}

export const reminders: SyncTable<SyncedReminder> = {
  name: "reminders",
  columns: {
    leadId: "lead_id",
    title: "title",
    note: "note",
    dueDate: "due_date",
    dueTime: "due_time",
    completedAt: "completed_at",
  },
  toItem: (row: ReminderRow) => ({
    id: row.id,
    leadId: row.lead_id ?? null,
    title: row.title,
    note: row.note,
    dueDate: row.due_date,
    dueTime: row.due_time ?? null,
    completedAt: row.completed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }),
};

export const reminderRoutes = syncRoutes(reminders, {
  create: reminderCreateSchema,
  patch: reminderPatchSchema,
});
