import type { CrmProviderId, CrmPushResult, LeadStatus } from "@leadlens/shared";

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
}

export interface CrmAdapter {
  readonly provider: CrmProviderId;
  readonly mode: "mock" | "live";
  push(leads: CrmLeadRecord[]): Promise<CrmPushResult>;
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

  async push(leads: CrmLeadRecord[]): Promise<CrmPushResult> {
    if (this.failure) throw this.failure;
    const records: CrmPushResult["records"] = [];
    for (const lead of leads) {
      if (!lead.name && !lead.email && !lead.phone && !lead.company) {
        records.push({ leadId: lead.id, externalId: "", status: "skipped" });
        continue;
      }
      this.pushedPayloads.push(this.format(lead));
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
      records,
    };
  }
}

function defaultAdapters(): Record<CrmProviderId, CrmAdapter> {
  return {
    hubspot: new MockCrmAdapter("hubspot", toHubSpotContact),
    zoho: new MockCrmAdapter("zoho", toZohoLead),
    sheets: new MockCrmAdapter("sheets", toSheetRow),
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
