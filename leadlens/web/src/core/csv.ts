import type { Lead, LeadEvent, WorkspaceLead } from "@leadlens/shared";
import { formatVoiceNotesContext } from "@leadlens/shared/messages";
import { STATUS_LABELS } from "./lead-status";

const HEADER = [
  "Name",
  "Phone",
  "Email",
  "Company",
  "Website",
  "Notes",
  "Status",
  "Event",
  "Created",
];

const MAX_EVENT_SLUG_LENGTH = 60;

/** Returns leads belonging to an event, matching computeLocalAnalytics grouping for null ("No event"). */
export function leadsForEvent(
  leads: readonly Lead[],
  events: readonly LeadEvent[],
  eventId: string | null,
): Lead[] {
  const eventIds = new Set(events.map((event) => event.id));
  if (eventId === null) {
    return leads.filter((lead) => !lead.eventId || !eventIds.has(lead.eventId));
  }
  if (!eventIds.has(eventId)) return [];
  return leads.filter((lead) => lead.eventId === eventId);
}

/** Safe lowercase ASCII slug for event export filenames. */
export function eventSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_EVENT_SLUG_LENGTH)
    .replace(/-+$/g, "");
  return slug || "event";
}

export function eventCsvFileName(eventId: string | null, eventName: string): string {
  if (eventId === null) return "leadlens-no-event.csv";
  return `leadlens-${eventSlug(eventName)}.csv`;
}

export function leadsToCsv(leads: readonly Lead[], events: readonly LeadEvent[]): string {
  const eventNames = new Map(events.map(({ id, name }) => [id, name]));
  const rows = leads.map((lead) => {
    const voiceContext = formatVoiceNotesContext(lead.voiceNotes, 1000);
    const notesCell = [lead.notes, voiceContext ? `Voice notes: ${voiceContext}` : ""]
      .filter(Boolean)
      .join("\n");
    return [
      lead.name,
      lead.phone,
      lead.email,
      lead.company,
      lead.website,
      notesCell,
      STATUS_LABELS[lead.status],
      eventNames.get(lead.eventId ?? "") ?? "",
      lead.createdAt,
    ];
  });
  return toCsv([HEADER, ...rows]);
}

/** Leads of a team, with who scanned them. Events and people come by name, as they belong to teammates. */
export function teamLeadsToCsv(leads: readonly WorkspaceLead[]): string {
  const rows = leads.map((lead) => [
    lead.name,
    lead.phone,
    lead.email,
    lead.company,
    lead.website,
    lead.notes,
    STATUS_LABELS[lead.status],
    lead.eventName ?? "",
    lead.scannedByName,
    lead.createdAt,
  ]);
  return toCsv([[...HEADER.slice(0, -1), "Scanned by", "Created"], ...rows]);
}

const toCsv = (rows: string[][]) => rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

function csvCell(value: string): string {
  // Card text is untrusted: stop spreadsheets from running it as a formula. That includes phone
  // numbers: "+1-415-555-0132" would be calculated, and "+919845012345" would lose its plus.
  // Digit groups with only spaces between them, such as "+91 98450 12345", are read as text.
  const isFormula = /^[=@\t\r+-]/.test(value) && !/^\+\d+(?: \d+)+$/.test(value);
  const safe = isFormula ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
