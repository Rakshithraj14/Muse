import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCrmAdapterOverrides,
  MockCrmAdapter,
  setCrmAdapter,
  toHubSpotContact,
  toSheetRow,
  toZohoLead,
} from "../src/integrations/crm";
import { extractCompanyDomain, setEnrichmentProvider } from "../src/integrations/enrichment";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

afterEach(() => {
  clearCrmAdapterOverrides();
  setEnrichmentProvider(null);
});

describe("enrichment stub interface", () => {
  it("extracts corporate domains and ignores free email providers", () => {
    expect(extractCompanyDomain({ website: "https://www.northline.example/about" })).toBe("northline.example");
    expect(extractCompanyDomain({ email: "meera@northline.example" })).toBe("northline.example");
    expect(extractCompanyDomain({ email: "someone@gmail.com" })).toBeNull();
    expect(extractCompanyDomain({ website: "not a url", email: "dev@acme.io" })).toBe("acme.io");
  });

  it("returns stub enrichment without fabricating fake fields", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const res = await user.send("POST", "/integrations/enrich", { email: "asha@rao-textiles.example" });
    expect(res.status).toBe(200);
    expect(res.body.enrichment).toEqual({
      domain: "rao-textiles.example",
      companyName: "Rao Textiles",
      industry: null,
      sizeRange: null,
      location: null,
      summary: null,
      source: "stub",
    });
  });

  it("returns 503 when an enrichment provider throws", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    setEnrichmentProvider({
      name: "broken",
      enrich: async () => {
        throw new Error("Upstream timeout");
      },
    });
    const res = await user.send("POST", "/integrations/enrich", { company: "Acme" });
    expect(res.status).toBe(503);
    consoleError.mockRestore();
  });
});

describe("CRM push adapters (HubSpot / Zoho / Sheets, mocked)", () => {
  it("formats and pushes leads in mock mode and skips missing/deleted leads", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const eventId = idOf(60);
    const leadId = idOf(61);
    const missingId = idOf(62);
    await user.send("POST", "/events", eventInput(eventId, { name: "Expo" }));
    await user.send("POST", "/leads", leadInput(leadId, { eventId }));

    for (const provider of ["hubspot", "zoho", "sheets"] as const) {
      const res = await user.send("POST", "/integrations/crm/push", {
        provider,
        leadIds: [leadId, missingId, leadId],
      });
      expect(res.status).toBe(200);
      expect(res.body.result.provider).toBe(provider);
      expect(res.body.result.mode).toBe("mock");
      expect(res.body.result.pushed).toBe(1);
      expect(res.body.result.skipped).toBe(1);
    }

    const record = {
      id: leadId,
      name: "Asha Rao",
      phone: "+91 98450 12345",
      email: "asha@example.com",
      company: "Rao Textiles",
      website: "rao.example",
      notes: "Interested",
      status: "follow-up" as const,
      eventName: "Expo",
      createdAt: "2026-12-01T09:00:00.000Z",
    };
    expect(toHubSpotContact(record).firstname).toBe("Asha");
    expect(toZohoLead(record).Lead_Source).toBe("LeadLens: Expo");
    expect(toSheetRow(record)).toHaveLength(9);
  });

  it("pushes as many leads as one request may name", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const leadIds = Array.from({ length: 200 }, (_, i) => idOf(1000 + i));
    for (const id of leadIds) await user.send("POST", "/leads", leadInput(id));
    const other = await api.signIn("mallory");

    const mine = await user.send("POST", "/integrations/crm/push", { provider: "sheets", leadIds });
    expect(mine.status).toBe(200);
    expect(mine.body.result).toMatchObject({ pushed: 200, skipped: 0 });

    const theirs = await other.send("POST", "/integrations/crm/push", { provider: "sheets", leadIds });
    expect(theirs.body.result).toMatchObject({ pushed: 0, skipped: 200 });
  });

  it("returns 503 when CRM adapter is unavailable and recovers when back", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const leadId = idOf(63);
    await user.send("POST", "/leads", leadInput(leadId));
    const adapter = new MockCrmAdapter("hubspot", toHubSpotContact);
    adapter.failure = new Error("HubSpot 429");
    setCrmAdapter("hubspot", adapter);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(
      (await user.send("POST", "/integrations/crm/push", { provider: "hubspot", leadIds: [leadId] })).status,
    ).toBe(503);

    adapter.failure = null;
    const ok = await user.send("POST", "/integrations/crm/push", { provider: "hubspot", leadIds: [leadId] });
    expect(ok.status).toBe(200);
    expect(ok.body.result.pushed).toBe(1);
    consoleError.mockRestore();
  });
});
