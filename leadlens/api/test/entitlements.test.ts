import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockMailProvider, setMailProviderFactory } from "../src/mail/provider";
import { createApi, idOf, leadInput } from "./helpers";

type Api = ReturnType<typeof createApi>;
type Person = Awaited<ReturnType<Api["signIn"]>>;

let api: Api;
let user: Person;
const plan = (name: string, who = user) =>
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(name, who.id);
const count = (id: number | string, who = user) => who.send("POST", "/ocr-scans", { id: idOf(id) });
const read = async (who = user) => (await who.send("GET", "/entitlements")).body.entitlements;
const use = async (scans: number) => {
  for (let i = 1; i <= scans; i++) expect((await count(i)).status).toBe(200);
};

beforeEach(async () => {
  api = createApi();
  user = await api.signIn("asha");
});
afterEach(() => {
  vi.useRealTimers();
  setMailProviderFactory(null);
});

describe("free card scans", () => {
  it("are 10 a month, and the eleventh is refused", async () => {
    expect(await read()).toMatchObject({ plan: "free", hasTeamAccess: false, ocr: { used: 0, limit: 10 } });
    await use(10);
    const refused = await count(11);
    expect([refused.status, refused.body.error.code]).toEqual([402, "ocr_limit_reached"]);
    expect(refused.body.entitlements.ocr).toMatchObject({ used: 10, limit: 10 });
  });

  it("count the same photo once, also once the limit is reached", async () => {
    await Promise.all([count(1), count(1), count(1)]);
    expect((await read()).ocr.used).toBe(1);
    for (let i = 2; i <= 10; i++) await count(i);
    expect((await count(1)).status).toBe(200);
    expect((await read()).ocr.used).toBe(10);
  });

  it("do not go over the limit when several devices send at once", async () => {
    await use(9);
    const replies = await Promise.all([20, 21, 22, 23].map((id) => count(id)));
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 402, 402, 402]);
    expect((await read()).ocr.used).toBe(10);
  });

  it("start again on the monthly anniversary of account creation, not calendar month", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-15T10:00:00.000Z") });
    let person = await api.signIn("asha-anniversary");
    const useAll = async (n: number, who: Person) => {
      for (let i = 1; i <= n; i++) expect((await count(i, who)).status).toBe(200);
    };
    await useAll(10, person);
    expect((await read(person)).ocr.resetsAt).toBe("2027-02-15T10:00:00.000Z");

    // Crossing the calendar month boundary does not reset the quota.
    vi.setSystemTime(new Date("2027-02-01T00:00:00.000Z"));
    person = await api.signIn("asha-anniversary");
    expect((await read(person)).ocr).toMatchObject({ used: 10, resetsAt: "2027-02-15T10:00:00.000Z" });
    expect((await count(11, person)).status).toBe(402);

    // One millisecond before the anniversary is still the first cycle.
    vi.setSystemTime(new Date("2027-02-15T09:59:59.999Z"));
    person = await api.signIn("asha-anniversary");
    expect((await count(11, person)).status).toBe(402);

    // At the exact anniversary timestamp the quota resets to 0.
    vi.setSystemTime(new Date("2027-02-15T10:00:00.000Z"));
    person = await api.signIn("asha-anniversary");
    expect((await read(person)).ocr).toMatchObject({ used: 0, resetsAt: "2027-03-15T10:00:00.000Z" });
    expect((await count(11, person)).body.entitlements.ocr.used).toBe(1);
    // Retrying an id from the previous cycle still succeeds without charging the new cycle.
    expect((await count(1, person)).status).toBe(200);
    expect((await read(person)).ocr.used).toBe(1);
  });

  it("handles Jan 31, non-leap Feb, and leap-year Feb without day drift", async () => {
    // Non-leap year: Jan 31 -> Feb 28 -> Mar 31 -> Apr 30 -> May 31
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-31T08:30:00.000Z") });
    let janUser = await api.signIn("jan31");
    await Promise.all(Array.from({ length: 10 }, (_, i) => count(i + 1, janUser)));
    expect((await read(janUser)).ocr.resetsAt).toBe("2027-02-28T08:30:00.000Z");

    vi.setSystemTime(new Date("2027-02-28T08:29:59.999Z"));
    janUser = await api.signIn("jan31");
    expect((await count(11, janUser)).status).toBe(402);

    vi.setSystemTime(new Date("2027-02-28T08:30:00.000Z"));
    janUser = await api.signIn("jan31");
    expect((await read(janUser)).ocr).toMatchObject({ used: 0, resetsAt: "2027-03-31T08:30:00.000Z" });
    expect((await count(11, janUser)).body.entitlements.ocr.used).toBe(1);

    vi.setSystemTime(new Date("2027-03-28T08:30:00.000Z"));
    janUser = await api.signIn("jan31");
    expect((await read(janUser)).ocr).toMatchObject({ used: 1, resetsAt: "2027-03-31T08:30:00.000Z" });

    vi.setSystemTime(new Date("2027-03-31T08:30:00.000Z"));
    janUser = await api.signIn("jan31");
    expect((await read(janUser)).ocr).toMatchObject({ used: 0, resetsAt: "2027-04-30T08:30:00.000Z" });

    vi.setSystemTime(new Date("2027-04-30T08:30:00.000Z"));
    janUser = await api.signIn("jan31");
    expect((await read(janUser)).ocr).toMatchObject({ used: 0, resetsAt: "2027-05-31T08:30:00.000Z" });

    // Leap year: 2028-01-31 -> 2028-02-29 -> 2028-03-31
    vi.setSystemTime(new Date("2028-01-31T08:30:00.000Z"));
    let leapJanUser = await api.signIn("jan31-leap");
    expect((await read(leapJanUser)).ocr.resetsAt).toBe("2028-02-29T08:30:00.000Z");

    vi.setSystemTime(new Date("2028-02-28T12:00:00.000Z"));
    leapJanUser = await api.signIn("jan31-leap");
    expect((await read(leapJanUser)).ocr.resetsAt).toBe("2028-02-29T08:30:00.000Z");

    vi.setSystemTime(new Date("2028-02-29T08:30:00.000Z"));
    leapJanUser = await api.signIn("jan31-leap");
    expect((await read(leapJanUser)).ocr.resetsAt).toBe("2028-03-31T08:30:00.000Z");

    // Account created on leap day: 2028-02-29 -> 2029-02-28 -> 2032-02-29
    vi.setSystemTime(new Date("2028-02-29T12:00:00.000Z"));
    let leapDayUser = await api.signIn("feb29");
    expect((await read(leapDayUser)).ocr.resetsAt).toBe("2028-03-29T12:00:00.000Z");

    vi.setSystemTime(new Date("2029-02-28T11:59:59.999Z"));
    leapDayUser = await api.signIn("feb29");
    expect((await read(leapDayUser)).ocr.resetsAt).toBe("2029-02-28T12:00:00.000Z");

    vi.setSystemTime(new Date("2029-02-28T12:00:00.000Z"));
    leapDayUser = await api.signIn("feb29");
    expect((await read(leapDayUser)).ocr.resetsAt).toBe("2029-03-29T12:00:00.000Z");

    vi.setSystemTime(new Date("2032-02-29T11:59:59.999Z"));
    leapDayUser = await api.signIn("feb29");
    expect((await read(leapDayUser)).ocr.resetsAt).toBe("2032-02-29T12:00:00.000Z");

    vi.setSystemTime(new Date("2032-02-29T12:00:00.000Z"));
    leapDayUser = await api.signIn("feb29");
    expect((await read(leapDayUser)).ocr.resetsAt).toBe("2032-03-29T12:00:00.000Z");
  });

  it("logs and falls back to calendar month when created_at is missing or invalid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-20T10:00:00.000Z") });
    const bad = await api.signIn("bad-date");
    api.db.sqlite.prepare("UPDATE users SET created_at = '' WHERE id = ?").run(bad.id);
    const entitlements = await read(bad);
    expect(entitlements.ocr.resetsAt).toBe("2027-02-01T00:00:00.000Z");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("createdAt"));
    warn.mockRestore();
  });

  it("keeps counting a scan when server clock skews slightly before created_at", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-15T10:00:05.000Z") });
    const skewed = await api.signIn("skewed");
    vi.setSystemTime(new Date("2027-01-15T10:00:00.000Z"));
    expect((await count(1, skewed)).body.entitlements.ocr).toMatchObject({
      used: 1,
      resetsAt: "2027-01-15T10:00:05.000Z",
    });
  });

  it("have no limit on a paid plan, and what was read there does not use up the free ones later", async () => {
    plan("pro");
    await use(12);
    expect(await read()).toMatchObject({ plan: "pro", ocr: { used: 0, limit: null } });
    plan("free");
    expect((await count(30)).body.entitlements.ocr).toMatchObject({ used: 1, limit: 10 });
  });

  it("stay used up through an upgrade that ends in the same month", async () => {
    await use(10);
    plan("pro");
    expect((await count(11)).status).toBe(200);
    plan("free");
    expect((await count(12)).status).toBe(402);
  });

  it("are counted per person, and need a valid id and a session", async () => {
    const other = await api.signIn("bob");
    await use(10);
    expect((await count(1, other)).body.entitlements.ocr.used).toBe(1);
    expect((await user.send("POST", "/ocr-scans", { id: "x" })).status).toBe(400);
    expect((await api.send("POST", "/ocr-scans", { body: { id: idOf(1) } })).status).toBe(401);
    expect((await api.send("GET", "/entitlements")).status).toBe(401);
  });

  it("answer 503 and count nothing while the database is away, and go on after", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await count(1)).status).toBe(503);
    api.db.outage = null;
    expect((await read()).ocr.used).toBe(0);
    expect((await count(1)).body.entitlements.ocr.used).toBe(1);
    quiet.mockRestore();
  });
});

