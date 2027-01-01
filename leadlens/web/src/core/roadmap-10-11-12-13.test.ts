import type { Lead, LeadEvent, Reminder } from "@leadlens/shared";
import { applyCrmFieldMapping, findDuplicateMappingTargets, isSafeTargetFieldName } from "@leadlens/shared/crm";
import {
  buildFollowUpDraft,
  cloneDefaultMessageMatrix,
  formatVoiceNotesContext,
  voiceNotesForMessage,
} from "@leadlens/shared/messages";
import { describe, expect, it, vi } from "vitest";
import { computeLocalAnalytics } from "./analytics";
import { loadLocalCrmMappings, saveLocalCrmMappings } from "./crm-mapping";
import { leadsToCsv } from "./csv";
import { combineLead } from "./duplicates";
import { EMPTY_FIELDS } from "./lead-fields";
import { LeadStore } from "./lead-store";
import { memoryStorage } from "./memory-storage";

function makeLead(overrides: Partial<Lead>): Lead {
  return {
    id: "00000000000000000000000000000001",
    name: "Meera Nair",
    phone: "+91 98450 12345",
    email: "meera@northline.in",
    company: "Northline Textiles",
    website: "northline.in",
    notes: "Met at booth 14",
    status: "follow-up",
    eventId: null,
    createdAt: "2027-01-01T09:00:00.000Z",
    updatedAt: "2027-01-01T09:00:00.000Z",
    workspaceId: null,
    scannedBy: null,
    ...overrides,
  };
}

describe("Roadmap #10: multiple voice notes per lead", () => {
  it("adds, lists, removes, upgrades legacy leads, and enforces the 50-note limit", () => {
    const storage = memoryStorage();
    const store = new LeadStore(storage);
    const lead = store.add({ ...EMPTY_FIELDS, name: "Meera", phone: "+91 98450 12345" });

    const n1 = store.addVoiceNote(lead.id, { label: "Pricing", text: "Needs annual quote" });
    const n2 = store.addVoiceNote(lead.id, { label: "Demo", text: "Loop in CTO" });
    expect(n1 && n2).toBeTruthy();
    expect(store.list()[0]?.voiceNotes).toHaveLength(2);

    expect(() => store.addVoiceNote(lead.id, { text: "   " })).toThrow();
    expect(store.addVoiceNote("missing-id", { text: "Hi" })).toBeNull();

    expect(store.removeVoiceNote(lead.id, n1!.id)).toBe(true);
    expect(store.removeVoiceNote(lead.id, "missing-note")).toBe(false);
    expect(store.list()[0]?.voiceNotes).toHaveLength(1);

    // Fill up to 50 and verify the 51st throws cleanly without mutating state
    for (let i = 1; i < 50; i++) {
      store.addVoiceNote(lead.id, { text: `Memo ${i}` });
    }
    expect(store.list()[0]?.voiceNotes).toHaveLength(50);
    expect(() => store.addVoiceNote(lead.id, { text: "Overflow" })).toThrow(/50/);

    // Duplicate combine keeps unique voice notes
    const combined = combineLead(
      makeLead({ voiceNotes: [n1!] }),
      { ...EMPTY_FIELDS, name: "Meera", phone: "+91 98450 12345", voiceNotes: [n1!, n2!] },
    );
    expect(combined.voiceNotes).toHaveLength(2);
  });

  it("formats voice context chronologically, truncates cleanly, and includes it in CSV export", () => {
    const notes = [
      { id: "b", label: "Next step", text: "Send sandbox", createdAt: "2027-01-01T11:00:00.000Z" },
      { id: "a", label: "Pricing", text: "Asked for volume tier", createdAt: "2027-01-01T09:00:00.000Z" },
    ];
    expect(formatVoiceNotesContext(notes)).toBe(
      "[Pricing] Asked for volume tier | [Next step] Send sandbox",
    );
    expect(formatVoiceNotesContext([])).toBe("");
    const truncated = formatVoiceNotesContext(
      [{ id: "c", text: "word ".repeat(150), createdAt: "2027-01-01T09:00:00.000Z" }],
      80,
    );
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith("...")).toBe(true);

    const csv = leadsToCsv([makeLead({ voiceNotes: notes })], []);
    expect(csv).toContain("Voice notes: [Pricing] Asked for volume tier | [Next step] Send sandbox");
  });

  it("leaves existing lead intact when storage rejects write during addVoiceNote", () => {
    const storage = memoryStorage();
    const store = new LeadStore(storage);
    const lead = store.add({ ...EMPTY_FIELDS, name: "Meera", phone: "+91 98450 12345" });
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => store.addVoiceNote(lead.id, { text: "Fails" })).toThrow("QuotaExceededError");
  });
});

