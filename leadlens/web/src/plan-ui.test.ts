import type { Lead, WorkspaceDetail, WorkspaceLead } from "@leadlens/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanStatus } from "./core/plan-store";
import type { TeamStatus } from "./core/team-store";

const current = vi.hoisted(() => ({ plan: null as unknown }));
vi.mock("./plan", () => ({ usePlan: () => current.plan, planStore: {} }));
vi.stubGlobal("window", { addEventListener: () => {} });

const { LeadScoreSection } = await import("./components/LeadScoreSection");
const { NoScansNotice, ScansLeftChip } = await import("./components/ScansLeft");
const { TeamLeads } = await import("./components/team/TeamLeads");

const free: PlanStatus = {
  plan: "free", hasPaidAccess: false, scans: { used: 0, limit: 10, resetsAt: "2026-08-01T00:00:00.000Z" },
};
const paid: PlanStatus = { ...free, plan: "pro", hasPaidAccess: true, scans: { ...free.scans, limit: null } };

const lead: Lead = {
  id: "1", name: "Priya Sharma", phone: "+91 98450 12345", email: "priya@zenith.example", company: "Zenith", website: "",
  notes: "", status: "follow-up", eventId: null, createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-07-01T09:00:00.000Z",
  workspaceId: null, scannedBy: null, scoreRating: "hot", scorePoints: 91, scoreWhy: "Buys cotton", scorePitch: "Show the hotel range",
};

beforeEach(() => {
  current.plan = free;
});

describe("ratings", () => {
  const show = (variant: "card" | "detail") =>
    renderToStaticMarkup(createElement(LeadScoreSection, { lead, quota: null, variant }));

  it("are not shown on the Free plan, also those made before, but show again on a paid one", () => {
    expect(show("card")).toBe("");
    expect(show("detail")).toContain("#/plans");
    for (const text of ["91", "Buys cotton", "hotel range"]) expect(show("detail")).not.toContain(text);
    current.plan = paid;
    expect(show("card")).toContain("Show the hotel range");
  });
});

describe("scans left", () => {
  const show = (used: number) => {
    current.plan = { ...free, scans: { ...free.scans, used } };
    return renderToStaticMarkup(createElement(ScansLeftChip)) + renderToStaticMarkup(createElement(NoScansNotice));
  };

  it("are counted down with a reset date, and an upgrade is offered at the limit and past it", () => {
    const resetShort = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(
      new Date(free.scans.resetsAt),
    );
    const resetLong = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }).format(
      new Date(free.scans.resetsAt),
    );
    expect(show(0)).toContain("10 of 10 scans left");
    expect(show(0)).toContain(`Resets ${resetShort}`);
    expect(show(9)).toContain("1 of 10 scans left");
    for (const used of [10, 12]) {
      expect(show(used)).toContain("Your 10 free card scans are used");
      expect(show(used)).toContain(`You get 10 more on ${resetLong}`);
      expect(show(used)).toContain("#/plans");
      expect(show(used)).not.toContain("scans left");
    }
  });

  it("are not mentioned on a paid plan", () => {
    current.plan = paid;
    expect(renderToStaticMarkup(createElement(ScansLeftChip)) + renderToStaticMarkup(createElement(NoScansNotice))).toBe("");
  });
});

describe("the leads of a team", () => {
  const shared: WorkspaceLead = {
    ...lead, workspaceId: "w", scannedBy: "u1", scannedByName: "Ravi", eventName: null, mergedFrom: [], version: 1,
    deletedAt: null, photoKey: null,
  };
  const workspace = { id: "w", name: "Expo", ownerId: "u1", plan: "team", members: [], transfer: null } as unknown as WorkspaceDetail;
  const show = (isPaused: boolean, isOwner: boolean) => {
    const status: TeamStatus = {
      isAvailable: true, phase: "ready", workspaces: [workspace], invitations: [], active: workspace, isPaused, workspace,
      leads: [shared, { ...shared, id: "2", scannedBy: "u2" }], leadsPhase: "ready", invites: null, invitesPhase: "ready",
      waiting: [], keptApart: [], lostAccessTo: null, notice: "",
    };
    return renderToStaticMarkup(createElement(TeamLeads, { status, userId: "u3", isOwner, scannedBy: "" }));
  };

  it("can be exported but not shared, merged or taken out while the team is paused", () => {
    current.plan = paid;
    const running = show(false, true);
    for (const text of ["Share my leads", "Compare and merge", "from the team", "Export 2 leads"]) expect(running).toContain(text);
    const paused = show(true, true);
    for (const text of ["Share my leads", "Compare and merge", "Remove Priya"]) expect(paused).not.toContain(text);
    expect(paused).toContain("Export 2 leads");
  });

  it("have no rating and only locked messages for a member without a plan", () => {
    const html = show(true, false);
    for (const text of ["wa.me", "Hot", "91<"]) expect(html).not.toContain(text);
    expect(html).toContain("WhatsApp Priya Sharma, needs a paid plan");
    expect(html).toContain("tel:");
    current.plan = paid;
    expect(show(false, false)).toContain("wa.me");
  });
});
