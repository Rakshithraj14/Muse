import type { CrmFieldMappingMap, CrmLeadFieldKey, CrmProviderId, LeadStatus } from "./index";

export const CRM_PROVIDER_IDS: ReadonlyArray<CrmProviderId> = [
  "salesforce",
  "pipedrive",
  "hubspot",
  "zoho",
  "sheets",
];

export interface CrmProviderMeta {
  id: CrmProviderId;
  label: string;
  objectLabel: string;
  note: string;
}

export const CRM_PROVIDERS: ReadonlyArray<CrmProviderMeta> = [
  {
    id: "salesforce",
    label: "Salesforce",
    objectLabel: "Lead (REST v59)",
    note: "Leads are formatted as Salesforce expects them.",
  },
  {
    id: "pipedrive",
    label: "Pipedrive",
    objectLabel: "Lead / Person (v1)",
    note: "Leads are formatted as Pipedrive expects them.",
  },
  {
    id: "hubspot",
    label: "HubSpot",
    objectLabel: "Contact (v3)",
    note: "Leads are formatted as HubSpot contacts.",
  },
  {
    id: "zoho",
    label: "Zoho",
    objectLabel: "Lead (v2)",
    note: "Leads are formatted as Zoho leads.",
  },
  {
    id: "sheets",
    label: "Sheets",
    objectLabel: "Spreadsheet row",
    note: "Each lead becomes one row, in the order below.",
  },
];

export interface CrmFieldMeta {
  key: CrmLeadFieldKey;
  label: string;
  sample: string;
}

export const CRM_LEAD_FIELDS: ReadonlyArray<CrmFieldMeta> = [
  { key: "name", label: "Full name", sample: "Meera Nair" },
  { key: "firstName", label: "First name", sample: "Meera" },
  { key: "lastName", label: "Last name", sample: "Nair" },
  { key: "company", label: "Company", sample: "Northline Textiles" },
  { key: "phone", label: "Phone", sample: "+91 98450 12345" },
  { key: "email", label: "Email", sample: "meera@northline.in" },
  { key: "website", label: "Website", sample: "https://northline.in" },
  { key: "status", label: "Status", sample: "follow-up" },
  { key: "rating", label: "AI rating", sample: "hot" },
  { key: "eventName", label: "Event name", sample: "TexExpo Bengaluru" },
  { key: "notes", label: "Notes", sample: "Met at booth 14." },
  { key: "voiceContext", label: "Voice notes context", sample: "[Pricing] Wants Q1 pilot quote" },
  { key: "createdAt", label: "Created date", sample: "2027-01-01T09:30:00.000Z" },
];

export const FORBIDDEN_MAPPING_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf"]);

export const DEFAULT_CRM_FIELD_MAPPINGS: Record<CrmProviderId, CrmFieldMappingMap> = {
  salesforce: {
    firstName: "FirstName",
    lastName: "LastName",
    company: "Company",
    email: "Email",
    phone: "Phone",
    website: "Website",
    status: "Status",
    rating: "Rating",
    eventName: "LeadSource",
    notes: "Description",
    voiceContext: "Voice_Notes__c",
    createdAt: "Captured_At__c",
  },
  pipedrive: {
    name: "name",
    company: "org_name",
    email: "email",
    phone: "phone",
    website: "website",
    status: "label",
    rating: "lead_rating",
    eventName: "source_name",
    notes: "note",
    voiceContext: "voice_context",
    createdAt: "add_time",
  },
  hubspot: {
    firstName: "firstname",
    lastName: "lastname",
    email: "email",
    phone: "phone",
    company: "company",
    website: "website",
    status: "hs_lead_status",
    rating: "leadlens_rating",
    eventName: "lead_source_event",
    notes: "description",
    voiceContext: "voice_notes_context",
    createdAt: "captured_at",
  },
  zoho: {
    firstName: "First_Name",
    lastName: "Last_Name",
    email: "Email",
    phone: "Phone",
    company: "Company",
    website: "Website",
    status: "Lead_Status",
    rating: "Rating",
    eventName: "Lead_Source",
    notes: "Description",
    voiceContext: "Voice_Notes",
    createdAt: "Created_Time",
  },
  sheets: {
    createdAt: "Created",
    name: "Name",
    company: "Company",
    phone: "Phone",
    email: "Email",
    website: "Website",
    status: "Status",
    rating: "Rating",
    eventName: "Event",
    notes: "Notes",
    voiceContext: "Voice Notes",
  },
};

