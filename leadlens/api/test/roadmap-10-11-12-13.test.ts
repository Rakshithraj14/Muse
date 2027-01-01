import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCrmAdapterOverrides,
  MockCrmAdapter,
  setCrmAdapter,
  toPipedriveRecord,
  toSalesforceLead,
} from "../src/integrations/crm";
import { DEFAULT_CRM_FIELD_MAPPINGS } from "@leadlens/shared/crm";
import { computeAnalytics } from "../src/routes/analytics";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

afterEach(() => {
  clearCrmAdapterOverrides();
  vi.restoreAllMocks();
});

describe("Roadmap #10: multiple voice notes per lead & follow-up context", () => {
  it("persists, patches, exports, and weaves multiple voice notes into follow-up drafts", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const eventId = idOf(201);
    const leadId = idOf(202);
    const note1 = {
      id: idOf(301),
      label: "Pricing",
      text: "Asked for annual enterprise discount",
      createdAt: "2027-01-01T09:00:00.000Z",
    };
    const note2 = {
      id: idOf(302),
      label: "Demo",
      text: "Wants CTO included on next call",
      createdAt: "2027-01-01T10:00:00.000Z",
    };

    await user.send("POST", "/events", eventInput(eventId, { name: "TechExpo" }));
    const created = await user.send(
      "POST",
      "/leads",
      leadInput(leadId, {
        name: "Meera Nair",
        email: "meera@northline.in",
        company: "Northline",
        eventId,
        voiceNotes: [note1],
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.voiceNotes).toEqual([note1]);

    // Patch adds a second voice note
    const patched = await user.send("PATCH", `/leads/${leadId}`, {
      version: 1,
      updatedAt: "2027-01-01T10:05:00.000Z",
      voiceNotes: [note1, note2],
    });
    expect(patched.status).toBe(200);
    expect(patched.body.voiceNotes).toHaveLength(2);

    // Export includes parsed voiceNotes array
    const exported = await user.send("GET", "/account/export");
    expect(exported.status).toBe(200);
    const exportedLead = exported.body.leads.find((l: any) => l.id === leadId);
    expect(exportedLead.voiceNotes).toEqual([note1, note2]);

    // Paid follow-up sequence Day 0 draft includes voice note context
    api.db.sqlite
      .prepare(
        "INSERT INTO subscriptions (user_id, plan, period_end, cancel_at_end, version, updated_at) VALUES (?, 'pro', '2099-01-01T00:00:00.000Z', 0, 1, '2027-01-01T00:00:00.000Z')",
      )
      .run(user.id);
    const seq = await user.send("POST", `/leads/${leadId}/sequence`);
    expect(seq.status).toBe(201);
    const day0 = seq.body.sequence.steps.find((s: any) => s.day === 0);
    expect(day0.body).toContain("Asked for annual enterprise discount. Wants CTO included on next call.");
    // The labels are for the user, not for the lead.
    expect(day0.body).not.toContain("[Pricing]");
  });

  it("rejects more than 50 voice notes, blank text, and extra keys", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      id: idOf(400 + i),
      text: `Note ${i}`,
      createdAt: "2027-01-01T09:00:00.000Z",
    }));
    expect((await user.send("POST", "/leads", leadInput(idOf(210), { voiceNotes: tooMany }))).status).toBe(400);

    expect(
      (
        await user.send(
          "POST",
          "/leads",
          leadInput(idOf(211), {
            voiceNotes: [{ id: idOf(499), text: "   ", createdAt: "2027-01-01T09:00:00.000Z" }],
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await user.send(
          "POST",
          "/leads",
          leadInput(idOf(212), {
            voiceNotes: [
              { id: idOf(498), text: "Ok", audioBlob: "nope", createdAt: "2027-01-01T09:00:00.000Z" },
            ],
          }),
        )
      ).status,
    ).toBe(400);
  });

  it("returns null safely when stored voice_notes JSON is corrupted", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const leadId = idOf(213);
    await user.send("POST", "/leads", leadInput(leadId));
    api.db.sqlite.prepare("UPDATE leads SET voice_notes = '{broken' WHERE id = ?").run(leadId);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetched = await user.send("GET", `/leads/${leadId}`);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(leadId));
    expect(fetched.status).toBe(200);
    expect(fetched.body.voiceNotes).toBeNull();
  });
});