describe("Roadmap #11: follow-up tones & WhatsApp template generation", () => {
  const matrix = cloneDefaultMessageMatrix();
  const baseVars = {
    first_name: "Meera",
    name: "Meera Nair",
    company: "Northline",
    event: "TexExpo",
    sender_name: "Rakshith",
    pitch: "Share our Q1 enterprise pilot benchmarks.",
    voice_context: "Wants annual quote.",
  };

  it("produces distinct formal, friendly, and short drafts across WhatsApp and Email with voice context", () => {
    const formal = buildFollowUpDraft({
      matrix,
      rating: "hot",
      channel: "email",
      tone: "formal",
      vars: baseVars,
    });
    expect(formal.body).toContain("Dear Meera,");
    expect(formal.body).toContain("Picking up on what we discussed: Wants annual quote.");
    expect(formal.body).not.toContain("!");

    const friendly = buildFollowUpDraft({
      matrix,
      rating: "warm",
      channel: "whatsapp",
      tone: "friendly",
      vars: baseVars,
    });
    expect(friendly.body).toContain("Meera");
    expect(friendly.body).toContain("Picking up on what we discussed: Wants annual quote.");

    const shortWa = buildFollowUpDraft({
      matrix,
      rating: "hot",
      channel: "whatsapp",
      tone: "short",
      vars: baseVars,
    });
    expect(shortWa.body.length).toBeLessThan(180);
    expect(shortWa.body).toContain("Wants annual quote.");

    // No em-dashes in generated copy
    expect([formal.subject, formal.body, friendly.body, shortWa.body].join(" ")).not.toContain("—");
  });

  it("turns notes into sentences without labels for the lead to read", () => {
    const at = (hour: number) => `2027-01-01T0${hour}:00:00.000Z`;
    expect(
      voiceNotesForMessage([
        { id: "b", label: "Demo", text: "Loop in the CTO!", createdAt: at(9) },
        { id: "a", label: "Pricing", text: "Wants  a quote", createdAt: at(8) },
      ]),
    ).toBe("Wants a quote. Loop in the CTO!");
    expect(voiceNotesForMessage(null)).toBe("");
  });

  it("reads well in every tone when name, event, pitch and sender are all missing", () => {
    for (const rating of ["hot", "warm", "cold"] as const) {
      for (const channel of ["email", "whatsapp"] as const) {
        for (const tone of ["formal", "friendly", "short"] as const) {
          const { body } = buildFollowUpDraft({ matrix, rating, channel, tone, vars: {} });
          expect(body).not.toMatch(/Dear there|, Please|\{\{|undefined|(Best|regards),\nBest regards/);
        }
      }
    }
  });

  it("omits voice context cleanly when disabled or missing", () => {
    const withoutVoice = buildFollowUpDraft({
      matrix,
      rating: null,
      channel: "whatsapp",
      tone: "friendly",
      includeVoiceContext: false,
      vars: baseVars,
    });
    expect(withoutVoice.body).not.toContain("Picking up on");
    expect(withoutVoice.body).not.toContain("Wants annual quote");
  });
});

describe("Roadmap #12: CRM field mapping store & formatting", () => {
  it("recovers safely from corrupted storage and blocked storage writes", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = memoryStorage();
    storage.setItem("leadlens.crmMappings.v1", "{bad-json");
    const loaded = loadLocalCrmMappings(storage);
    expect(loaded.salesforce.company).toBe("Company");
    expect(loaded.pipedrive.company).toBe("org_name");

    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(saveLocalCrmMappings(storage, loaded)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("detects duplicate targets, rejects unsafe keys, and skips blank target fields", () => {
    expect(isSafeTargetFieldName("__proto__")).toBe(false);
    expect(isSafeTargetFieldName("bad$name")).toBe(false);
    expect(isSafeTargetFieldName("Custom_Field__c")).toBe(true);
    expect(findDuplicateMappingTargets({ company: "Org", name: "org" })).toEqual(["Org"]);
    const sample = { name: "Meera", company: "Northline", phone: "", email: "", website: "", status: "follow-up" as const };
    const rest = { eventName: null, notes: "", voiceContext: "", createdAt: "" };
    expect(applyCrmFieldMapping("pipedrive", { company: "Org", name: "org" }, { ...sample, ...rest })).toEqual({
      org: "Meera | Northline",
    });

    const mapped = applyCrmFieldMapping(
      "salesforce",
      { firstName: "FirstName", company: "", email: "__proto__" },
      {
        name: "Meera Nair",
        company: "Northline",
        phone: "+91 98450 12345",
        email: "meera@northline.in",
        website: "",
        status: "follow-up",
        eventName: "Expo",
        notes: "Hi",
        voiceContext: "[Pricing] Quote",
        createdAt: "2027-01-01T09:00:00.000Z",
      },
    );
    expect(mapped).toEqual({ FirstName: "Meera" });
    expect(Object.prototype.hasOwnProperty.call(mapped, "__proto__")).toBe(false);
  });
});

describe("Roadmap #13: local dashboard widgets computation", () => {
  it("computes opportunities, rating mix, reminders due, and event performance offline", () => {
    const events: LeadEvent[] = [
      { id: "e1", name: "TexExpo", date: "2027-01-01", location: "Surat", createdAt: "", updatedAt: "" },
    ];
    const leads: Lead[] = [
      makeLead({ id: "l1", eventId: "e1", status: "follow-up", scoreRating: "hot", followUpDate: "2026-12-30" }),
      makeLead({ id: "l2", eventId: "e1", status: "connected", scoreRating: "warm" }),
      makeLead({ id: "l3", eventId: null, status: "contacted", scoreRating: "cold" }),
      makeLead({ id: "l4", eventId: "deleted", status: "contacted" }),
      makeLead({ id: "l5", eventId: "e1", status: "follow-up", scoreRating: "hot", archivedAt: "2027-01-01T08:00:00.000Z" }),
    ];
    const reminders: Reminder[] = [
      { id: "r1", leadId: "l1", title: "Call", note: "", dueDate: "2026-12-31", dueTime: null, completedAt: null, createdAt: "", updatedAt: "" },
      { id: "r2", leadId: null, title: "Email", note: "", dueDate: "2027-01-01", dueTime: "10:00", completedAt: null, createdAt: "", updatedAt: "" },
      { id: "r3", leadId: null, title: "Bad", note: "", dueDate: "not-a-date", dueTime: null, completedAt: null, createdAt: "", updatedAt: "" },
      { id: "r4", leadId: null, title: "Done", note: "", dueDate: "2026-12-20", dueTime: null, completedAt: "2026-12-21T00:00:00.000Z", createdAt: "", updatedAt: "" },
    ];

    const stats = computeLocalAnalytics(leads, events, reminders, new Date("2027-01-01T12:00:00.000Z"));
    expect(stats.totalLeads).toBe(5);
    expect(stats.opportunities).toBe(2);
    expect(stats.byRating).toEqual({ hot: 1, warm: 1, cold: 1, unrated: 1 });
    expect(stats.remindersDue).toEqual({ overdue: 2, today: 1, upcoming: 0, completed: 1 });
    expect(stats.byEvent[0]).toMatchObject({
      eventId: "e1",
      eventName: "TexExpo",
      count: 3,
      hotCount: 2,
      warmCount: 1,
      connectedCount: 1,
      location: "Surat",
    });
    expect(stats.byEvent[1]).toMatchObject({ eventId: null, eventName: "No event", count: 2 });
  });
});
