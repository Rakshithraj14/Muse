import type { Lead, LeadStatus } from "@leadlens/shared";
import { combineLead } from "./duplicates";
import type { ParsedImportFile } from "./import-file";
import { cleanFields, hasContactField, type LeadFields } from "./lead-fields";
import { DEFAULT_STATUS, STATUSES } from "./lead-status";
import { samePhone } from "./phone";

export type ImportColumnTarget =
  | "ignore"
  | "name"
  | "firstName"
  | "lastName"
  | "phone"
  | "email"
  | "company"
  | "website"
  | "notes"
  | "status";

export type DuplicateMode = "skip" | "update";

export const IMPORT_COLUMN_OPTIONS: ReadonlyArray<{ value: ImportColumnTarget; label: string }> = [
  { value: "ignore", label: "Skip column" },
  { value: "name", label: "Full name" },
  { value: "firstName", label: "First name" },
  { value: "lastName", label: "Last name" },
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
  { value: "company", label: "Company" },
  { value: "website", label: "Website" },
  { value: "notes", label: "Notes" },
  { value: "status", label: "Status" },
];

export const CONTACT_TARGETS: ReadonlySet<ImportColumnTarget> = new Set([
  "name",
  "firstName",
  "lastName",
  "phone",
  "email",
  "company",
  "website",
]);

/** Matches API schema limits in @leadlens/shared/schemas so imported rows sync cleanly. */
const MAX_FIELD_LEN = {
  name: 500,
  phone: 500,
  email: 500,
  company: 500,
  website: 2000,
  notes: 10_000,
} as const;

