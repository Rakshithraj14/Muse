import type { CrmFieldMappingMap, CrmProviderId, CrmPushResult, LeadStatus } from "@leadlens/shared";
import { applyCrmFieldMapping, isCrmMappingCustom } from "@leadlens/shared/crm";

export interface CrmLeadRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  company: string;
  website: string;
  notes: string;
  status: LeadStatus;
  eventName: string | null;
  createdAt: string;
  scoreRating?: "hot" | "warm" | "cold" | null;
  voiceContext?: string;
}

export interface CrmAdapter {
  readonly provider: CrmProviderId;
  readonly mode: "mock" | "live";
  push(leads: CrmLeadRecord[], mapping?: CrmFieldMappingMap | null): Promise<CrmPushResult>;
}

/** Shapes a LeadLens lead into a HubSpot Contacts v3 properties object. */
export function toHubSpotContact(lead: CrmLeadRecord): Record<string, string> {
  const parts = lead.name.trim().split(/\s+/).filter(Boolean);
  return {
    firstname: parts[0] ?? "",
    lastname: parts.slice(1).join(" "),
    email: lead.email,
    phone: lead.phone,
    company: lead.company,
    website: lead.website,
    hs_lead_status: lead.status,
    description: lead.eventName ? `[${lead.eventName}] ${lead.notes}`.trim() : lead.notes,
  };
}

/** Shapes a LeadLens lead into a Zoho CRM Leads v2 record. */
export function toZohoLead(lead: CrmLeadRecord): Record<string, string> {
  const parts = lead.name.trim().split(/\s+/).filter(Boolean);
  return {
    First_Name: parts[0] ?? "",
    Last_Name: parts.slice(1).join(" ") || lead.company || "Unknown",
    Email: lead.email,
    Phone: lead.phone,
    Company: lead.company || "Unknown",
    Website: lead.website,
    Lead_Source: lead.eventName ? `LeadLens: ${lead.eventName}` : "LeadLens",
    Lead_Status: lead.status,
    Description: lead.notes,
  };
}

/** Shapes a LeadLens lead into a Salesforce Lead sObject (REST v59). */
export function toSalesforceLead(lead: CrmLeadRecord): Record<string, string> {
  const parts = lead.name.trim().split(/\s+/).filter(Boolean);
  const voice = lead.voiceContext?.trim() ?? "";
  return {
    FirstName: parts[0] ?? "",
    LastName: parts.slice(1).join(" ") || lead.company || "Unknown",
    Company: lead.company || "Unknown",
    Email: lead.email,
    Phone: lead.phone,
    Website: lead.website,
    Status: lead.status,
    Rating: lead.scoreRating
      ? lead.scoreRating.charAt(0).toUpperCase() + lead.scoreRating.slice(1)
      : "",
    LeadSource: lead.eventName ? `LeadLens: ${lead.eventName}` : "LeadLens",
    Description: lead.notes,
    ...(voice ? { Voice_Notes__c: voice } : {}),
  };
}

/** Shapes a LeadLens lead into a Pipedrive Lead / Person payload (REST v1). */
export function toPipedriveRecord(lead: CrmLeadRecord): Record<string, string> {
  const voice = lead.voiceContext?.trim() ?? "";
  return {
    name: lead.name.trim() || lead.company || "Unnamed Lead",
    org_name: lead.company,
    email: lead.email,
    phone: lead.phone,
    website: lead.website,
    label: lead.status,
    lead_rating: lead.scoreRating ?? "",
    source_name: lead.eventName ?? "",
    note: lead.notes,
    ...(voice ? { voice_context: voice } : {}),
  };
}

/** Shapes a LeadLens lead into a Google Sheets row array. */
export function toSheetRow(lead: CrmLeadRecord): string[] {
  return [
    lead.createdAt,
    lead.name,
    lead.company,
    lead.phone,
    lead.email,
    lead.website,
    lead.status,
    lead.eventName ?? "",
    lead.notes,
  ];
}

export class MockCrmAdapter implements CrmAdapter {
  readonly mode = "mock" as const;
  readonly pushedPayloads: unknown[] = [];
  failure: Error | null = null;

  constructor(
    readonly provider: CrmProviderId,
    private readonly format: (lead: CrmLeadRecord) => unknown,
  ) {}

  async push(leads: CrmLeadRecord[], mapping?: CrmFieldMappingMap | null): Promise<CrmPushResult> {
    if (this.failure) throw this.failure;
    const mappingApplied = Boolean(mapping && isCrmMappingCustom(this.provider, mapping));
    const records: CrmPushResult["records"] = [];
    let preview: unknown = undefined;

    for (const lead of leads) {
      if (!lead.name && !lead.email && !lead.phone && !lead.company) {
        records.push({ leadId: lead.id, externalId: "", status: "skipped" });
        continue;
      }
      // What the mapping screen previews must be what is sent, also with the default mapping.
      const mapped = mapping
        ? applyCrmFieldMapping(this.provider, mapping, {
            id: lead.id,
            name: lead.name,
            company: lead.company,
            phone: lead.phone,
            email: lead.email,
            website: lead.website,
            status: lead.status,
            eventName: lead.eventName,
            notes: lead.notes,
            voiceContext: lead.voiceContext ?? "",
            scoreRating: lead.scoreRating ?? null,
            createdAt: lead.createdAt,
          })
        : null;
      const payload = !mapped ? this.format(lead) : this.provider === "sheets" ? Object.values(mapped) : mapped;
      if (preview === undefined) preview = payload;
      this.pushedPayloads.push(payload);
      records.push({
        leadId: lead.id,
        externalId: `${this.provider}-mock-${lead.id.slice(0, 8)}`,
        status: "created",
      });
    }
    const pushed = records.filter((r) => r.status !== "skipped").length;
    return {
      provider: this.provider,
      pushed,
      skipped: records.length - pushed,
      mode: this.mode,
      mappingApplied,
      ...(preview !== undefined ? { preview } : {}),
      records,
    };
  }
}

function defaultAdapters(): Record<CrmProviderId, CrmAdapter> {
  return {
    hubspot: new MockCrmAdapter("hubspot", toHubSpotContact),
    zoho: new MockCrmAdapter("zoho", toZohoLead),
    sheets: new MockCrmAdapter("sheets", toSheetRow),
    salesforce: new MockCrmAdapter("salesforce", toSalesforceLead),
    pipedrive: new MockCrmAdapter("pipedrive", toPipedriveRecord),
  };
}

let overrides: Partial<Record<CrmProviderId, CrmAdapter>> = {};

export function setCrmAdapter(provider: CrmProviderId, adapter: CrmAdapter | null): void {
  if (adapter) overrides[provider] = adapter;
  else delete overrides[provider];
}

export function clearCrmAdapterOverrides(): void {
  overrides = {};
}

export function getCrmAdapter(provider: CrmProviderId): CrmAdapter {
  return overrides[provider] ?? defaultAdapters()[provider];
}
