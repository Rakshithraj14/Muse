import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi, idOf, leadInput } from "./helpers";

const CARD = {
  slug: "asha-rao", visibility: "public", hiddenFields: [], leadForm: true,
  name: "Asha Rao", title: "Founder", company: "Rao Looms", phone: "+91 98450 12345",
  email: "asha@raolooms.in", website: "www.raolooms.in", location: "Surat", bio: "Looms that last.",
};
const VISITOR = {
  id: idOf(1), name: "Meera Nair", phone: "", email: "meera@northline.in", company: "Northline", note: "Call me on Monday",
};

let api: ReturnType<typeof createApi>;
let owner: Awaited<ReturnType<typeof api.signIn>>;

const save = (changes = {}) => owner.send("PUT", "/card", { ...CARD, ...changes });
const view = (slug = CARD.slug) => api.send("GET", `/public/cards/${slug}`);
const leave = (changes = {}, address?: string) =>
  api.send("POST", `/public/cards/${CARD.slug}/leads`, {
    body: { ...VISITOR, ...changes },
    headers: address ? { "CF-Connecting-IP": address } : {},
  });
const leads = async () => (await owner.send("GET", "/leads")).body.items;
const givePlan = () => api.db.sqlite.exec("UPDATE users SET plan = 'pro'");

beforeEach(async () => {
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  api = createApi();
  owner = await api.signIn("asha");
  givePlan();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the user's card", () => {
  it("is created, read, changed and deleted", async () => {
    expect((await owner.send("GET", "/card")).body).toEqual({ card: null });
    expect((await save()).body.card).toEqual(CARD);
    expect((await save({ title: "CEO", slug: "asha" })).body.card).toMatchObject({ title: "CEO", slug: "asha" });
    expect((await owner.send("GET", "/card")).body.card.title).toBe("CEO");
    expect((await view()).status).toBe(404);
    expect((await owner.send("DELETE", "/card")).status).toBe(200);
    expect((await owner.send("DELETE", "/card")).status).toBe(200);
    expect((await view("asha")).status).toBe(404);
  });

  it("needs a session, and a paid plan to be changed", async () => {
    expect((await api.send("PUT", "/card", { body: CARD })).status).toBe(401);
    await save();
    api.db.sqlite.exec("UPDATE users SET plan = 'free'");
    expect(await save()).toMatchObject({ status: 402, body: { error: { code: "plan_required" } } });
    // A printed QR code keeps working.
    expect((await view()).status).toBe(200);
    expect((await owner.send("DELETE", "/card")).status).toBe(200);
  });

  it("gives an address to one of two users who want it at the same moment", async () => {
    const other = await api.signIn("ravi");
    givePlan();
    const replies = await Promise.all([save(), other.send("PUT", "/card", { ...CARD, name: "Ravi" })]);
    expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(replies.find(({ status }) => status === 409)!.body.error.code).toBe("slug_taken");
  });

  it("is created once by two devices at the same moment", async () => {
    const replies = await Promise.all([save(), save({ title: "CEO" })]);
    expect(replies.map(({ status }) => status)).toEqual([200, 200]);
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM cards").get()).toEqual({ n: 1 });
  });

  it.each([
    [{ slug: "As" }], [{ slug: "Asha" }], [{ slug: "asha--rao" }], [{ slug: "-asha" }], [{ slug: "a/b/c" }],
    [{ name: "" }], [{ visibility: "secret" }], [{ hiddenFields: ["name"] }], [{ email: "asha" }],
    [{ website: "javascript:alert(1)" }], [{ website: "https://bank.com@evil.com" }], [{ website: "data:text/html,x" }],
    [{ extra: 1 }],
  ])("refuses %j", async (changes) => expect((await save(changes)).status).toBe(400));

  it.each(["", "raolooms.in", "https://raolooms.in/a?b=c#d", "http://raolooms.in:8080"])(
    "accepts the website %j",
    async (website) => expect((await save({ website })).status).toBe(200),
  );
});

describe("the public card", () => {
  it("shows the card and nothing about the account", async () => {
    await save();
    const { visibility: _v, hiddenFields: _h, ...shown } = CARD;
    expect((await view()).body).toEqual({ ...shown, isListed: true });
    expect((await view("ASHA-RAO")).status).toBe(200);
  });

  it("leaves hidden fields empty without telling that they exist", async () => {
    await save({ hiddenFields: ["phone", "email"] });
    const { body } = await view();
    expect(body).toMatchObject({ phone: "", email: "", company: "Rao Looms" });
    expect(JSON.stringify(body)).not.toMatch(/98450|asha@|hidden/);
    expect((await owner.send("GET", "/card")).body.card.phone).toBe(CARD.phone);
  });

  it("is not listed when unlisted, and looks missing when private", async () => {
    await save({ visibility: "unlisted" });
    expect((await view()).body.isListed).toBe(false);
    await save({ visibility: "private" });
    const [hidden, missing] = [await view(), await view("nobody-here")];
    expect(hidden).toMatchObject({ status: 404, body: missing.body });
    expect((await leave()).status).toBe(404);
  });

  it("answers odd addresses and an outage properly", async () => {
    expect((await view("%F0%9F%98%80")).status).toBe(404);
    expect((await view("'%20OR%201=1--")).status).toBe(404);
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await view()).status).toBe(503);
  });
});

