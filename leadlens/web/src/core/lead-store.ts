import type { Lead, LeadScore, LeadVoiceNote } from "@leadlens/shared";
import { MAX_VOICE_NOTES_PER_LEAD } from "@leadlens/shared/schemas";
import { combineLead } from "./duplicates";
import { cleanFields, mergeLead, normalizeVoiceNotes, type LeadFields } from "./lead-fields";
import { toStatus } from "./lead-status";
import { createId, LocalList } from "./local-list";

/**
 * Photos are only stored while all leads together stay below this many characters.
 * Browsers allow roughly 2.5 to 5 million, so the rest stays free for contact details
 * and event posters.
 */
export const PHOTO_BUDGET = 2_000_000;

export type NewLead = LeadFields & { thumbnail?: string | undefined };

/** Free-tier lead storage: everything stays in this browser. Newest lead first. */
export class LeadStore extends LocalList<Lead> {
  constructor(storage: Storage) {
    super(storage, {
      key: "leadlens.leads.v1",
      recoveryKey: "leadlens.leads.unreadable",
      upgrade: (lead) => ({
        ...lead,
        status: toStatus(lead.status),
        eventId: lead.eventId ?? null,
        followUpDate: lead.followUpDate ?? null,
        scoreRating: lead.scoreRating ?? null,
        scorePoints: lead.scorePoints ?? null,
        scoreWhy: lead.scoreWhy ?? null,
        scorePitch: lead.scorePitch ?? null,
        scoreBreakdown: lead.scoreBreakdown ?? null,
        scoreProfileHash: lead.scoreProfileHash ?? null,
        voiceNotes: normalizeVoiceNotes(lead.voiceNotes),
        isFavorite: Boolean(lead.isFavorite),
        archivedAt: lead.archivedAt ?? null,
      }),
    });
  }

  /**
   * Saves the lead without its photo when there is no room for it.
   * Throws if the browser refuses even that, for example when storage is blocked.
   */
  add({ thumbnail, ...fields }: NewLead): Lead {
    const now = new Date().toISOString();
    const lead: Lead = {
      ...cleanFields(fields),
      id: createId(),
      createdAt: now,
      updatedAt: now,
      workspaceId: null,
      scannedBy: null,
    };
    const saved = this.list();
    this.writeWithPhoto((photo) => [withPhoto(lead, photo), ...saved], thumbnail, PHOTO_BUDGET);
    return this.list()[0]!;
  }

  /** Does nothing if the lead is gone. Throws if the browser refuses the write. */
  update(id: string, edits: Partial<LeadFields>): void {
    const now = new Date().toISOString();
    this.write(this.list().map((lead) => (lead.id === id ? mergeLead(lead, edits, now) : lead)));
  }

  /** Toggles favourite state on a saved lead. Throws if storage refuses the write. */
  toggleFavorite(id: string): boolean | null {
    const target = this.list().find((lead) => lead.id === id);
    if (!target) return null;
    const next = !target.isFavorite;
    this.update(id, { isFavorite: next });
    return next;
  }

  /** Archives or restores a saved lead. Throws if storage refuses the write. */
  setArchived(id: string, archived: boolean): string | null {
    const target = this.list().find((lead) => lead.id === id);
    if (!target) return null;
    const archivedAt = archived ? target.archivedAt ?? new Date().toISOString() : null;
    this.update(id, { archivedAt });
    return archivedAt;
  }

  /** Appends a timestamped voice note to a saved lead. Returns null if lead missing. */
  addVoiceNote(id: string, input: { text: string; label?: string }): LeadVoiceNote | null {
    const target = this.list().find((lead) => lead.id === id);
    if (!target) return null;
    const text = input.text.trim();
    if (!text) throw new Error("Enter voice note text.");
    const existing = normalizeVoiceNotes(target.voiceNotes) ?? [];
    if (existing.length >= MAX_VOICE_NOTES_PER_LEAD) {
      throw new Error(`Maximum of ${MAX_VOICE_NOTES_PER_LEAD} voice notes per lead.`);
    }
    const label = input.label?.trim().slice(0, 40);
    const note: LeadVoiceNote = {
      id: createId(),
      text: text.slice(0, 2000),
      ...(label ? { label } : {}),
      createdAt: new Date().toISOString(),
    };
    this.update(id, { voiceNotes: [...existing, note] });
    return note;
  }

