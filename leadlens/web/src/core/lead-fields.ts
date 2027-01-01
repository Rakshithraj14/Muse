import type { ContactFields, Lead, LeadStatus } from "@leadlens/shared";
import { DEFAULT_STATUS } from "./lead-status";

/** The parts of a lead a user can change. */
export type LeadFields = ContactFields & {
  notes: string;
  status: LeadStatus;
  eventId: string | null;
  followUpDate?: string | null;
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
  isFavorite: false,
  archivedAt: null,
};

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
