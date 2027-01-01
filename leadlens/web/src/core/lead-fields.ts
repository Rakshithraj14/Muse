import type { ContactFields, Lead, LeadStatus, LeadVoiceNote } from "@leadlens/shared";
import { DEFAULT_STATUS } from "./lead-status";
import { createId } from "./local-list";

/** The parts of a lead a user can change. */
export type LeadFields = ContactFields & {
  notes: string;
  status: LeadStatus;
  eventId: string | null;
  followUpDate?: string | null;
  voiceNotes?: LeadVoiceNote[] | null;
  isFavorite?: boolean;
  archivedAt?: string | null;
};

export const CONTACT_KEYS = ["name", "phone", "email", "company", "website"] as const;

export const EMPTY_FIELDS: LeadFields = {
  name: "",
  phone: "",
  email: "",
  company: "",
  website: "",
  notes: "",
  status: DEFAULT_STATUS,
  eventId: null,
  followUpDate: null,
  voiceNotes: null,
  isFavorite: false,
  archivedAt: null,
};

const MAX_NOTE_LENGTH = 2000;

/** The text as new notes: none if it is empty, several if it is too long for one. */
export function newVoiceNotes(text: string, label = ""): LeadVoiceNote[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX_NOTE_LENGTH) {
    const space = rest.lastIndexOf(" ", MAX_NOTE_LENGTH);
    const isInsideEmoji = /[\uD800-\uDBFF]/.test(rest[MAX_NOTE_LENGTH - 1]!);
    const end = space > 0 ? space : MAX_NOTE_LENGTH - (isInsideEmoji ? 1 : 0);
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push(rest);
  const now = Date.now();
  // One millisecond apart, as notes are sorted by time.
  const notes = parts.map((part, i) => ({ id: createId(), text: part, label, createdAt: new Date(now + i).toISOString() }));
  return normalizeVoiceNotes(notes) ?? [];
}

/** Normalizes a voice note list, dropping invalid/blank entries and trimming text/labels. */
export function normalizeVoiceNotes(raw: readonly LeadVoiceNote[] | null | undefined): LeadVoiceNote[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned: LeadVoiceNote[] = [];
  for (const note of raw) {
    if (!note || typeof note.id !== "string" || typeof note.text !== "string") continue;
    const text = note.text.trim();
    if (!text) continue;
    const label = typeof note.label === "string" && note.label.trim() ? note.label.trim().slice(0, 40) : undefined;
    const createdAt =
      typeof note.createdAt === "string" && !Number.isNaN(Date.parse(note.createdAt))
        ? new Date(note.createdAt).toISOString()
        : new Date().toISOString();
    cleaned.push({
      id: note.id,
      text: text.slice(0, MAX_NOTE_LENGTH),
      ...(label ? { label } : {}),
      createdAt,
    });
  }
  return cleaned.length > 0 ? cleaned.slice(0, 50) : null;
}

/** Copies only the editable fields, without surrounding spaces. */
export function cleanFields(input: LeadFields): LeadFields {
  const followUpDate = typeof input.followUpDate === "string" && input.followUpDate.trim()
    ? input.followUpDate.trim()
    : null;
  const archivedAt = typeof input.archivedAt === "string" && input.archivedAt.trim()
    ? input.archivedAt.trim()
    : null;
  return {
    name: input.name.trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    company: input.company.trim(),
    website: input.website.trim(),
    notes: input.notes.trim(),
    status: input.status,
    eventId: input.eventId,
    followUpDate,
    voiceNotes: normalizeVoiceNotes(input.voiceNotes),
    isFavorite: Boolean(input.isFavorite),
    archivedAt,
  };
}

/** A lead needs at least one contact field; notes alone are not enough. */
export function hasContactField(fields: ContactFields & { notes?: string }): boolean {
  return CONTACT_KEYS.some((key) => fields[key].trim());
}

function normalizedFieldValue(fields: LeadFields, key: keyof LeadFields): unknown {
  if (key === "isFavorite") return Boolean(fields.isFavorite);
  if (key === "voiceNotes") {
    const notes = normalizeVoiceNotes(fields.voiceNotes);
    return notes ? JSON.stringify(notes) : null;
  }
  if (key === "archivedAt" || key === "followUpDate" || key === "eventId") {
    return fields[key] ?? null;
  }
  return fields[key];
}

/** What the user changed in a form, so that saving leaves everything else as it is by then. */
export function changedFields(before: LeadFields, after: LeadFields): Partial<LeadFields> {
  const keys = Object.keys(EMPTY_FIELDS) as Array<keyof LeadFields>;
  return Object.fromEntries(
    keys
      .filter((key) => normalizedFieldValue(after, key) !== normalizedFieldValue(before, key))
      .map((key) => [key, after[key]]),
  );
}

/** Applies edits to a saved lead. Returns the same object when nothing changed. */
export function mergeLead(lead: Lead, edits: Partial<LeadFields>, now: string): Lead {
  const next = cleanFields({ ...lead, ...edits });
  const changed = (Object.keys(next) as Array<keyof LeadFields>).some(
    (key) => normalizedFieldValue(next, key) !== normalizedFieldValue(lead, key),
  );
  return changed ? { ...lead, ...next, updatedAt: now } : lead;
}
