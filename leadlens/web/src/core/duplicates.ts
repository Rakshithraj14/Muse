import type { ContactFields, Lead } from "@leadlens/shared";
import { MAX_VOICE_NOTES_PER_LEAD } from "@leadlens/shared/schemas";
import { cleanFields, CONTACT_KEYS, type LeadFields } from "./lead-fields";
import { DEFAULT_STATUS } from "./lead-status";
import { samePhone } from "./phone";

export interface Duplicate {
  lead: Lead;
  /** What both have in common. */
  matches: ReadonlyArray<"phone" | "email">;
}

function sameEmail(left: string, right: string): boolean {
  const email = left.trim().toLowerCase();
  return email !== "" && email === right.trim().toLowerCase();
}

/**
 * Saved leads with the same phone or email. When a saved lead is being edited, pass it as
 * `editing`: only a phone or email that was changed counts, so a lead that was knowingly
 * kept apart does not warn on every edit.
 */
export function findDuplicates(
  leads: readonly Lead[],
  { phone, email }: Pick<ContactFields, "phone" | "email">,
  editing?: Lead,
): Duplicate[] {
  const checkPhone = !editing || !samePhone(editing.phone, phone);
  const checkEmail = !editing || !sameEmail(editing.email, email);
  return leads.flatMap((lead) => {
    if (lead.id === editing?.id) return [];
    const matches: Array<"phone" | "email"> = [];
    if (checkPhone && samePhone(lead.phone, phone)) matches.push("phone");
    if (checkEmail && sameEmail(lead.email, email)) matches.push("email");
    return matches.length > 0 ? [{ lead, matches }] : [];
  });
}

/**
 * The fields of a saved lead after adding newer details. Newer contact details win, blanks
 * never erase anything, and both notes are kept.
 */
export function combineLead(saved: Lead, incoming: LeadFields): LeadFields {
  const newer = cleanFields(incoming);
  const combined = cleanFields(saved);
  for (const key of CONTACT_KEYS) {
    // The same number written another way is not news, and may lack the country code.
    if (key === "phone" && samePhone(saved.phone, newer.phone)) continue;
    if (key === "email" && sameEmail(saved.email, newer.email)) continue;
    if (newer[key]) combined[key] = newer[key];
  }
  // Whole lines only: "Send pricing" is news next to "Send pricing by Friday".
  if (!`\n${combined.notes}\n`.includes(`\n${newer.notes}\n`)) {
    combined.notes = [combined.notes, newer.notes].filter(Boolean).join("\n");
  }
  // Merge timestamped voice notes without duplicating by id or identical text+timestamp.
  const mergedVoice = [...(combined.voiceNotes ?? [])];
  const seenIds = new Set(mergedVoice.map((n) => n.id));
  const seenKeys = new Set(mergedVoice.map((n) => `${n.text.toLowerCase()}@@${n.createdAt}`));
  for (const note of newer.voiceNotes ?? []) {
    const key = `${note.text.toLowerCase()}@@${note.createdAt}`;
    if (!seenIds.has(note.id) && !seenKeys.has(key)) {
      mergedVoice.push(note);
      seenIds.add(note.id);
      seenKeys.add(key);
    }
  }
  mergedVoice.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  combined.voiceNotes = mergedVoice.length > 0 ? mergedVoice.slice(-MAX_VOICE_NOTES_PER_LEAD) : null;
  // The default was probably not chosen, so it does not undo progress.
  if (newer.status !== DEFAULT_STATUS) combined.status = newer.status;
  combined.eventId = newer.eventId ?? combined.eventId;
  combined.isFavorite = Boolean(combined.isFavorite || newer.isFavorite);
  // Combining fresh details into a contact keeps an active lead active.
  combined.archivedAt = combined.archivedAt && newer.archivedAt ? combined.archivedAt : null;
  return combined;
}
