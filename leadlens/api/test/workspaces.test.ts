import { describe, expect, it } from "vitest";
import { createApi, idOf, leadInput } from "./helpers";

function givePlan(api: ReturnType<typeof createApi>, userId: string, plan: "free" | "pro" | "team") {
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId);
}

describe("team workspaces (behind WORKSPACES_ENABLED)", () => {
  it("returns 404 feature_disabled when the flag is off", async () => {
    const api = createApi();
    const user = await api.signIn("owner");
    givePlan(api, user.id, "team");

    const res = await user.send("GET", "/workspaces");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("feature_disabled");

    const create = await user.send("POST", "/workspaces", { name: "Sales" });
    expect(create.status).toBe(404);
  });

  it("supports create, invite, join, shared lead pool with scannedBy attribution, and removal", async () => {
    const api = createApi();
    api.env.WORKSPACES_ENABLED = "true";
    const owner = await api.signIn("owner");
    const rep = await api.signIn("rep");
    const outsider = await api.signIn("outsider");
    givePlan(api, owner.id, "team");

    // Non-team plan cannot create
    expect((await rep.send("POST", "/workspaces", { name: "No" })).status).toBe(402);

    const created = await owner.send("POST", "/workspaces", { name: "Expo Team" });
    expect(created.status).toBe(201);
    const wsId = created.body.workspace.id;
    expect(created.body.workspace.memberCount).toBe(1);
    expect(created.body.workspace.seatLimit).toBe(5);

    // Invite rep and join
    const invite = await owner.send("POST", `/workspaces/${wsId}/invites`, {
      email: "rep@example.com",
      role: "member",
    });
    expect(invite.status).toBe(201);

    // Duplicate invite rejected
    expect(
      (await owner.send("POST", `/workspaces/${wsId}/invites`, { email: "rep@example.com", role: "member" })).status,
    ).toBe(409);

    // Outsider cannot join without invite or read workspace
    expect((await outsider.send("POST", `/workspaces/${wsId}/join`)).status).toBe(404);
    expect((await outsider.send("GET", `/workspaces/${wsId}`)).status).toBe(404);

    const joined = await rep.send("POST", `/workspaces/${wsId}/join`);
    expect(joined.status).toBe(200);
    expect(joined.body.workspace.memberCount).toBe(2);

    // Rep cannot invite others
    expect(
      (await rep.send("POST", `/workspaces/${wsId}/invites`, { email: "x@example.com", role: "member" })).status,
    ).toBe(403);

    // Rep creates a lead and shares it to workspace pool
    const leadId = idOf(50);
    await rep.send("POST", "/leads", leadInput(leadId));
    const shared = await rep.send("POST", `/workspaces/${wsId}/leads/${leadId}/share`);
    expect(shared.status).toBe(200);
    expect(shared.body.lead.workspaceId).toBe(wsId);
    expect(shared.body.lead.scannedBy).toBe(rep.id);

    // Owner sees it in shared pool and can filter by scannedBy
    const pool = await owner.send("GET", `/workspaces/${wsId}/leads`);
    expect(pool.status).toBe(200);
    expect(pool.body.leads).toHaveLength(1);
    expect(pool.body.leads[0].scannedBy).toBe(rep.id);

    const filtered = await owner.send("GET", `/workspaces/${wsId}/leads?scannedBy=${owner.id}`);
    expect(filtered.body.leads).toHaveLength(0);

    // Outsider cannot see shared pool
    expect((await outsider.send("GET", `/workspaces/${wsId}/leads`)).status).toBe(404);

    // Owner cannot be removed
    expect((await owner.send("DELETE", `/workspaces/${wsId}/members/${owner.id}`)).status).toBe(409);

    // Owner removes rep
    const afterRemove = await owner.send("DELETE", `/workspaces/${wsId}/members/${rep.id}`);
    expect(afterRemove.status).toBe(200);
    expect(afterRemove.body.workspace.memberCount).toBe(1);
  });

  it("enforces seat limits atomically under concurrent invites", async () => {
    const api = createApi();
    api.env.WORKSPACES_ENABLED = "true";
    const owner = await api.signIn("owner");
    givePlan(api, owner.id, "team");

    const wsId = (await owner.send("POST", "/workspaces", { name: "Tiny" })).body.workspace.id;
    api.db.sqlite.prepare("UPDATE workspaces SET seat_limit = 2 WHERE id = ?").run(wsId);

    // Only 1 seat left; two parallel invites must allow exactly one
    const [a, b] = await Promise.all([
      owner.send("POST", `/workspaces/${wsId}/invites`, { email: "a@example.com", role: "member" }),
      owner.send("POST", `/workspaces/${wsId}/invites`, { email: "b@example.com", role: "member" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });
});
