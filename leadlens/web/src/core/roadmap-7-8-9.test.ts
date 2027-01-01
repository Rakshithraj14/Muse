import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { calendlyHref, calendlyLabel, linkedinHref, safeProfilePhotoSrc } from "./card-theme";
import { combineLead } from "./duplicates";
import { EventStore } from "./events";
import { filterLeads, filterLeadsByScope } from "./lead-filter";
import { LeadStore } from "./lead-store";
import { memoryStorage } from "./memory-storage";
import { toVcard } from "./vcard";

function makeLead(overrides: Partial<Lead>): Lead {
  return {
    id: "00000000000000000000000000000001",
    name: "Meera Nair",
    phone: "+91 98450 12345",
    email: "meera@example.com",
    company: "Northline",
    website: "northline.in",
    notes: "",
    status: "follow-up",
    eventId: null,
    createdAt: "2027-01-01T09:00:00.000Z",
    updatedAt: "2027-01-01T09:00:00.000Z",
    workspaceId: null,
    scannedBy: null,
    ...overrides,
  };
}

describe("Roadmap #7: EventStore AI summary persistence", () => {
  it("stores, preserves across metadata edits, and clears aiSummary", () => {
    const store = new EventStore(memoryStorage());
    const event = store.add({ name: "Expo", date: "2027-01-01", location: "Mumbai" });
    const summary = {
      overview: "Good turnout.",
      highlights: ["1 hot buyer"],
      followUpFocus: "Call hot buyer first.",
      generatedAt: "2027-01-02T10:00:00.000Z",
      leadCount: 4,
      hotCount: 1,
      warmCount: 2,
      coldCount: 1,
    };
    const withSummary = store.setSummary(event.id, summary);
    expect(withSummary?.aiSummary).toEqual(summary);

    // Updating event metadata without passing aiSummary preserves it.
    const edited = store.update(event.id, { name: "Expo 2027", date: "2027-01-01", location: "Mumbai" });
    expect(edited?.aiSummary).toEqual(summary);

    store.setSummary(event.id, null);
    expect(store.list()[0]?.aiSummary).toBeNull();
  });

  it("returns null when setting summary on a missing event", () => {
    const store = new EventStore(memoryStorage());
    expect(store.setSummary("missing-id", null)).toBeNull();
  });
});

describe("Roadmap #8: Favourites, archive, and filters", () => {
  const activePlain = makeLead({ id: "a1", name: "Active Plain", status: "follow-up" });
  const activeStar = makeLead({ id: "a2", name: "Active Starred", status: "connected", isFavorite: true });
  const archivedLead = makeLead({
    id: "r1",
    name: "Archived Match",
    company: "Northline Archived",
    isFavorite: true,
    archivedAt: "2027-01-01T10:00:00.000Z",
  });
  const list = [activePlain, activeStar, archivedLead];

  it("hides archived contacts from default filters and shows them under archived", () => {
    expect(filterLeads(list, "", "all").map((l) => l.id)).toEqual(["a1", "a2"]);
    expect(filterLeads(list, "", "favorites").map((l) => l.id)).toEqual(["a2"]);
    expect(filterLeads(list, "", "archived").map((l) => l.id)).toEqual(["r1"]);
  });

  it("filters by scope tab combined with status filter and search", () => {
    expect(filterLeadsByScope(list, "", "active", "all").map((l) => l.id)).toEqual(["a1", "a2"]);
    expect(filterLeadsByScope(list, "", "favorites", "connected").map((l) => l.id)).toEqual(["a2"]);
    expect(filterLeadsByScope(list, "", "favorites", "follow-up")).toEqual([]);
    expect(filterLeadsByScope(list, "northline", "archived", "all").map((l) => l.id)).toEqual(["r1"]);
    expect(filterLeadsByScope(list, "northline", "active", "all").map((l) => l.id)).toEqual(["a1", "a2"]);
  });

  it("toggles favourites and archives/restores via LeadStore", () => {
    const store = new LeadStore(memoryStorage());
    const added = store.add({
      name: "Sam",
      phone: "+91 90000 00000",
      email: "",
      company: "Harbour",
      website: "",
      notes: "",
      status: "follow-up",
      eventId: null,
    });
    expect(store.toggleFavorite(added.id)).toBe(true);
    expect(store.list()[0]?.isFavorite).toBe(true);

    const archivedAt = store.setArchived(added.id, true);
    expect(typeof archivedAt).toBe("string");
    expect(store.list()[0]?.archivedAt).toBe(archivedAt);

    expect(store.setArchived(added.id, false)).toBeNull();
    expect(store.list()[0]?.archivedAt).toBeNull();
    expect(store.toggleFavorite("missing")).toBeNull();
  });

  it("upgrades legacy leads missing isFavorite and archivedAt safely", () => {
    const storage = memoryStorage();
    storage.setItem(
      "leadlens.leads.v1",
      JSON.stringify([
        {
          id: "legacy1",
          name: "Old Lead",
          phone: "12345",
          email: "",
          company: "",
          website: "",
          notes: "",
          status: "follow-up",
          eventId: null,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
          workspaceId: null,
          scannedBy: null,
        },
      ]),
    );
    const store = new LeadStore(storage);
    expect(store.list()[0]).toMatchObject({ isFavorite: false, archivedAt: null });
  });

  it("preserves favourite and keeps active lead active when combining duplicates", () => {
    const merged = combineLead(activePlain, {
      ...archivedLead,
      notes: "New note",
    });
    expect(merged.isFavorite).toBe(true);
    expect(merged.archivedAt).toBeNull();
  });
});

