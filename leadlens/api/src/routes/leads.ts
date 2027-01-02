import type { LeadScore, LeadStatus, LeadVoiceNote, SyncedLead } from "@leadlens/shared";
import { joinVoiceNotes, leadCreateSchema, leadPatchSchema, safeParseVoiceNotes } from "@leadlens/shared/schemas";
import { safeParseBreakdown } from "@leadlens/shared/scoring";
import { HttpError } from "../http";
import { removePhotosOfDeletedLeads } from "../media/photo-storage";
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
  follow_up_date: string | null;
  photo_key: string | null;
  workspace_id: string | null;
  scanned_by: string | null;
  score_rating: LeadScore["rating"] | null;
  score_points: number | null;
  score_why: string | null;
  score_pitch: string | null;
  score_breakdown: string | null;
  score_profile_hash: string | null;
  voice_notes?: string | null;
  is_favorite?: number;
  archived_at?: string | null;
}

const CONTACT_FIELDS = ["name", "phone", "email", "company", "website"];
const SCORE_FIELDS = ["scoreRating", "scorePoints", "scoreWhy", "scorePitch"];

/**
 * Puts what teammates scanned and was merged into a lead back into the shared pool, for when that
 * lead is about to leave it, as they never withdrew it. Copies of the lead's own scanner and of
 * people who have left stay personal. Only if the lead still has this version, or is in this workspace.
 */
export function returnMergedLeads(
  db: D1Database,
  userId: string,
  id: string,
  { version = null, workspaceId = null }: { version?: number | null; workspaceId?: string | null },
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE leads SET
         workspace_id = (SELECT workspace_id FROM leads WHERE user_id = ?1 AND id = ?2),
         version = (SELECT MAX(version) + 1 FROM leads own WHERE own.user_id = leads.user_id)
       WHERE workspace_id IS NULL AND deleted_at IS NULL AND (user_id, id) IN (
         SELECT m.user_id, m.lead_id FROM leads k
         JOIN workspace_lead_merges m
           ON m.workspace_id = k.workspace_id AND m.kept_user_id = k.user_id AND m.kept_lead_id = k.id
         JOIN workspace_members w ON w.workspace_id = m.workspace_id AND w.user_id = m.user_id
         WHERE k.user_id = ?1 AND k.id = ?2 AND k.deleted_at IS NULL AND m.user_id != ?1
           AND (?3 IS NULL OR k.version = ?3) AND (?4 IS NULL OR k.workspace_id = ?4))`,
    )
    .bind(userId, id, version, workspaceId);
}

/** Notes that cannot be read must not keep the lead from loading, but should not vanish unnoticed. */
export function readVoiceNotes(raw: string | null | undefined, leadId: string): LeadVoiceNote[] | null {
  const notes = safeParseVoiceNotes(raw);
  if (raw && raw !== "[]" && !notes) console.warn(`The voice notes of lead ${leadId} are unreadable.`);
  return notes;
}

function requireContact(fields: Record<string, unknown>): void {
  if (!CONTACT_FIELDS.some((field) => fields[field])) {
    throw new HttpError(422, "contact_required", "A lead needs at least one contact detail.");
  }
}

export const leads: SyncTable<SyncedLead> = {
  name: "leads",
  // A device sends its whole list, which may lack a note that another device just added. The API
  // does not know the older copy, so a note deleted in such an edit comes back; none gets lost.
  mergeStale: (saved, changes) =>
    "voiceNotes" in changes
      ? {
          ...changes,
          voiceNotes: joinVoiceNotes(
            safeParseVoiceNotes(saved.voiceNotes as string | null),
            changes.voiceNotes as LeadVoiceNote[] | null,
          ),
        }
      : changes,
  columns: {
    name: "name",
    phone: "phone",
    email: "email",
    company: "company",
    website: "website",
    notes: "notes",
    status: "status",
    eventId: "event_id",
    followUpDate: "follow_up_date",
    scoreRating: "score_rating",
    scorePoints: "score_points",
    scoreWhy: "score_why",
    scorePitch: "score_pitch",
    scoreBreakdown: "score_breakdown",
    scoreProfileHash: "score_profile_hash",
    voiceNotes: "voice_notes",
    isFavorite: "is_favorite",
    archivedAt: "archived_at",
  },
  defaults: { isFavorite: false },
  checkBeforeConflict: requireContact,
  check: (fields) => {
    requireContact(fields);
    const presentScoreFields = SCORE_FIELDS.filter((field) => fields[field] !== null && fields[field] !== undefined);
    if (presentScoreFields.length > 0 && presentScoreFields.length < SCORE_FIELDS.length) {
      throw new HttpError(422, "score_incomplete", "Lead score requires rating, points, reason, and pitch together.");
    }
  },
  beforeDelete: (db, userId, id, version) => returnMergedLeads(db, userId, id, { version }),
  afterDelete: removePhotosOfDeletedLeads,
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
    followUpDate: row.follow_up_date ?? null,
    photoKey: row.photo_key,
    workspaceId: row.workspace_id ?? null,
    scannedBy: row.scanned_by ?? row.user_id,
    scoreRating: row.score_rating ?? null,
    scorePoints: row.score_points ?? null,
    scoreWhy: row.score_why ?? null,
    scorePitch: row.score_pitch ?? null,
    scoreBreakdown: safeParseBreakdown(row.score_breakdown),
    scoreProfileHash: row.score_profile_hash ?? null,
    voiceNotes: readVoiceNotes(row.voice_notes, row.id),
    isFavorite: Boolean(row.is_favorite),
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    deletedAt: row.deleted_at,
  }),
};

export const leadRoutes = syncRoutes(leads, { create: leadCreateSchema, patch: leadPatchSchema });