describe("Roadmap #12: Salesforce & Pipedrive adapters and field mapping", () => {
  it("formats Salesforce and Pipedrive payloads including rating and voice note context", () => {
    const lead = {
      id: idOf(501),
      name: "Meera Nair",
      phone: "+91 98450 12345",
      email: "meera@northline.in",
      company: "Northline",
      website: "northline.in",
      notes: "Booth 14",
      status: "follow-up" as const,
      eventName: "TexExpo",
      scoreRating: "hot" as const,
      voiceContext: "[Pricing] Wants quote",
      createdAt: "2027-01-01T09:00:00.000Z",
    };

    const sf = toSalesforceLead(lead);
    expect(sf).toMatchObject({
      FirstName: "Meera",
      LastName: "Nair",
      Company: "Northline",
      Rating: "Hot",
      LeadSource: "LeadLens: TexExpo",
      Voice_Notes__c: "[Pricing] Wants quote",
    });

    const pd = toPipedriveRecord(lead);
    expect(pd).toMatchObject({
      name: "Meera Nair",
      org_name: "Northline",
      lead_rating: "hot",
      source_name: "TexExpo",
      voice_context: "[Pricing] Wants quote",
    });

    // Missing last name & company fall back safely for Salesforce
    const sparse = toSalesforceLead({ ...lead, name: "Solo", company: "" });
    expect(sparse.LastName).toBe("Unknown");
    expect(sparse.Company).toBe("Unknown");
  });

  it("sends the default mapping as the screen previews it, as a row for Sheets", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const leadId = idOf(505);
    await user.send("POST", "/leads", leadInput(leadId, { scoreRating: "hot", scorePoints: 90, scoreWhy: "Fit", scorePitch: "Demo" }));
    const push = (provider: string) => user.send("POST", "/integrations/crm/push", { provider, leadIds: [leadId] });

    for (const provider of ["salesforce", "pipedrive", "hubspot", "zoho"] as const) {
      const { body } = await push(provider);
      expect(body.result.mappingApplied).toBe(false);
      expect(Object.keys(body.result.preview).sort()).toEqual(
        Object.values(DEFAULT_CRM_FIELD_MAPPINGS[provider]).sort(),
      );
    }
    expect((await push("sheets")).body.result.preview).toContain("Rao Textiles");
  });

  it("supports mapping CRUD, user isolation, custom push preview, and reset", async () => {
    const api = createApi();
    const asha = await api.signIn("asha");
    const ravi = await api.signIn("ravi");
    const leadId = idOf(510);
    await asha.send(
      "POST",
      "/leads",
      leadInput(leadId, {
        name: "Asha Buyer",
        company: "Acme",
        scoreRating: "hot",
        scorePoints: 90,
        scoreWhy: "Strong fit",
        scorePitch: "Offer pilot",
        voiceNotes: [
          { id: idOf(511), label: "Demo", text: "Needs sandbox link", createdAt: "2027-01-01T09:00:00.000Z" },
        ],
      }),
    );

    const saved = await asha.send("PUT", "/integrations/crm/mapping", {
      provider: "salesforce",
      mapping: {
        firstName: "FirstName",
        company: "Account_Name__c",
        voiceContext: "Call_Summary__c",
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.mapping.isCustom).toBe(true);

    // Other user still sees defaults
    const raviMappings = await ravi.send("GET", "/integrations/crm/mappings");
    const raviSf = raviMappings.body.mappings.find((m: any) => m.provider === "salesforce");
    expect(raviSf.isCustom).toBe(false);
    expect(raviSf.mapping.company).toBe("Company");

    // Mock push applies saved custom mapping and returns preview
    const pushed = await asha.send("POST", "/integrations/crm/push", {
      provider: "salesforce",
      leadIds: [leadId],
    });
    expect(pushed.status).toBe(200);
    expect(pushed.body.result.mappingApplied).toBe(true);
    expect(pushed.body.result.preview).toEqual({
      FirstName: "Asha",
      Account_Name__c: "Acme",
      Call_Summary__c: "[Demo] Needs sandbox link",
    });

    // Reset returns defaults
    const reset = await asha.send("DELETE", "/integrations/crm/mapping/salesforce");
    expect(reset.status).toBe(200);
    expect(reset.body.mapping.isCustom).toBe(false);
  });

  it("rejects prototype pollution keys, bad field chars, and handles corrupted DB JSON & 503 recovery", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    for (const badTarget of ["__proto__", "constructor", "bad;field$", "a".repeat(81)]) {
      const res = await user.send("PUT", "/integrations/crm/mapping", {
        provider: "pipedrive",
        mapping: { company: badTarget },
      });
      expect(res.status).toBe(400);
    }

    // Corrupted stored mapping falls back cleanly to defaults
    api.db.sqlite
      .prepare(
        "INSERT INTO crm_field_mappings (user_id, provider, mapping_json, updated_at) VALUES (?, 'pipedrive', '{corrupt', '2027-01-01T00:00:00.000Z')",
      )
      .run(user.id);
    const list = await user.send("GET", "/integrations/crm/mappings");
    expect(list.status).toBe(200);
    const pd = list.body.mappings.find((m: any) => m.provider === "pipedrive");
    expect(pd.isCustom).toBe(false);
    expect(pd.mapping.company).toBe("org_name");
    expect(warn).toHaveBeenCalled();

    // Concurrent mapping updates leave a valid saved mapping
    await Promise.all([
      user.send("PUT", "/integrations/crm/mapping", { provider: "pipedrive", mapping: { company: "org_a" } }),
      user.send("PUT", "/integrations/crm/mapping", { provider: "pipedrive", mapping: { company: "org_b" } }),
    ]);
    const after = await user.send("GET", "/integrations/crm/mappings");
    const afterPd = after.body.mappings.find((m: any) => m.provider === "pipedrive");
    expect(["org_a", "org_b"]).toContain(afterPd.mapping.company);

    // Adapter failure -> 503 -> recovery
    const leadId = idOf(520);
    await user.send("POST", "/leads", leadInput(leadId));
    const adapter = new MockCrmAdapter("pipedrive", toPipedriveRecord);
    adapter.failure = new Error("Pipedrive 502");
    setCrmAdapter("pipedrive", adapter);
    expect(
      (await user.send("POST", "/integrations/crm/push", { provider: "pipedrive", leadIds: [leadId] })).status,
    ).toBe(503);
    adapter.failure = null;
    expect(
      (await user.send("POST", "/integrations/crm/push", { provider: "pipedrive", leadIds: [leadId] })).status,
    ).toBe(200);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("Roadmap #13: dashboard analytics widgets", () => {
  it("computes opportunities, rating mix, reminders due, and event performance accurately", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const expoId = idOf(601);
    await user.send("POST", "/events", eventInput(expoId, { name: "India Expo", date: "2027-01-01", location: "Bengaluru" }));

    // Active hot lead (follow-up, overdue followUpDate)
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(611), {
        eventId: expoId,
        status: "follow-up",
        followUpDate: "2026-12-30",
        scoreRating: "hot",
        scorePoints: 92,
        scoreWhy: "Fit",
        scorePitch: "Demo",
      }),
    );
    // Active warm lead (contacted)
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(612), {
        eventId: expoId,
        status: "contacted",
        followUpDate: "2027-01-01",
        scoreRating: "warm",
        scorePoints: 65,
        scoreWhy: "Maybe",
        scorePitch: "Deck",
      }),
    );
    // Active cold lead (connected, no event)
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(613), {
        status: "connected",
        scoreRating: "cold",
        scorePoints: 25,
        scoreWhy: "Small",
        scorePitch: "Keep warm",
      }),
    );
    // Archived hot lead (excluded from active opportunities & rating mix)
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(614), {
        eventId: expoId,
        status: "follow-up",
        archivedAt: "2027-01-01T08:00:00.000Z",
        scoreRating: "hot",
        scorePoints: 88,
        scoreWhy: "Old",
        scorePitch: "Old",
      }),
    );

    // Reminders: 1 overdue, 1 today, 1 upcoming, 1 completed
    await user.send("POST", "/reminders", {
      id: idOf(621),
      leadId: idOf(611),
      title: "Overdue call",
      note: "",
      dueDate: "2026-12-31",
      dueTime: null,
      completedAt: null,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    });
    await user.send("POST", "/reminders", {
      id: idOf(622),
      leadId: null,
      title: "Send deck today",
      note: "",
      dueDate: "2027-01-01",
      dueTime: "10:00",
      completedAt: null,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    });
    await user.send("POST", "/reminders", {
      id: idOf(623),
      leadId: null,
      title: "Next week check-in",
      note: "",
      dueDate: "2027-01-05",
      dueTime: null,
      completedAt: null,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    });
    await user.send("POST", "/reminders", {
      id: idOf(624),
      leadId: null,
      title: "Already done",
      note: "",
      dueDate: "2026-12-30",
      dueTime: null,
      completedAt: "2026-12-31T09:00:00.000Z",
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-31T09:00:00.000Z",
    });

    const summary = await computeAnalytics(api.env.DB, user.id, new Date("2027-01-01T12:00:00.000Z"));
    expect(summary.totalLeads).toBe(4);
    expect(summary.opportunities).toBe(2); // hot + warm active only
    expect(summary.openFollowUps).toBe(1); // not the archived one
    expect(summary.byRating).toEqual({ hot: 1, warm: 1, cold: 1, unrated: 0 });
    expect(summary.remindersDue).toEqual({
      overdue: 2, // 1 reminder + 1 lead followUpDate
      today: 2, // 1 reminder + 1 lead followUpDate
      upcoming: 1,
      completed: 1,
    });
    const expoRow = summary.byEvent.find((row) => row.eventId === expoId);
    expect(expoRow).toMatchObject({
      eventName: "India Expo",
      count: 3,
      hotCount: 2,
      warmCount: 1,
      coldCount: 0,
      location: "Bengaluru",
    });
  });
});
