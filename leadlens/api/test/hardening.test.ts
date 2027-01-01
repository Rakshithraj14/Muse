import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { createApi, idOf, leadInput } from "./helpers";

let api: ReturnType<typeof createApi>;

beforeEach(() => {
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  api = createApi();
});
afterEach(() => vi.restoreAllMocks());

/** A body without a Content-Length that never ends. */
function endlessBody() {
  const seen = { bytes: 0, isCancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      seen.bytes += 64_000;
      // Ends at some point, so that an API that reads it all fails the test instead of hanging.
      if (seen.bytes > 50_000_000) controller.close();
      else controller.enqueue(new Uint8Array(64_000).fill(32));
    },
    cancel() {
      seen.isCancelled = true;
    },
  });
  return { seen, body };
}

describe("a body without a stated length", () => {
  it.each([
    ["POST", "/public/cards/asha-rao/leads", 100_000],
    ["POST", "/auth/google", 100_000],
    ["POST", "/webhooks/razorpay", 100_000],
    ["POST", "/ai/allocate-criteria", 100_000],
    ["PUT", `/leads/${idOf(1)}/photo`, 4_200_000],
  ])("is given up on at the limit: %s %s", async (method, path, limit) => {
    api.env.RAZORPAY_WEBHOOK_SECRET = "webhook-secret";
    const asha = await api.signIn("asha");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    await asha.send("POST", "/leads", leadInput(idOf(1)));
    const { createSession } = await import("../src/auth/session");
    const { token } = await createSession(asha.id, api.env);
    const { seen, body } = endlessBody();
    const request = new Request(`https://api.example.com${path}`, {
      method,
      body,
      duplex: "half",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
    } as RequestInit);
    expect((await worker.fetch(request as never, api.env)).status).toBe(413);
    expect(seen.bytes).toBeLessThan(limit + 300_000);
    expect(seen.isCancelled).toBe(true);
  });
});

describe("security headers", () => {
  it("are on every kind of answer", async () => {
    for (const [method, path, status] of [
      ["GET", "/health", 200],
      ["GET", "/leads", 401],
      ["GET", "/nothing", 404],
      ["GET", "/c/nobody", 404],
      ["OPTIONS", "/leads", 204],
    ] as const) {
      const { status: got, headers } = await api.send(method, path);
      expect([path, got]).toEqual([path, status]);
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headers.get("Strict-Transport-Security")).toMatch(/max-age=\d{8}/);
      expect(headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(headers.get("Content-Security-Policy")).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    }
  });
});