describe("the free plan", () => {
  it("has no AI, even with a key set up", async () => {
    api.env.GPUNET_API_KEY = "key";
    const called = vi.spyOn(globalThis, "fetch");
    await user.send("PUT", "/company-profile", { company: "A", offering: "B", idealCustomer: "" });
    for (const [path, body] of [
      ["/ai/scan", { id: idOf(1), image: { mimeType: "image/jpeg", data: "/9j/AAAA" } }],
      ["/ai/score-lead", { id: idOf(2), name: "Meera" }],
      ["/ai/company-profile", { company: "Northline" }],
    ] as const) {
      const reply = await user.send("POST", path, body);
      expect([path, reply.status, reply.body.error.code]).toEqual([path, 402, "plan_required"]);
    }
    expect(called).not.toHaveBeenCalled();
    called.mockRestore();
  });

  it("writes and sends no mail, but a sequence from a paid time can still be read and stopped", async () => {
    const mail = new MockMailProvider();
    setMailProviderFactory(() => mail);
    await user.send("POST", "/leads", leadInput(idOf(1)));
    const start = () => user.send("POST", `/leads/${idOf(1)}/sequence`);
    expect((await start()).body.error.code).toBe("plan_required");

    plan("pro");
    const { id } = (await start()).body.sequence;
    plan("free");
    expect((await user.send("PATCH", `/sequences/${id}/steps/0`, { subject: "Hi" })).status).toBe(402);
    expect((await user.send("POST", `/sequences/${id}/steps/0/send`)).status).toBe(402);
    expect(mail.sent).toEqual([]);
    expect((await user.send("GET", "/sequences")).body.sequences).toHaveLength(1);
    expect((await user.send("POST", `/sequences/${id}/stop`)).status).toBe(200);
  });
});

