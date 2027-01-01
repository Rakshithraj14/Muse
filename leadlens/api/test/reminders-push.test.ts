import { describe, expect, it } from "vitest";
import { createApi, idOf, leadInput } from "./helpers";

function reminderInput(id: string, changes: Record<string, unknown> = {}) {
  return {
    id,
    leadId: null,
    title: "Send pricing deck",
    note: "Include bulk tier discount",
    dueDate: "2027-01-05",
    dueTime: "10:30",
    completedAt: null,
    createdAt: "2027-01-01T09:00:00.000Z",
    updatedAt: "2027-01-01T09:00:00.000Z",
    ...changes,
  };
}

const PUSH_SUB = {
  endpoint: "https://fcm.googleapis.com/fcm/send/device-token-123",
  keys: {
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  },
  userAgent: "TestBrowser/1.0",
};

describe("lead followUpDate", () => {
  it("creates, updates, clears, and validates followUpDate on leads", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const id = idOf(1);

    const created = await alice.send("POST", "/leads", leadInput(id, { followUpDate: "2027-01-04" }));
    expect(created.status).toBe(201);
    expect(created.body.followUpDate).toBe("2027-01-04");

    const updated = await alice.send("PATCH", `/leads/${id}`, {
      version: created.body.version,
      updatedAt: "2027-01-01T10:00:00.000Z",
      followUpDate: "2027-01-10",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.followUpDate).toBe("2027-01-10");

    const cleared = await alice.send("PATCH", `/leads/${id}`, {
      version: updated.body.version,
      updatedAt: "2027-01-01T11:00:00.000Z",
      followUpDate: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.followUpDate).toBeNull();

    const bad = await alice.send("POST", "/leads", leadInput(idOf(2), { followUpDate: "2027-02-30" }));
    expect(bad.status).toBe(400);
  });
});

describe("reminders API", () => {
  it("supports create, list pagination, complete, reopen, delete, and keeps reminders if linked lead is deleted", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const leadId = idOf(10);
    const remId = idOf(20);
    const remId2 = idOf(21);

    const lead = await alice.send("POST", "/leads", leadInput(leadId));
    expect(lead.status).toBe(201);

    const r1 = await alice.send("POST", "/reminders", reminderInput(remId, { leadId }));
    const r2 = await alice.send("POST", "/reminders", reminderInput(remId2, { title: "Book venue", dueDate: "2027-01-09" }));
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const page1 = await alice.send("GET", "/reminders?limit=1");
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.hasMore).toBe(true);
    const page2 = await alice.send("GET", `/reminders?limit=1&after=${page1.body.cursor}`);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.hasMore).toBe(false);

    // Delete the linked lead; reminder must survive intact.
    expect((await alice.send("DELETE", `/leads/${leadId}?version=${lead.body.version}`)).status).toBe(200);
    const stillHere = await alice.send("GET", `/reminders/${remId}`);
    expect(stillHere.status).toBe(200);
    expect(stillHere.body.leadId).toBe(leadId);

    // Complete then reopen
    const done = await alice.send("PATCH", `/reminders/${remId}`, {
      version: r1.body.version,
      updatedAt: "2027-01-01T12:00:00.000Z",
      completedAt: "2027-01-01T12:00:00.000Z",
    });
    expect(done.status).toBe(200);
    expect(done.body.completedAt).toBe("2027-01-01T12:00:00.000Z");

    const reopened = await alice.send("PATCH", `/reminders/${remId}`, {
      version: done.body.version,
      updatedAt: "2027-01-01T12:05:00.000Z",
      completedAt: null,
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.completedAt).toBeNull();

    // Soft delete
    const deleted = await alice.send("DELETE", `/reminders/${remId}?version=${reopened.body.version}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deletedAt).not.toBeNull();
    expect((await alice.send("GET", `/reminders/${remId}`)).status).toBe(404);
  });

  it("handles invalid inputs, parallel duplicate creates, stale versions, and cross-user isolation", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const bob = await api.signIn("bob");

    for (const bad of [
      reminderInput(idOf(30), { title: "   " }),
      reminderInput(idOf(31), { dueDate: "not-a-date" }),
      reminderInput(idOf(32), { dueTime: "25:99" }),
      { ...reminderInput(idOf(33)), unexpected: true },
    ]) {
      expect((await alice.send("POST", "/reminders", bad)).status).toBe(400);
    }

    // Parallel identical create requests are idempotent.
    const dupId = idOf(40);
    const [first, second] = await Promise.all([
      alice.send("POST", "/reminders", reminderInput(dupId)),
      alice.send("POST", "/reminders", reminderInput(dupId)),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);

    // Same id with different payload returns 409 conflict.
    const mismatch = await alice.send("POST", "/reminders", reminderInput(dupId, { title: "Different" }));
    expect(mismatch.status).toBe(409);

    // Bob cannot read, modify, or delete Alice's reminder.
    expect((await bob.send("GET", `/reminders/${dupId}`)).status).toBe(404);
    expect(
      (await bob.send("PATCH", `/reminders/${dupId}`, { version: 1, updatedAt: "2027-01-01T12:00:00.000Z", title: "Hijack" }))
        .status,
    ).toBe(404);
    expect((await bob.send("DELETE", `/reminders/${dupId}?version=1`)).status).toBe(404);

    // Stale version conflict for Alice.
    const v2 = await alice.send("PATCH", `/reminders/${dupId}`, {
      version: 1,
      updatedAt: "2027-01-01T12:00:00.000Z",
      title: "Updated title",
    });
    expect(v2.status).toBe(200);
    const stale = await alice.send("PATCH", `/reminders/${dupId}`, {
      version: 1,
      updatedAt: "2027-01-01T11:00:00.000Z",
      title: "Older edit",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.current.title).toBe("Updated title");
    const staleDel = await alice.send("DELETE", `/reminders/${dupId}?version=1`);
    expect(staleDel.status).toBe(409);
  });
});

describe("web push subscription storage (groundwork)", () => {
  it("stores subscriptions cleanly even when VAPID keys are absent and never sends or leaks keys", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const bob = await api.signIn("bob");

    const status = await alice.send("GET", "/push/status");
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ configured: false, vapidPublicKey: null, subscriptionCount: 0 });

    // Test endpoint explicitly refuses when VAPID is absent.
    const testSend = await alice.send("POST", "/push/test");
    expect(testSend.status).toBe(503);
    expect(testSend.body.error.code).toBe("push_not_configured");

    // Validation failures.
    for (const invalid of [
      { ...PUSH_SUB, endpoint: "http://insecure.example.com/push" },
      { ...PUSH_SUB, endpoint: "https://user:pass@fcm.googleapis.com/send" },
      // Nothing is sent yet, but the API will call these addresses itself once it does.
      { ...PUSH_SUB, endpoint: "https://169.254.169.254/latest/meta-data" },
      { ...PUSH_SUB, endpoint: "https://2130706433/push" },
      { ...PUSH_SUB, endpoint: "https://[::1]/push" },
      { ...PUSH_SUB, endpoint: "https://localhost/push" },
      { ...PUSH_SUB, endpoint: "https://db.internal./push" },
      { ...PUSH_SUB, keys: { ...PUSH_SUB.keys, p256dh: "bad key with spaces!" } },
      { ...PUSH_SUB, extra: true },
    ]) {
      expect((await alice.send("POST", "/push/subscriptions", invalid)).status).toBe(400);
    }

    // Parallel identical subscribes produce exactly one row and never leak raw keys.
    const [s1, s2] = await Promise.all([
      alice.send("POST", "/push/subscriptions", PUSH_SUB),
      alice.send("POST", "/push/subscriptions", PUSH_SUB),
    ]);
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s1.body.configured).toBe(false);
    expect(s1.body.subscription.endpointHost).toBe("fcm.googleapis.com");
    expect(JSON.stringify(s1.body)).not.toContain(PUSH_SUB.keys.p256dh);
    expect(JSON.stringify(s1.body)).not.toContain(PUSH_SUB.keys.auth);

    const list = await alice.send("GET", "/push/subscriptions");
    expect(list.body.subscriptions).toHaveLength(1);

    // Bob cannot delete Alice's subscription.
    const bobDelete = await bob.send("DELETE", "/push/subscriptions", { endpoint: PUSH_SUB.endpoint });
    expect(bobDelete.status).toBe(200);
    expect(bobDelete.body.deleted).toBe(false);
    expect((await alice.send("GET", "/push/subscriptions")).body.subscriptions).toHaveLength(1);

    // Shared browser: Bob signing in and subscribing the same endpoint reassigns cleanly to Bob.
    const reassigned = await bob.send("POST", "/push/subscriptions", PUSH_SUB);
    expect(reassigned.status).toBe(200);
    expect((await alice.send("GET", "/push/subscriptions")).body.subscriptions).toHaveLength(0);
    expect((await bob.send("GET", "/push/subscriptions")).body.subscriptions).toHaveLength(1);

    // Delete via query param works and is idempotent.
    const delQuery = await bob.send(
      "DELETE",
      `/push/subscriptions?endpoint=${encodeURIComponent(PUSH_SUB.endpoint)}`,
    );
    expect(delQuery.status).toBe(200);
    expect(delQuery.body.deleted).toBe(true);
    const delAgain = await bob.send("DELETE", "/push/subscriptions", { endpoint: PUSH_SUB.endpoint });
    expect(delAgain.body.deleted).toBe(false);
  });

  it("reports configured=true when VAPID keys are present without pretending delivery works", async () => {
    const api = createApi();
    api.env.VAPID_PUBLIC_KEY = "public-test-key";
    api.env.VAPID_PRIVATE_KEY = "private-test-key";
    const alice = await api.signIn("alice");

    const status = await alice.send("GET", "/push/status");
    expect(status.body).toEqual({
      configured: true,
      vapidPublicKey: "public-test-key",
      subscriptionCount: 0,
    });
    const testSend = await alice.send("POST", "/push/test");
    expect(testSend.status).toBe(501);
    expect(testSend.body.error.code).toBe("push_sender_pending");
  });

  it("includes reminders and sanitized push subscriptions in account export and cascades deletion", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");

    await alice.send("POST", "/reminders", reminderInput(idOf(50)));
    await alice.send("POST", "/push/subscriptions", PUSH_SUB);

    const exported = await alice.send("GET", "/account/export?format=json");
    expect(exported.status).toBe(200);
    expect(exported.body.reminders).toHaveLength(1);
    expect(exported.body.pushSubscriptions).toHaveLength(1);
    expect(JSON.stringify(exported.body)).not.toContain(PUSH_SUB.keys.p256dh);
    expect(JSON.stringify(exported.body)).not.toContain(PUSH_SUB.keys.auth);

    const deleted = await alice.send("DELETE", "/account");
    expect(deleted.status).toBe(200);

    const remCount = api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM reminders").get() as { n: number };
    const subCount = api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").get() as { n: number };
    expect(remCount.n).toBe(0);
    expect(subCount.n).toBe(0);
  });
});