  /** Deletes one voice note from a saved lead. Returns false if lead or note missing. */
  removeVoiceNote(id: string, noteId: string): boolean {
    const target = this.list().find((lead) => lead.id === id);
    if (!target) return false;
    const existing = normalizeVoiceNotes(target.voiceNotes) ?? [];
    const next = existing.filter((note) => note.id !== noteId);
    if (next.length === existing.length) return false;
    this.update(id, { voiceNotes: next.length > 0 ? next : null });
    return true;
  }

  /**
   * Saves an AI fit score and the company profile fingerprint used to produce it, if known.
   * Keeps `updatedAt`: nobody edited the lead, so this must not win over a real edit in sync.
   */
  setScore(id: string, score: LeadScore, profileHash: string | null): void {
    this.write(
      this.list().map((lead) =>
        lead.id === id
          ? {
              ...lead,
              scoreRating: score.rating,
              scorePoints: score.points,
              scoreWhy: score.why,
              scorePitch: score.pitch,
              scoreBreakdown: score.breakdown ?? null,
              scoreProfileHash: profileHash,
            }
          : lead,
      ),
    );
  }

  /**
   * Adds new details to a saved lead, which keeps its own photo if it has one.
   * `replacesId` is a second saved lead that the details came from; it is removed in the
   * same write. Returns null, with nothing changed, if the lead is gone.
   */
  combine(id: string, { thumbnail, ...fields }: NewLead, replacesId?: string): Lead | null {
    const target = this.list().find((lead) => lead.id === id);
    if (!target) return null;
    const combined = mergeLead(target, combineLead(target, fields), new Date().toISOString());
    const build = (photo: string | undefined) =>
      this.list()
        .filter((lead) => lead.id !== replacesId)
        .map((lead) => (lead.id === id ? withPhoto(combined, photo) : lead));
    this.writeWithPhoto(build, target.thumbnail ? undefined : thumbnail, PHOTO_BUDGET);
    if (replacesId) this.onRemove?.([replacesId]);
    return this.list().find((lead) => lead.id === id) ?? null;
  }

  /**
   * Atomically imports new leads and updates matched duplicates in a single storage write.
   * Returns the created and updated leads (newest first among additions). Throws if storage
   * refuses the write, leaving existing leads untouched.
   */
  bulkImport(batch: {
    additions: readonly LeadFields[];
    updates: ReadonlyArray<{ id: string; fields: Partial<LeadFields> }>;
  }): { created: Lead[]; updated: Lead[] } {
    const now = new Date().toISOString();
    const updateMap = new Map<string, Partial<LeadFields>>();
    for (const item of batch.updates) {
      updateMap.set(item.id, item.fields);
    }

    const updated: Lead[] = [];
    const existing = this.list().map((lead) => {
      const edits = updateMap.get(lead.id);
      if (!edits) return lead;
      const merged = mergeLead(lead, edits, now);
      updated.push(merged);
      return merged;
    });

    const created: Lead[] = batch.additions.map((fields) => ({
      ...cleanFields(fields),
      id: createId(),
      createdAt: now,
      updatedAt: now,
      workspaceId: null,
      scannedBy: null,
    }));

    if (created.length === 0 && updated.length === 0) {
      return { created, updated };
    }

    this.write([...created, ...existing]);
    return { created, updated };
  }

  /** Takes every lead out of an event, for when the event is deleted. */
  leaveEvent(eventId: string): void {
    if (!this.list().some((lead) => lead.eventId === eventId)) return;
    this.write(
      this.list().map((lead) => (lead.eventId === eventId ? { ...lead, eventId: null } : lead)),
    );
  }
}

function withPhoto(lead: Lead, photo: string | undefined): Lead {
  return photo ? { ...lead, thumbnail: photo } : lead;
}
