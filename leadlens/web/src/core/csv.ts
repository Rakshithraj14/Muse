import type { Lead, LeadEvent } from "@leadlens/shared";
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

export function leadsToCsv(leads: readonly Lead[], events: readonly LeadEvent[]): string {
  const eventNames = new Map(events.map(({ id, name }) => [id, name]));
  const rows = leads.map((lead) => [
    lead.name,
    lead.phone,
    lead.email,
    lead.company,
    lead.website,
    lead.notes,
    STATUS_LABELS[lead.status],
    eventNames.get(lead.eventId ?? "") ?? "",
    lead.createdAt,
  ]);
  return [HEADER, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function csvCell(value: string): string {
  // Card text is untrusted: stop spreadsheets from running it as a formula. That includes phone
  // numbers: "+1-415-555-0132" would be calculated, and "+919845012345" would lose its plus.
  // Digit groups with only spaces between them, such as "+91 98450 12345", are read as text.
  const isFormula = /^[=@\t\r+-]/.test(value) && !/^\+\d+(?: \d+)+$/.test(value);
  const safe = isFormula ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
