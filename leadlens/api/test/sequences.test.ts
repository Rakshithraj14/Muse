import { afterEach, describe, expect, it, vi } from "vitest";
import { MailError, MockMailProvider, setMailProviderFactory } from "../src/mail/provider";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

afterEach(() => {
  setMailProviderFactory(null);
});

describe("follow-up sequences and mail service", () => {
  it("creates day 0/3/7 drafts tailored to event and company profile, allows editing, and completes after sending", async () => {
    const mock = new MockMailProvider();
    setMailProviderFactory(() => mock);
    const api = createApi();
    const user = await api.signIn("asha");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");

    await user.send("PUT", "/company-profile", {
      company: "LeadLens Studio",
      offering: "automated badge scanning",
      idealCustomer: "B2B exhibitors",
    });
    const eventId = idOf(10);
    const leadId = idOf(11);
    await user.send("POST", "/events", eventInput(eventId, { name: "SaaS Conf" }));
    await user.send("POST", "/leads", leadInput(leadId, { name: "Meera Nair", email: "meera@example.com", eventId }));

    const created = await user.send("POST", `/leads/${leadId}/sequence`);
    expect(created.status).toBe(201);
    const seq = created.body.sequence;
    expect(seq.status).toBe("active");
    expect(seq.steps.map((s: any) => s.day)).toEqual([0, 3, 7]);
    expect(seq.steps[0].subject).toContain("SaaS Conf");
    expect(seq.steps[0].body).toContain("automated badge scanning");
    expect(seq.steps[0].body).toContain("LeadLens Studio");

    // Edit day 0 draft
    const edited = await user.send("PATCH", `/sequences/${seq.id}/steps/0`, {
      subject: "Custom subject",
    });
    expect(edited.status).toBe(200);
    expect(edited.body.sequence.steps[0].subject).toBe("Custom subject");

    // Send day 0, 3, 7
    const s0 = await user.send("POST", `/sequences/${seq.id}/steps/0/send`);
    expect(s0.status).toBe(200);
    expect(s0.body.sequence.steps[0].status).toBe("sent");
    expect(s0.body.sequence.status).toBe("active");
    expect(mock.sent[0]).toMatchObject({
      to: "meera@example.com",
      replyTo: "asha@example.com",
      subject: "Custom subject",
    });

    // Editing a sent step is refused
    expect((await user.send("PATCH", `/sequences/${seq.id}/steps/0`, { subject: "Nope" })).status).toBe(409);

    // Sending day 0 twice is refused
    expect((await user.send("POST", `/sequences/${seq.id}/steps/0/send`)).status).toBe(409);

    await user.send("POST", `/sequences/${seq.id}/steps/3/send`);
    const s7 = await user.send("POST", `/sequences/${seq.id}/steps/7/send`);
    expect(s7.body.sequence.status).toBe("completed");
    expect(mock.sent).toHaveLength(3);
  });

  it("auto-stops remaining drafts when marked replied and prevents later sends", async () => {
    const mock = new MockMailProvider();
    setMailProviderFactory(() => mock);
    const api = createApi();
    const user = await api.signIn("ravi");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const leadId = idOf(12);
    await user.send("POST", "/leads", leadInput(leadId));

    const seq = (await user.send("POST", `/leads/${leadId}/sequence`)).body.sequence;
    await user.send("POST", `/sequences/${seq.id}/steps/0/send`);

    const replied = await user.send("POST", `/sequences/${seq.id}/reply`);
    expect(replied.status).toBe(200);
    expect(replied.body.sequence.status).toBe("replied");
    expect(replied.body.sequence.repliedAt).toBeTruthy();
    expect(replied.body.sequence.steps.map((s: any) => s.status)).toEqual(["sent", "stopped", "stopped"]);

    // Idempotent second reply call preserves repliedAt
    const repliedAgain = await user.send("POST", `/sequences/${seq.id}/reply`);
    expect(repliedAgain.status).toBe(200);
    expect(repliedAgain.body.sequence.repliedAt).toBe(replied.body.sequence.repliedAt);

    // Sending a stopped step is refused
    const blocked = await user.send("POST", `/sequences/${seq.id}/steps/3/send`);
    expect(blocked.status).toBe(409);
    expect(mock.sent).toHaveLength(1);
  });

  it("refuses leads without email and rejects duplicate active sequences even concurrently", async () => {
    const api = createApi();
    const user = await api.signIn("nina");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const noEmailId = idOf(13);
    const leadId = idOf(14);
    await user.send("POST", "/leads", leadInput(noEmailId, { email: "" }));
    await user.send("POST", "/leads", leadInput(leadId));

    expect((await user.send("POST", `/leads/${noEmailId}/sequence`)).status).toBe(422);

    const [a, b] = await Promise.all([
      user.send("POST", `/leads/${leadId}/sequence`),
      user.send("POST", `/leads/${leadId}/sequence`),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);

    // After stopping, a new sequence can be created
    const createdId = a.status === 201 ? a.body.sequence.id : b.body.sequence.id;
    await user.send("POST", `/sequences/${createdId}/stop`);
    expect((await user.send("POST", `/leads/${leadId}/sequence`)).status).toBe(201);
  });

  it("returns 503 when mail provider is not configured, and recovers after provider outage", async () => {
    const api = createApi();
    const user = await api.signIn("sam");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const leadId = idOf(15);
    await user.send("POST", "/leads", leadInput(leadId));
    const seq = (await user.send("POST", `/leads/${leadId}/sequence`)).body.sequence;

    // Unconfigured provider
    const unconf = await user.send("POST", `/sequences/${seq.id}/steps/0/send`);
    expect(unconf.status).toBe(503);
    expect(unconf.body.error.code).toBe("mail_unavailable");

    // Provider outage marks step failed, then retry sends cleanly
    const mock = new MockMailProvider();
    mock.failure = new MailError("timeout", "SMTP timed out");
    setMailProviderFactory(() => mock);
    const failed = await user.send("POST", `/sequences/${seq.id}/steps/0/send`);
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe("mail_timeout");
    const listed = await user.send("GET", `/sequences?leadId=${leadId}`);
    expect(listed.body.sequences[0].steps[0].status).toBe("failed");

    mock.failure = null;
    const retried = await user.send("POST", `/sequences/${seq.id}/steps/0/send`);
    expect(retried.status).toBe(200);
    expect(retried.body.sequence.steps[0].status).toBe("sent");
  });

  it("never sends the same step twice under concurrent send requests", async () => {
    const mock = new MockMailProvider();
    setMailProviderFactory(() => mock);
    const api = createApi();
    const user = await api.signIn("tara");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const leadId = idOf(16);
    await user.send("POST", "/leads", leadInput(leadId));
    const seq = (await user.send("POST", `/leads/${leadId}/sequence`)).body.sequence;

    const [first, second] = await Promise.all([
      user.send("POST", `/sequences/${seq.id}/steps/0/send`),
      user.send("POST", `/sequences/${seq.id}/steps/0/send`),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(mock.sent).toHaveLength(1);
  });

  it.each([
    // The database is back at once, so the step is saved as sent.
    { failure: "one failed write", isOutage: false, first: 200, again: "already_sent" },
    // It stays down: nobody can tell that the step was sent, so it must not become sendable again.
    { failure: "an outage", isOutage: true, first: 503, again: "send_in_progress" },
  ])("never sends a step again when $failure follows the send", async ({ isOutage, first, again }) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const mock = new MockMailProvider();
    const send = mock.send.bind(mock);
    const api = createApi();
    mock.send = async (message) => {
      const result = await send(message);
      const lost = new Error("D1_ERROR: Network connection lost.");
      if (isOutage) api.db.outage = lost;
      else api.db.before("UPDATE followup_steps", () => { throw lost; });
      return result;
    };
    setMailProviderFactory(() => mock);
    const user = await api.signIn("uma");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const leadId = idOf(18);
    await user.send("POST", "/leads", leadInput(leadId));
    const seq = (await user.send("POST", `/leads/${leadId}/sequence`)).body.sequence;

    expect((await user.send("POST", `/sequences/${seq.id}/steps/0/send`)).status).toBe(first);
    api.db.outage = null;
    const retried = await user.send("POST", `/sequences/${seq.id}/steps/0/send`);
    expect(retried).toMatchObject({ status: 409, body: { error: { code: again } } });
    expect(mock.sent).toHaveLength(1);
    consoleError.mockRestore();
  });

  it("isolates sequences across users and handles D1 errors", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const bob = await api.signIn("bob");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const leadId = idOf(17);
    await alice.send("POST", "/leads", leadInput(leadId));
    const seq = (await alice.send("POST", `/leads/${leadId}/sequence`)).body.sequence;

    expect((await bob.send("POST", `/sequences/${seq.id}/reply`)).status).toBe(404);
    expect((await bob.send("PATCH", `/sequences/${seq.id}/steps/0`, { subject: "Hijack" })).status).toBe(404);

    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = new Error("D1_ERROR: internal error");
    expect((await alice.send("GET", "/sequences")).status).toBe(503);
    consoleError.mockRestore();
  });
});