describe("a visitor's details", () => {
  beforeEach(async () => void (await save()));

  it("become a lead that the owner's devices sync", async () => {
    expect(await leave()).toMatchObject({ status: 201, body: { received: true } });
    expect(await leads()).toMatchObject([
      { name: "Meera Nair", email: "meera@northline.in", company: "Northline", status: "follow-up",
        notes: "From your card /c/asha-rao.\n\nCall me on Monday", version: 1, scannedBy: owner.id },
    ]);
  });

  it("make one lead when sent again, also at the same moment", async () => {
    const replies = await Promise.all([leave(), leave(), leave()]);
    await leave();
    expect(replies.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(await leads()).toHaveLength(1);
  });

  it("make one lead each when different people send at the same moment", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => leave({ id: idOf(i), name: `Visitor ${i}` })));
    const versions = (await leads()).map((lead: any) => lead.version);
    expect(new Set(versions).size).toBe(8);
  });

  it("do not bring back or reveal a lead that the owner changed or deleted", async () => {
    await leave();
    const [lead] = await leads();
    const edit = { version: 1, updatedAt: new Date().toISOString(), notes: "Secret: pays late" };
    await owner.send("PATCH", `/leads/${lead.id}`, edit);
    expect(await leave()).toMatchObject({ status: 201, body: { received: true } });
    await owner.send("DELETE", `/leads/${lead.id}?version=2`);
    const again = await leave();
    expect(again.body).toEqual({ received: true });
    expect((await leads()).filter((item: any) => !item.deletedAt)).toEqual([]);
  });

  it("cannot reach a lead the owner already has by using its id", async () => {
    await owner.send("POST", "/leads", leadInput(idOf(1), { notes: "Secret" }));
    expect((await leave({ id: idOf(1) })).body).toEqual({ received: true });
    expect(await leads()).toHaveLength(2);
  });

  it("are saved by the next try when the database fails in between", async () => {
    // Counted, but the lead itself was not saved.
    api.db.before("INSERT INTO leads", () => {
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      setTimeout(() => (api.db.outage = null), 20);
      throw new Error("D1_ERROR: Network connection lost.");
    });
    expect((await leave()).status).toBe(503);
    await vi.waitFor(async () => expect((await leave()).status).toBe(201));
    expect(await leads()).toHaveLength(1);
  });

  it("are refused when the form is off, or incomplete", async () => {
    expect(await leave({ email: "" })).toMatchObject({
      status: 400, body: { issues: [{ path: "phone", message: "Enter a phone number or an email" }] },
    });
    expect((await leave({ name: " ", email: "" })).body.issues.map((issue: any) => issue.path)).toEqual(["name", "phone"]);
    expect((await leave({ email: "meera" })).status).toBe(400);
    expect((await leave({ phone: "12" })).status).toBe(400);
    await save({ leadForm: false });
    expect((await leave()).body.error.code).toBe("form_closed");
    expect(await leads()).toEqual([]);
  });

  it("are limited per sender and hour, also in parallel, but not for others", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z"), toFake: ["Date"] });
    const replies = await Promise.all(Array.from({ length: 70 }, (_, i) => leave({ id: idOf(i) }, "203.0.113.7")));
    expect(replies.filter(({ status }) => status === 201)).toHaveLength(60);
    expect(replies.filter(({ status }) => status === 429)).toHaveLength(10);
    expect((await leave({ id: idOf(100) }, "203.0.113.8")).status).toBe(201);
    vi.setSystemTime(new Date("2026-12-31T10:00:01.000Z"));
    expect((await leave({ id: idOf(101) }, "203.0.113.7")).status).toBe(201);
    expect(JSON.stringify(api.db.sqlite.prepare("SELECT * FROM card_leads").all())).not.toContain("203.0.113");
  });

  it("are limited per IPv6 network, as one visitor has all addresses of theirs", async () => {
    const replies = await Promise.all(
      Array.from({ length: 70 }, (_, i) => leave({ id: idOf(i) }, `2001:db8:1:2:${(i + 1).toString(16)}::1`)),
    );
    expect(replies.filter(({ status }) => status === 201)).toHaveLength(60);
    expect((await leave({ id: idOf(100) }, "2001:db8:1:3::1")).status).toBe(201);
    // IPv4 written as IPv6 is not one network.
    for (let i = 1; i <= 61; i++) {
      expect((await leave({ id: idOf(200 + i) }, `::ffff:198.51.100.${i}`)).status).toBe(201);
    }
  });

  it("are limited per card and day, whoever sends them", async () => {
    const insert = api.db.sqlite.prepare("INSERT INTO card_leads VALUES (?, ?, NULL, ?)");
    for (let i = 0; i < 500; i++) insert.run(owner.id, `old-${i}`, new Date().toISOString());
    expect((await leave()).status).toBe(429);
    api.db.sqlite.exec("UPDATE card_leads SET created_at = '2020-01-01T00:00:00.000Z'");
    expect((await leave()).status).toBe(201);
  });
});