const HEADER_RULES: ReadonlyArray<{ target: Exclude<ImportColumnTarget, "ignore">; patterns: RegExp[] }> = [
  { target: "email", patterns: [/^e[\s_-]*mail/i, /\bemail\b/i, /\bwork[\s_-]*mail/i, /\bcontact[\s_-]*mail/i] },
  { target: "phone", patterns: [/^phone/i, /^mobile/i, /^cell/i, /^tel(?:ephone)?/i, /\bwhatsapp\b/i, /\bcontact[\s_-]*(?:no|num|number)/i, /\bph\b/i] },
  { target: "firstName", patterns: [/^first[\s_-]*name/i, /^given[\s_-]*name/i, /^fname$/i] },
  { target: "lastName", patterns: [/^last[\s_-]*name/i, /^sur[\s_-]*name/i, /^family[\s_-]*name/i, /^lname$/i] },
  { target: "name", patterns: [/^full[\s_-]*name/i, /^contact[\s_-]*name/i, /^lead[\s_-]*name/i, /^person/i, /^name$/i, /^attendee/i] },
  { target: "company", patterns: [/^company/i, /^org(?:ani[sz]ation)?/i, /^business/i, /^account/i, /^firm/i, /^employer/i] },
  { target: "website", patterns: [/\bweb(?:site)?\b/i, /\burl\b/i, /^site$/i, /\bdomain\b/i, /\bhomepage\b/i, /\blink\b/i] },
  { target: "notes", patterns: [/^note/i, /^comment/i, /^remark/i, /^desc(?:ription)?/i, /^message/i, /^context/i, /^summary/i] },
  { target: "status", patterns: [/^status$/i, /^stage$/i, /^lead[\s_-]*status/i, /^follow[\s_-]*up/i] },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const WEBSITE_RE = /^((https?:\/\/)?[^\s/:@?#\\]+\.[^\s/:@?#\\]+(:\d+)?([/?#]\S*)?)$/i;

/**
 * Automatically maps source column headers to LeadLens fields using header aliases
 * first, then sampling column values for unambiguous email/phone/URL patterns.
 */
export function detectColumnMapping(headers: readonly string[], rows: readonly string[][]): ImportColumnTarget[] {
  const mapping: ImportColumnTarget[] = headers.map(() => "ignore");
  const used = new Set<ImportColumnTarget>();

  // Pass 1: exact/pattern header matching
  headers.forEach((rawHeader, index) => {
    const header = rawHeader.trim().replace(/[*:]+$/g, "").trim();
    if (!header) return;
    for (const rule of HEADER_RULES) {
      if (used.has(rule.target)) continue;
      // Don't map "Company Website" to "company"
      if (rule.target === "company" && /\b(url|web|site|domain|link)\b/i.test(header)) continue;
      if (rule.target === "name" && /\b(company|org|business|event|first|last|file|user)\b/i.test(header)) continue;
      if (rule.patterns.some((re) => re.test(header))) {
        mapping[index] = rule.target;
        used.add(rule.target);
        break;
      }
    }
  });

  // Pass 2: sample values for still-unmapped columns (email, website, phone)
  const sample = rows.slice(0, 25);
  headers.forEach((_header, index) => {
    if (mapping[index] !== "ignore") return;
    const values = sample.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    if (values.length === 0) return;

    if (!used.has("email") && matchRatio(values, (v) => EMAIL_RE.test(v)) >= 0.6) {
      mapping[index] = "email";
      used.add("email");
    } else if (!used.has("website") && matchRatio(values, isLikelyUrl) >= 0.6) {
      mapping[index] = "website";
      used.add("website");
    } else if (!used.has("phone") && matchRatio(values, isLikelyPhone) >= 0.6) {
      mapping[index] = "phone";
      used.add("phone");
    }
  });

  return mapping;
}

function matchRatio(values: string[], test: (value: string) => boolean): number {
  let matched = 0;
  for (const value of values) {
    if (test(value)) matched++;
  }
  return matched / values.length;
}

function isLikelyUrl(value: string): boolean {
  if (EMAIL_RE.test(value)) return false;
  if (/^https?:\/\//i.test(value)) return WEBSITE_RE.test(value);
  return /^www\./i.test(value) && WEBSITE_RE.test(value);
}

function isLikelyPhone(value: string): boolean {
  if (/[a-zA-Z]/.test(value.replace(/\bext\.?\s*\d+$/i, ""))) return false;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^[+\d\s().-]+$/.test(value);
}

/** True when at least one contact column (name, firstName, lastName, phone, email, company, website) is mapped. */
export function hasMappedContactColumn(mapping: readonly ImportColumnTarget[]): boolean {
  return mapping.some((target) => CONTACT_TARGETS.has(target));
}

export function normalizeImportedStatus(raw: string): LeadStatus | null {
  const value = raw.trim().toLowerCase();
  if (!value) return DEFAULT_STATUS;
  if ((STATUSES as readonly string[]).includes(value)) return value as LeadStatus;
  if (/^(needs?\s*follow[\s-]*up|new|open|pending|to[\s-]*contact|warm|hot|cold)$/.test(value)) {
    return "follow-up";
  }
  if (/^(followed[\s-]*up|contacted|sent|emailed|called|in[\s-]*progress)$/.test(value)) {
    return "contacted";
  }
  if (/^(connected|replied|won|qualified|converted|meeting|booked)$/.test(value)) {
    return "connected";
  }
  return null;
}

export type PlannedRowStatus = "new" | "update" | "skip" | "invalid";

export interface PlannedImportRow {
  /** 1-based spreadsheet row number (row 1 is header, first data row is 2). */
  rowNumber: number;
  fields: LeadFields;
  status: PlannedRowStatus;
  reasons: string[];
  warnings: string[];
  /** Existing saved lead id when matched in storage. */
  duplicateOfId: string | null;
  /** Earlier row number in the same file when matched in-file. */
  duplicateOfRow: number | null;
  matchedBy: Array<"phone" | "email">;
  /** Resolved fields when updating an existing saved lead. */
  combinedFields: LeadFields | null;
}

export interface ImportPlan {
  rows: PlannedImportRow[];
  hasContactColumn: boolean;
  counts: {
    total: number;
    new: number;
    update: number;
    skip: number;
    invalid: number;
    duplicates: number;
    /** Leads that will actually be written (new + update). */
    importable: number;
  };
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function mapRowToFields(row: readonly string[], mapping: readonly ImportColumnTarget[], eventId: string | null): {
  fields: LeadFields;
  rawStatus: string;
} {
  let name = "";
  let firstName = "";
  let lastName = "";
  let phone = "";
  let email = "";
  let company = "";
  let website = "";
  const noteParts: string[] = [];
  let rawStatus = "";

  mapping.forEach((target, index) => {
    const value = (row[index] ?? "").trim();
    if (!value || target === "ignore") return;
    switch (target) {
      case "name":
        if (!name) name = value;
        break;
      case "firstName":
        if (!firstName) firstName = value;
        break;
      case "lastName":
        if (!lastName) lastName = value;
        break;
      case "phone":
        if (!phone) phone = value;
        break;
      case "email":
        if (!email) email = value;
        break;
      case "company":
        if (!company) company = value;
        break;
      case "website":
        if (!website) website = value;
        break;
      case "notes":
        noteParts.push(value);
        break;
      case "status":
        if (!rawStatus) rawStatus = value;
        break;
    }
  });

  const combinedName = name || [firstName, lastName].filter(Boolean).join(" ");
  return {
    fields: cleanFields({
      name: combinedName,
      phone,
      email,
      company,
      website,
      notes: noteParts.join("\n"),
      status: DEFAULT_STATUS,
      eventId,
    }),
    rawStatus,
  };
}

/**
 * Validates every row, flags invalid rows, detects duplicates against existing leads
 * AND earlier rows in the same file, and applies the chosen skip/update strategy.
 */
export function buildImportPlan(
  parsed: Pick<ParsedImportFile, "rows">,
  mapping: readonly ImportColumnTarget[],
  existingLeads: readonly Lead[],
  duplicateMode: DuplicateMode,
  eventId: string | null = null,
): ImportPlan {
  const hasContactColumn = hasMappedContactColumn(mapping);
  const rows: PlannedImportRow[] = [];

  // Track accepted rows within this import so duplicates inside the file are also caught.
  interface AcceptedRef {
    rowNumber: number;
    savedLeadId: string | null;
    fields: LeadFields;
    planIndex: number;
  }
  const accepted: AcceptedRef[] = [];
  // Tracks existing leads already queued for update so multiple file rows matching the same
  // saved lead merge cumulatively instead of overwriting each other.
  const updatedByLeadId = new Map<string, { planIndex: number; lead: Lead; combined: LeadFields }>();

  parsed.rows.forEach((rawRow, idx) => {
    const rowNumber = idx + 2;
    const { fields: mapped, rawStatus } = mapRowToFields(rawRow, mapping, eventId);
    const reasons: string[] = [];
    const warnings: string[] = [];

    if (!hasContactField(mapped)) {
      reasons.push("Missing contact details");
    }

    if (mapped.email && !EMAIL_RE.test(mapped.email)) {
      reasons.push("Invalid email address");
    }

    if (mapped.phone) {
      const digits = mapped.phone.replace(/\D/g, "");
      if (digits.length < 5) {
        reasons.push("Phone number is too short");
      } else if (/[a-zA-Z]/.test(mapped.phone.replace(/\bext\.?\s*\d+$/i, ""))) {
        warnings.push("Phone contains letters");
      }
    }

    if (mapped.website && !WEBSITE_RE.test(mapped.website)) {
      reasons.push("Invalid website URL");
    }

    const parsedStatus = normalizeImportedStatus(rawStatus);
    if (parsedStatus === null) {
      warnings.push(`Unknown status "${rawStatus}", using Needs follow-up`);
      mapped.status = DEFAULT_STATUS;
    } else {
      mapped.status = parsedStatus;
    }

    for (const [key, limit] of Object.entries(MAX_FIELD_LEN) as Array<[keyof typeof MAX_FIELD_LEN, number]>) {
      if (mapped[key].length > limit) {
        reasons.push(`${key[0]!.toUpperCase()}${key.slice(1)} exceeds ${limit} characters`);
      }
    }

    if (reasons.length > 0) {
      rows.push({
        rowNumber,
        fields: mapped,
        status: "invalid",
        reasons,
        warnings,
        duplicateOfId: null,
        duplicateOfRow: null,
        matchedBy: [],
        combinedFields: null,
      });
      return;
    }

    // Match against existing saved leads first
    let matchedLead: Lead | null = null;
    let matchedBy: Array<"phone" | "email"> = [];
    const normEmail = normalizeEmail(mapped.email);
    for (const lead of existingLeads) {
      const hits: Array<"phone" | "email"> = [];
      if (mapped.phone && samePhone(lead.phone, mapped.phone)) hits.push("phone");
      if (normEmail && normalizeEmail(lead.email) === normEmail) hits.push("email");
      if (hits.length > 0) {
        matchedLead = lead;
        matchedBy = hits;
        break;
      }
    }

    if (matchedLead) {
      if (duplicateMode === "skip") {
        rows.push({
          rowNumber,
          fields: mapped,
          status: "skip",
          reasons: [`Duplicate of existing lead (${matchedBy.join(" & ")})`],
          warnings,
          duplicateOfId: matchedLead.id,
          duplicateOfRow: null,
          matchedBy,
          combinedFields: null,
        });
      } else {
        const prior = updatedByLeadId.get(matchedLead.id);
        if (prior) {
          const base: Lead = { ...prior.lead, ...prior.combined };
          const merged = combineLead(base, mapped);
          prior.combined = merged;
          rows[prior.planIndex]!.combinedFields = merged;
          rows.push({
            rowNumber,
            fields: mapped,
            status: "skip",
            reasons: [`Merged into update for existing lead (${matchedBy.join(" & ")})`],
            warnings,
            duplicateOfId: matchedLead.id,
            duplicateOfRow: rows[prior.planIndex]!.rowNumber,
            matchedBy,
            combinedFields: null,
          });
        } else {
          const combinedFields = combineLead(matchedLead, mapped);
          const planIndex = rows.length;
          updatedByLeadId.set(matchedLead.id, { planIndex, lead: matchedLead, combined: combinedFields });
          rows.push({
            rowNumber,
            fields: mapped,
            status: "update",
            reasons: [`Updates existing lead (${matchedBy.join(" & ")})`],
            warnings,
            duplicateOfId: matchedLead.id,
            duplicateOfRow: null,
            matchedBy,
            combinedFields,
          });
        }
      }
      return;
    }

    // Match against earlier valid rows in the same file
    let matchedInFile: AcceptedRef | null = null;
    for (const ref of accepted) {
      const hits: Array<"phone" | "email"> = [];
      if (mapped.phone && samePhone(ref.fields.phone, mapped.phone)) hits.push("phone");
      if (normEmail && normalizeEmail(ref.fields.email) === normEmail) hits.push("email");
      if (hits.length > 0) {
        matchedInFile = ref;
        matchedBy = hits;
        break;
      }
    }

    if (matchedInFile) {
      if (duplicateMode === "update") {
        // Merge into the earlier new row so one combined lead is inserted.
        const targetRow = rows[matchedInFile.planIndex]!;
        const fakeSaved = {
          ...targetRow.fields,
          id: "",
          createdAt: "",
          updatedAt: "",
          workspaceId: null,
          scannedBy: null,
        };
        targetRow.fields = combineLead(fakeSaved, mapped);
        matchedInFile.fields = targetRow.fields;
      }
      rows.push({
        rowNumber,
        fields: mapped,
        status: "skip",
        reasons: [
          duplicateMode === "update"
            ? `Merged into row ${matchedInFile.rowNumber} (${matchedBy.join(" & ")})`
            : `Duplicate of row ${matchedInFile.rowNumber} (${matchedBy.join(" & ")})`,
        ],
        warnings,
        duplicateOfId: null,
        duplicateOfRow: matchedInFile.rowNumber,
        matchedBy,
        combinedFields: null,
      });
      return;
    }

    const planIndex = rows.length;
    rows.push({
      rowNumber,
      fields: mapped,
      status: "new",
      reasons: [],
      warnings,
      duplicateOfId: null,
      duplicateOfRow: null,
      matchedBy: [],
      combinedFields: null,
    });
    accepted.push({ rowNumber, savedLeadId: null, fields: mapped, planIndex });
  });

  const counts = {
    total: rows.length,
    new: 0,
    update: 0,
    skip: 0,
    invalid: 0,
    duplicates: 0,
    importable: 0,
  };
  for (const row of rows) {
    counts[row.status]++;
    if (row.duplicateOfId !== null || row.duplicateOfRow !== null) counts.duplicates++;
  }
  counts.importable = counts.new + counts.update;

  return { rows, hasContactColumn, counts };
}