describe("Roadmap #9: Profile photo, LinkedIn, and Calendly helpers", () => {
  it("normalizes safe LinkedIn URLs and rejects malicious input", () => {
    expect(linkedinHref("asha-rao")).toBe("https://www.linkedin.com/in/asha-rao");
    expect(linkedinHref("http://linkedin.com/in/asha-rao")).toBe("https://linkedin.com/in/asha-rao");
    expect(linkedinHref("javascript:alert(1)")).toBeNull();
    expect(linkedinHref("https://evil.com/in/asha")).toBeNull();
    expect(linkedinHref("https://user@linkedin.com/in/asha")).toBeNull();
  });

  it("normalizes safe Calendly links and rejects non-Calendly URLs", () => {
    expect(calendlyHref("calendly.com/asha-rao/15min")).toBe("https://calendly.com/asha-rao/15min");
    expect(calendlyLabel("https://www.calendly.com/asha-rao/15min/")).toBe("calendly.com/asha-rao/15min");
    expect(calendlyHref("calendly.com")).toBeNull();
    expect(calendlyHref("https://evil.com/calendly.com/asha")).toBeNull();
    expect(calendlyHref("javascript:alert(1)")).toBeNull();
  });

  it("allows only safe https or raster data URLs for profile photos", () => {
    expect(safeProfilePhotoSrc("https://cdn.example.com/me.jpg")).toBe("https://cdn.example.com/me.jpg");
    expect(safeProfilePhotoSrc("data:image/jpeg;base64,/9j/abc=")).toBe("data:image/jpeg;base64,/9j/abc=");
    expect(safeProfilePhotoSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(safeProfilePhotoSrc("http://insecure.example.com/me.jpg")).toBeNull();
    expect(safeProfilePhotoSrc("https://user:pw@cdn.example.com/me.jpg")).toBeNull();
  });

  it("includes LinkedIn and Calendly in vCards only when present and safe", () => {
    const plain = toVcard({
      name: "Asha Rao",
      phone: "+91 98450 12345",
      email: "asha@example.com",
      company: "Rao Textiles",
      website: "raotextiles.in",
    });
    expect(plain).not.toContain("LinkedIn");
    expect(plain).not.toContain("Calendly");

    const rich = toVcard({
      name: "Asha Rao",
      phone: "+91 98450 12345",
      email: "asha@example.com",
      company: "Rao Textiles",
      website: "raotextiles.in",
      linkedin: "asha-rao",
      calendly: "calendly.com/asha-rao/15min",
    });
    expect(rich).toContain("URL;TYPE=LinkedIn:https://www.linkedin.com/in/asha-rao");
    expect(rich).toContain("URL;TYPE=Calendly:https://calendly.com/asha-rao/15min");
  });
});
