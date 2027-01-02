import { describe, expect, it, vi } from "vitest";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

describe("analytics and quota endpoints", () => {
  it("returns zeroed analytics for a new user", async () => {
    const api = createApi();
    const user = await api.signIn("empty");
    const res = await user.send("GET", "/analytics");
    expect(res.status).toBe(200);
    expect(res.body.analytics.totalLeads).toBe(0);
    expect(res.body.analytics.scansPerDay).toHaveLength(14);
    expect(res.body.analytics.responseRate).toBe(0);

    const quota = await user.send("GET", "/ai/quota");
    expect(quota.status).toBe(200);
    expect(quota.body.quota.used).toBe(0);
    expect(quota.body.quota.limit).toBe(0);
  });

  it("aggregates leads, statuses, events, AI scans and sequence response rate", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    const other = await api.signIn("bob");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const now = new Date().toISOString();

    const eventId = idOf(70);
    await user.send("POST", "/events", eventInput(eventId, { name: "Tech Expo" }));
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(71), { status: "connected", eventId, createdAt: now, updatedAt: now }),
    );
    await user.send(
      "POST",
      "/leads",
      leadInput(idOf(72), { status: "follow-up", phone: "", email: "", company: "NoContact Co", createdAt: now, updatedAt: now }),
    );
    // Deleted lead and another user's lead must be excluded
    const created73 = await user.send("POST", "/leads", leadInput(idOf(73), { createdAt: now, updatedAt: now }));
    expect(created73.status).toBe(201);
    const deleted73 = await user.send("DELETE", `/leads/${idOf(73)}?version=${created73.body.version}`);
    expect(deleted73.status).toBe(200);
    await other.send("POST", "/leads", leadInput(idOf(74), { createdAt: now, updatedAt: now }));

    // One replied sequence, one active sequence -> 50% response rate
    await user.send("POST", "/leads", leadInput(idOf(75), { createdAt: now, updatedAt: now }));
    const seq1 = (await user.send("POST", `/leads/${idOf(71)}/sequence`)).body.sequence;
    await user.send("POST", `/leads/${idOf(75)}/sequence`);
    await user.send("POST", `/sequences/${seq1.id}/reply`);

    // One done AI scan this month
    const month = now.slice(0, 7);
    api.db.sqlite
      .prepare("INSERT INTO scans (user_id, id, period, status, started_at) VALUES (?, ?, ?, 'done', ?)")
      .run(user.id, idOf(76), month, now);
    // A failed one counts only if it kept its failure, as in the quota.
    const addFailed = api.db.sqlite.prepare(
      "INSERT INTO scans (user_id, id, period, status, started_at, result) VALUES (?, ?, ?, 'failed', ?, ?)",
    );
    addFailed.run(user.id, idOf(77), month, now, '{"kind":"failure"}');
    addFailed.run(user.id, idOf(78), month, now, null);

    const res = await user.send("GET", "/analytics");
    expect(res.status).toBe(200);
    const a = res.body.analytics;
    expect(a.totalLeads).toBe(3);
    expect(a.byStatus).toEqual({ "follow-up": 2, contacted: 0, connected: 1 });
    expect(a.withBoth).toBe(2);
    expect(a.missingContact).toBe(1);
    expect(a.byEvent.find((e: any) => e.eventName === "Tech Expo")?.count).toBe(1);
    expect(a.aiScansThisMonth).toBe(2);
    expect(a.sequencesActive).toBe(1);
    expect(a.sequencesReplied).toBe(1);
    expect(a.responseRate).toBe(50);
  });

  it("returns 503 when D1 is down", async () => {
    const api = createApi();
    const user = await api.signIn("down");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = new Error("D1_ERROR: overloaded");
    expect((await user.send("GET", "/analytics")).status).toBe(503);
    consoleError.mockRestore();
  });
});
