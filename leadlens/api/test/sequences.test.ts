import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  describe("a step whose send was cut off", () => {
    const HOUR = 60 * 60 * 1000;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    let mock: MockMailProvider;
    let api: ReturnType<typeof createApi>;
    let user: Awaited<ReturnType<typeof api.signIn>>;
    let id: string;

    beforeEach(async () => {
      mock = new MockMailProvider();
      setMailProviderFactory(() => mock);
      api = createApi();
      user = await api.signIn("vera");
      api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
      await user.send("POST", "/leads", leadInput(idOf(19)));
      id = (await user.send("POST", `/leads/${idOf(19)}/sequence`)).body.sequence.id;

      // The mail goes out, and the database is gone before that can be saved.
      const send = mock.send.bind(mock);
      mock.send = async (message) => {
        const result = await send(message);
        api.db.outage = new Error("D1_ERROR: Network connection lost.");
        return result;
      };
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      expect((await sendStep()).status).toBe(503);
      consoleError.mockRestore();
      api.db.outage = null;
      mock.send = send;
    });

    const sendStep = (day = 0) => user.send("POST", `/sequences/${id}/steps/${day}/send`);
    const steps = async () => (await user.send("GET", "/sequences")).body.sequences[0].steps;
    const age = (ms: number) => {
      api.db.sqlite.prepare("UPDATE followup_steps SET sent_at = ? WHERE status = 'sending'").run(ago(ms));
    };

    it("stays locked while it may still be going out", async () => {
      age(HOUR - 60_000);
      expect((await steps())[0].status).toBe("sending");
      expect(await sendStep()).toMatchObject({ status: 409, body: { error: { code: "send_in_progress" } } });
    });

    it("is listed as failed after an hour, with the time it may have been sent, and only the user sends it again", async () => {
      age(HOUR);
      const [step, next] = await steps();
      expect(step).toMatchObject({ status: "failed", sentAt: expect.any(String), providerMessageId: null });
      expect(next).toMatchObject({ status: "draft", sentAt: null });
      expect(mock.sent).toHaveLength(1);
      expect((await sendStep()).body.sequence.steps[0]).toMatchObject({ status: "sent", providerMessageId: "mock-mail-2" });
      expect(mock.sent).toHaveLength(2);
    });

    it("refuses every send after an hour with a warning, until the sequence is loaded again", async () => {
      age(2 * HOUR);
      const replies = await Promise.all([sendStep(), sendStep()]);
      expect(replies.map(({ body }) => body.error?.code)).toEqual(["send_interrupted", "send_interrupted"]);
      expect(await sendStep()).toMatchObject({ status: 409, body: { error: { code: "send_interrupted" } } });
      expect(mock.sent).toHaveLength(1);

      expect((await steps())[0].status).toBe("failed");
      const again = await Promise.all([sendStep(), sendStep()]);
      expect(again.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(mock.sent).toHaveLength(2);
    });

    it("keeps the time it may have been sent when sending it again is refused", async () => {
      age(HOUR);
      const { sentAt } = (await steps())[0];
      mock.failure = new MailError("unavailable", "Down");
      expect((await sendStep()).status).toBe(503);
      expect((await steps())[0]).toMatchObject({ status: "failed", sentAt });
    });

    it("does not hold back the other steps", async () => {
      age(2 * HOUR);
      expect((await sendStep(3)).status).toBe(200);
      expect((await steps()).map((s: any) => s.status)).toEqual(["failed", "sent", "draft"]);
    });

    it("recovers one from before the time of sending was saved", async () => {
      api.db.sqlite.prepare("UPDATE followup_steps SET sent_at = NULL").run();
      expect((await steps())[0].status).toBe("sending");
      api.db.sqlite.prepare("UPDATE followup_sequences SET updated_at = ?").run(ago(HOUR));
      expect((await steps())[0]).toMatchObject({ status: "failed" });
    });

    it("ends as stopped when its sequence was stopped, and cannot be sent", async () => {
      age(2 * HOUR);
      await user.send("POST", `/sequences/${id}/reply`);
      expect((await steps()).map((s: any) => s.status)).toEqual(["stopped", "stopped", "stopped"]);
      expect((await sendStep()).status).toBe(409);
      expect(mock.sent).toHaveLength(1);
    });

    it("is not touched by another user, nor while the database is down", async () => {
      age(2 * HOUR);
      const other = await api.signIn("wim");
      expect((await other.send("GET", "/sequences")).body.sequences).toEqual([]);
      const stored = () => api.db.sqlite.prepare("SELECT status FROM followup_steps WHERE day = 0").get();
      expect(stored()).toEqual({ status: "sending" });
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      expect((await sendStep()).status).toBe(503);
      api.db.outage = null;
      consoleError.mockRestore();
      expect((await steps())[0].status).toBe("failed");
    });
  });

  it("does not claim a time of sending for a step that the provider refused", async () => {
    const mock = new MockMailProvider();
    mock.failure = new MailError("rejected", "No such mailbox");
    setMailProviderFactory(() => mock);
    const api = createApi();
    const user = await api.signIn("xena");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    await user.send("POST", "/leads", leadInput(idOf(20)));
    const { id } = (await user.send("POST", `/leads/${idOf(20)}/sequence`)).body.sequence;
    expect((await user.send("POST", `/sequences/${id}/steps/0/send`)).status).toBe(422);
    const [step] = (await user.send("GET", "/sequences")).body.sequences[0].steps;
    expect(step).toMatchObject({ status: "failed", sentAt: null });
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
