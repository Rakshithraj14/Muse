import type { LeadScore, LeadStatus, SyncedLead } from "@leadlens/shared";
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
  score_rating: LeadScore["rating"] | null;
  score_points: number | null;
  score_why: string | null;
  score_pitch: string | null;
  score_profile_hash: string | null;
}

const CONTACT_FIELDS = ["name", "phone", "email", "company", "website"];
const SCORE_FIELDS = ["scoreRating", "scorePoints", "scoreWhy", "scorePitch"];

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
    scoreRating: "score_rating",
    scorePoints: "score_points",
    scoreWhy: "score_why",
    scorePitch: "score_pitch",
    scoreProfileHash: "score_profile_hash",
  },
  check: (fields) => {
    if (!CONTACT_FIELDS.some((field) => fields[field])) {
      throw new HttpError(422, "contact_required", "A lead needs at least one contact detail.");
    }
    const presentScoreFields = SCORE_FIELDS.filter((field) => fields[field] !== null && fields[field] !== undefined);
    if (presentScoreFields.length > 0 && presentScoreFields.length < SCORE_FIELDS.length) {
      throw new HttpError(422, "score_incomplete", "Lead score requires rating, points, reason, and pitch together.");
    }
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
    scoreRating: row.score_rating ?? null,
    scorePoints: row.score_points ?? null,
    scoreWhy: row.score_why ?? null,
    scorePitch: row.score_pitch ?? null,
    scoreProfileHash: row.score_profile_hash ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }),
};

export const leadRoutes = syncRoutes(leads, { create: leadCreateSchema, patch: leadPatchSchema });