describe("a member of a running team", () => {
  let owner: Person;
  beforeEach(async () => {
    api.env.WORKSPACES_ENABLED = "true";
    owner = await api.signIn("owner");
    plan("team", owner);
    const ws = (await owner.send("POST", "/workspaces", { name: "Expo" })).body.workspace.id;
    await owner.send("POST", `/workspaces/${ws}/invites`, { email: "asha@example.com" });
    await user.send("POST", "/leads", leadInput(idOf(1)));
    await user.send("POST", `/workspaces/${ws}/join`);
  });

  it("scans without a limit, writes mail, and shares the owner's AI quota pool", async () => {
    expect(await read()).toMatchObject({ plan: "free", hasTeamAccess: true, ocr: { limit: null } });
    await use(11);
    expect((await user.send("POST", `/leads/${idOf(1)}/sequence`)).status).toBe(201);
    // Shares the owner's Team AI quota pool instead of returning plan_required.
    expect((await user.send("GET", "/ai/quota")).body.quota).toMatchObject({
      used: 0,
      limit: 1000,
      shared: true,
      teamName: "Expo",
    });
    expect((await user.send("POST", "/ai/score-lead", { name: "Meera" })).body.error.code).toBe("profile_required");
  });

  it("is back on the free plan as soon as the owner's Team plan ends", async () => {
    for (const ended of ["pro", "free"]) {
      plan(ended, owner);
      expect(await read()).toMatchObject({ hasTeamAccess: false, ocr: { limit: 10 } });
      expect((await user.send("POST", `/leads/${idOf(1)}/sequence`)).status).toBe(402);
    }
    plan("team", owner);
    expect((await read()).hasTeamAccess).toBe(true);
    api.env.WORKSPACES_ENABLED = "false";
    expect((await read()).hasTeamAccess).toBe(false);
  });
});