export function cloneDefaultCrmMapping(provider: CrmProviderId): CrmFieldMappingMap {
  return { ...DEFAULT_CRM_FIELD_MAPPINGS[provider] };
}

export function isSafeTargetFieldName(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return true;
  if (FORBIDDEN_MAPPING_KEYS.has(trimmed)) return false;
  return /^[a-zA-Z0-9_.\- ]{1,80}$/.test(trimmed);
}

export interface CrmMappableLead {
  id?: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  website: string;
  status: LeadStatus;
  eventName: string | null;
  notes: string;
  voiceContext: string;
  scoreRating?: "hot" | "warm" | "cold" | null;
  createdAt: string;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] ?? "",
    lastName: parts.slice(1).join(" "),
  };
}

/**
 * Extracts raw normalized string values for every mappable LeadLens field.
 * Ensures Salesforce / Zoho required fallback fields remain clean when blank.
 */
export function crmSourceValues(lead: CrmMappableLead, provider: CrmProviderId): Record<CrmLeadFieldKey, string> {
  const { firstName, lastName } = splitName(lead.name);
  const safeLastName =
    provider === "salesforce" || provider === "zoho"
      ? lastName || lead.company || "Unknown"
      : lastName;
  const safeCompany =
    provider === "salesforce" || provider === "zoho"
      ? lead.company || "Unknown"
      : lead.company;
  const sourceLabel = lead.eventName
    ? provider === "zoho" || provider === "salesforce"
      ? `LeadLens: ${lead.eventName}`
      : lead.eventName
    : provider === "zoho" || provider === "salesforce"
      ? "LeadLens"
      : "";
  const ratingValue =
    lead.scoreRating
      ? provider === "salesforce" || provider === "zoho"
        ? lead.scoreRating.charAt(0).toUpperCase() + lead.scoreRating.slice(1)
        : lead.scoreRating
      : "";

  return {
    name: lead.name.trim(),
    firstName,
    lastName: safeLastName,
    company: safeCompany,
    phone: lead.phone.trim(),
    email: lead.email.trim(),
    website: lead.website.trim(),
    status: lead.status,
    rating: ratingValue,
    eventName: sourceLabel,
    notes: provider === "hubspot" && lead.eventName && lead.notes.trim()
      ? `[${lead.eventName}] ${lead.notes.trim()}`
      : lead.notes.trim(),
    voiceContext: lead.voiceContext.trim(),
    createdAt: lead.createdAt,
  };
}

/**
 * Applies a field mapping to a lead record. Empty or unsafe target names are safely skipped.
 */
export function applyCrmFieldMapping(
  provider: CrmProviderId,
  mapping: CrmFieldMappingMap | null | undefined,
  lead: CrmMappableLead,
): Record<string, string> {
  const effective = mapping && Object.keys(mapping).length > 0 ? mapping : DEFAULT_CRM_FIELD_MAPPINGS[provider];
  const values = crmSourceValues(lead, provider);
  const out = Object.create(null) as Record<string, string>;
  // CRMs do not tell "Org" from "org", so the first spelling counts for both.
  const spelling = new Map<string, string>();

  for (const field of CRM_LEAD_FIELDS) {
    const rawTarget = effective[field.key];
    if (typeof rawTarget !== "string") continue;
    const typed = rawTarget.trim();
    if (!typed || !isSafeTargetFieldName(typed)) continue;
    const target = spelling.get(typed.toLowerCase()) ?? typed;
    spelling.set(typed.toLowerCase(), target);
    const value = values[field.key];
    if (target in out && out[target]) {
      out[target] = value ? `${out[target]} | ${value}` : out[target];
    } else {
      out[target] = value;
    }
  }

  // Ensure a clean prototype so JSON serialization and React inspection behave predictably.
  return { ...out };
}

/** Detects target column names mapped by more than one LeadLens field. */
export function findDuplicateMappingTargets(mapping: CrmFieldMappingMap): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const field of CRM_LEAD_FIELDS) {
    const target = mapping[field.key]?.trim();
    if (!target) continue;
    const key = target.toLowerCase();
    if (seen.has(key)) duplicates.add(target);
    else seen.add(key);
  }
  return [...duplicates];
}

export function isCrmMappingCustom(provider: CrmProviderId, mapping: CrmFieldMappingMap): boolean {
  const defaults = DEFAULT_CRM_FIELD_MAPPINGS[provider];
  return CRM_LEAD_FIELDS.some((field) => (mapping[field.key]?.trim() ?? "") !== (defaults[field.key]?.trim() ?? ""));
}