describe("another user's records", () => {
  it("look missing on every route that takes an id", async () => {
    api.env.WORKSPACES_ENABLED = "true";
    const asha = await api.signIn("asha");
    const mallory = await api.signIn("mallory");
    api.db.sqlite.exec("UPDATE users SET plan = 'team'");
    const id = idOf(1);
    const event = { id, name: "Expo", date: "2026-12-31", location: "", createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z" };
    const lead = (await asha.send("POST", "/leads", leadInput(id))).body;
    await asha.send("POST", "/events", event);
    await asha.sendRaw("PUT", `/leads/${id}/photo`, new Uint8Array([0xff, 0xd8, 0xff, 1]), { "Content-Type": "image/jpeg" });
    const sequence = (await asha.send("POST", `/leads/${id}/sequence`)).body.sequence.id;
    const ws = (await asha.send("POST", "/workspaces", { name: "Expo" })).body.workspace.id;
    await asha.send("POST", `/workspaces/${ws}/leads/${id}/share`);
    const everything = () =>
      ["leads", "events", "followup_sequences", "followup_steps", "workspaces", "workspace_members", "workspace_links"].map(
        (table) => api.db.sqlite.prepare(`SELECT * FROM ${table}`).all(),
      );
    const before = JSON.stringify(everything());

    const edit = { version: lead.version, updatedAt: new Date().toISOString(), name: "Taken" };
    for (const [method, path, body] of [
      ["GET", `/leads/${id}`],
      ["PATCH", `/leads/${id}`, edit],
      ["DELETE", `/leads/${id}?version=${lead.version}`],
      ["GET", `/leads/${id}/photo`],
      ["DELETE", `/leads/${id}/photo`],
      ["POST", `/leads/${id}/sequence`],
      ["GET", `/events/${id}`],
      ["PATCH", `/events/${id}`, edit],
      ["DELETE", `/events/${id}?version=1`],
      ["PATCH", `/sequences/${sequence}/steps/0`, { subject: "Taken" }],
      ["POST", `/sequences/${sequence}/reply`],
      ["POST", `/sequences/${sequence}/stop`],
      ["GET", `/workspaces/${ws}`],
      ["GET", `/workspaces/${ws}/leads`],
      ["POST", `/workspaces/${ws}/join`],
      ["POST", `/workspaces/${ws}/invites`, { email: "mallory@example.com" }],
      ["POST", `/workspaces/${ws}/link`],
      ["POST", `/workspaces/${ws}/transfer`, { userId: mallory.id }],
      ["DELETE", `/workspaces/${ws}/transfer`],
      ["POST", `/workspaces/${ws}/transfer/accept`],
      ["DELETE", `/workspaces/${ws}/members/${asha.id}`],
      ["DELETE", `/workspaces/${ws}/leads/${asha.id}/${id}`],
    ] as const) {
      expect([method, path, (await mallory.send(method, path, body)).status]).toEqual([method, path, 404]);
    }
    const photo = await mallory.sendRaw("PUT", `/leads/${id}/photo`, new Uint8Array([0xff, 0xd8, 0xff, 2]), { "Content-Type": "image/jpeg" });
    expect(photo.status).toBe(404);
    for (const path of ["/leads", "/events"]) expect((await mallory.send("GET", path)).body.items).toEqual([]);
    expect((await mallory.send("GET", `/sequences?leadId=${id}`)).body.sequences).toEqual([]);
    const pushed = await mallory.send("POST", "/integrations/crm/push", { provider: "sheets", leadIds: [id] });
    expect(pushed.body.result).toMatchObject({ pushed: 0, skipped: 1 });
    expect(JSON.stringify(everything())).toBe(before);
  });

  it("are out of reach without a session", async () => {
    api.env.WORKSPACES_ENABLED = "true";
    const id = idOf(1);
    for (const [method, path] of [
      ["GET", "/auth/me"], ["GET", "/leads"], ["POST", "/leads"], ["GET", "/events"], ["POST", "/events"],
      ["PUT", `/leads/${id}/photo`], ["GET", `/leads/${id}/photo`], ["DELETE", `/leads/${id}/photo`],
      ["GET", "/subscription"], ["POST", "/subscription/checkout"], ["POST", "/subscription/downgrade"],
      ["POST", "/subscription/cancel"], ["POST", "/subscription/resume"],
      ["GET", "/entitlements"], ["POST", "/ocr-scans"],
      ["POST", `/workspaces/${id}/transfer`], ["DELETE", `/workspaces/${id}/transfer`], ["POST", `/workspaces/${id}/transfer/accept`],
      ["GET", "/ai/quota"], ["POST", "/ai/scan"], ["POST", "/ai/score-lead"], ["POST", "/ai/company-profile"], ["POST", "/ai/allocate-criteria"],
      ["GET", "/company-profile"], ["PUT", "/company-profile"], ["GET", "/card"], ["PUT", "/card"], ["DELETE", "/card"],
      ["GET", "/sequences"], ["POST", `/leads/${id}/sequence`], ["POST", `/sequences/${id}/steps/0/send`],
      ["GET", "/workspaces"], ["POST", "/workspaces"], ["GET", "/workspace-invitations"],
      ["GET", `/workspace-links/${id}`], ["POST", `/workspace-links/${id}/join`],
      ["POST", "/integrations/enrich"], ["POST", "/integrations/crm/push"], ["GET", "/analytics"],
    ] as const) {
      expect([path, (await api.send(method, path)).status]).toEqual([path, 401]);
    }
  });
});
