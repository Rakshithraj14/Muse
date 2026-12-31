import type { ContactFields, Lead } from "@leadlens/shared";

/** The parts of a lead a user can type. */
export type LeadFields = ContactFields & { notes: string };

export const EMPTY_FIELDS: LeadFields = {
  name: "",
  phone: "",
  email: "",
  company: "",
  website: "",
  notes: "",
};

/** Copies only the editable fields, without surrounding spaces. */
export function cleanFields(input: LeadFields): LeadFields {
  return {
    name: input.name.trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    company: input.company.trim(),
    website: input.website.trim(),
    notes: input.notes.trim(),
  };
}

/** A lead needs at least one contact field; notes alone are not enough. */
export function hasContactField(fields: LeadFields): boolean {
  const { notes: _, ...contact } = cleanFields(fields);
  return Object.values(contact).some(Boolean);
}

/** Applies edits to a saved lead. Returns the same object when nothing changed. */
export function mergeLead(lead: Lead, edits: LeadFields, now: string): Lead {
  const next = cleanFields(edits);
  const changed = (Object.keys(next) as Array<keyof LeadFields>).some(
    (key) => next[key] !== lead[key],
  );
  return changed ? { ...lead, ...next, updatedAt: now } : lead;
}
