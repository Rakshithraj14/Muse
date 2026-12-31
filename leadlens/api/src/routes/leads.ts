import type { LeadStatus, SyncedLead } from "@leadlens/shared";
import { leadCreateSchema, leadPatchSchema } from "@leadlens/shared/schemas";
import { HttpError } from "../http";
import { syncRoutes } from "../sync/routes";
import type { SyncRow, SyncTable } from "../sync/store";

interface LeadRow extends SyncRow {
  name: string;
  phone: string;
  email: string;
  company: string;
  website: string;
  notes: string;
  status: LeadStatus;
  event_id: string | null;
  photo_key: string | null;
  workspace_id: string | null;
  scanned_by: string | null;
}

const CONTACT_FIELDS = ["name", "phone", "email", "company", "website"];

export const leads: SyncTable<SyncedLead> = {
  name: "leads",
  columns: {
    name: "name",
    phone: "phone",
    email: "email",
    company: "company",
    website: "website",
    notes: "notes",
    status: "status",
    eventId: "event_id",
  },
  check: (fields) => {
    if (CONTACT_FIELDS.some((field) => fields[field])) return;
    throw new HttpError(422, "contact_required", "A lead needs at least one contact detail.");
  },
  toItem: (row: LeadRow) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    company: row.company,
    website: row.website,
    notes: row.notes,
    status: row.status,
    eventId: row.event_id,
    photoKey: row.photo_key,
    workspaceId: row.workspace_id ?? null,
    scannedBy: row.scanned_by ?? row.user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }),
};

export const leadRoutes = syncRoutes(leads, { create: leadCreateSchema, patch: leadPatchSchema });
