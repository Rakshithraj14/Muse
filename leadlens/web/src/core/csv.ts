import type { Lead } from "@leadlens/shared";

const COLUMNS: ReadonlyArray<readonly [header: string, field: keyof Lead]> = [
  ["Name", "name"],
  ["Phone", "phone"],
  ["Email", "email"],
  ["Company", "company"],
  ["Website", "website"],
  ["Notes", "notes"],
  ["Created", "createdAt"],
];

export function leadsToCsv(leads: readonly Lead[]): string {
  const rows = [
    COLUMNS.map(([header]) => header),
    ...leads.map((lead) => COLUMNS.map(([, field]) => lead[field] ?? "")),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function csvCell(value: string): string {
  // Card text is untrusted: stop spreadsheets from running it as a formula.
  // Plain phone numbers such as "+91 98450 12345" are safe and stay unchanged.
  const isFormula = /^[=@\t\r]/.test(value) || (/^[+-]/.test(value) && !/^[+\d\s().-]+$/.test(value));
  const safe = isFormula ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
