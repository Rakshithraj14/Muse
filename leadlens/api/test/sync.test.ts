import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApi, eventInput, idOf, leadInput, type Send } from "./helpers";

let api: ReturnType<typeof createApi>;
let asha: Send;
let ashaId: string;
let ravi: Send;

beforeEach(async () => {
  api = createApi();
  ({ send: asha, id: ashaId } = await api.signIn("asha"));
  ({ send: ravi } = await api.signIn("ravi"));
});

const LEAD = idOf(1);
const EVENT = idOf(9);
const at = (minute: number) => `2026-12-02T10:${String(minute).padStart(2, "0")}:00.000Z`;

describe("leads", () => {
  it("creates, reads, changes and deletes", async () => {
    const created = await asha("POST", "/leads", leadInput(LEAD, { name: "  Asha Rao " }));
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      ...leadInput(LEAD),
      followUpDate: null,
      photoKey: null,
      workspaceId: null,
      scannedBy: ashaId,
      scoreRating: null,
      scorePoints: null,
      scoreWhy: null,
      scorePitch: null,
      scoreBreakdown: null,
      scoreProfileHash: null,
      voiceNotes: null,
      isFavorite: false,
      archivedAt: null,
      version: 1,
      deletedAt: null,
    });
    expect((await asha("GET", `/leads/${LEAD}`)).body).toEqual(created.body);

    const edited = await asha("PATCH", `/leads/${LEAD}`, { status: "contacted", version: 1, updatedAt: at(1) });
    expect(edited).toMatchObject({ status: 200, body: { status: "contacted", name: "Asha Rao", updatedAt: at(1), version: 2 } });

    const deleted = await asha("DELETE", `/leads/${LEAD}?version=2`);
    expect(deleted).toMatchObject({ status: 200, body: { id: LEAD, version: 3 } });
    expect(deleted.body.deletedAt).not.toBeNull();
    expect((await asha("GET", `/leads/${LEAD}`)).status).toBe(404);
    // Repeated because the first answer got lost.
    expect(await asha("DELETE", `/leads/${LEAD}?version=2`)).toMatchObject({ status: 200, body: deleted.body });
    expect(await asha("PATCH", `/leads/${LEAD}`, { name: "X", version: 3, updatedAt: at(9) })).toMatchObject({ status: 410, body: { current: { id: LEAD } } });
    expect((await asha("POST", "/leads", leadInput(LEAD))).status).toBe(410);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["name is missing", { name: undefined }, "name"],
    ["status is missing", { status: undefined }, "status"],
    ["status is unknown", { status: "won" }, "status"],
    ["eventId is missing", { eventId: undefined }, "eventId"],
    ["updatedAt is missing", { updatedAt: undefined }, "updatedAt"],
    ["updatedAt is no time", { updatedAt: "yesterday" }, "updatedAt"],
    ["id is not one of ours", { id: "../users" }, "id"],
    ["phone is null", { phone: null }, "phone"],
    ["notes are too long", { notes: "x".repeat(10_001) }, "notes"],
    ["a photo is sent along", { thumbnail: "data:image/jpeg;base64,AA" }, ""],
    ["a photo key is forged", { photoKey: "someone/else.jpg" }, ""],
  ])("rejects a lead when %s", async (_case, changes, path) => {
    const reply = await asha("POST", "/leads", leadInput(LEAD, changes));
    expect(reply).toMatchObject({ status: 400, body: { error: { code: "invalid_request" } } });
    expect(reply.body.issues.map((issue: { path: string }) => issue.path)).toContain(path);
    expect((await asha("GET", "/leads")).body.items).toEqual([]);
  });

  it("needs a contact detail, also after an edit", async () => {
    const blank = { name: " ", phone: "", email: "", company: "", website: "" };
    expect((await asha("POST", "/leads", leadInput(LEAD, { ...blank, notes: "met" }))).status).toBe(422);
    await asha("POST", "/leads", leadInput(LEAD, { ...blank, name: "Asha", phone: "123" }));
    // Each edit alone is fine; both together would leave nothing.
    const replies = await Promise.all([
      asha("PATCH", `/leads/${LEAD}`, { name: "", version: 1, updatedAt: at(1) }),
      asha("PATCH", `/leads/${LEAD}`, { phone: "", version: 1, updatedAt: at(2) }),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 422]);
  });

  describe("with an edit of an older copy", () => {
    const refusal = { status: 422, body: { error: { code: "contact_required" } } };
    const edit = (changes: Record<string, unknown>, updatedAt: string, version = 1) =>
      asha("PATCH", `/leads/${LEAD}`, { ...changes, version, updatedAt });

    beforeEach(async () => {
      await asha("POST", "/leads", leadInput(LEAD, { name: "Asha", phone: "123", email: "", company: "" }));
    });

    it.each([
      ["earlier", at(1)],
      ["later", at(3)],
      ["from a clock that is ahead", "2099-01-01T00:00:00.000Z"],
    ])("refuses to clear the last contact detail if the edit is %s", async (_case, time) => {
      const first = await edit({ phone: "" }, at(2));
      expect(first.status).toBe(200);
      expect(await edit({ name: " " }, time)).toMatchObject(refusal);
      expect((await asha("GET", `/leads/${LEAD}`)).body).toEqual(first.body);
    });

    it.each([
      ["earlier", at(1)],
      ["later", at(3)],
    ])("refuses it if the other edit lands between its read and its write, and it is %s", async (_case, time) => {
      api.db.before("UPDATE", () =>
        api.db.sqlite.exec(`UPDATE leads SET phone = '', version = 2, updated_at = '${at(2)}'`),
      );
      expect(await edit({ name: "" }, time)).toMatchObject(refusal);
      expect((await asha("GET", `/leads/${LEAD}`)).body).toMatchObject({ name: "Asha", phone: "", version: 2 });
    });

    it("is a conflict if a contact detail stays", async () => {
      const first = await edit({ notes: "met" }, at(2));
      expect(await edit({ name: "" }, at(1))).toMatchObject({ status: 409, body: { current: first.body } });
    });

    it("is a conflict, whatever else is wrong with it", async () => {
      const first = await edit({ notes: "met" }, at(2));
      for (const changes of [{ scoreWhy: "Good fit" }, { eventId: EVENT }]) {
        expect(await edit(changes, at(1))).toMatchObject({ status: 409, body: { current: first.body } });
        expect((await edit(changes, at(1), 2)).status).toBe(422);
      }
    });

    it("accepts a repeated edit that cleared a detail", async () => {
      const first = await edit({ name: "" }, at(2));
      expect(await edit({ name: "" }, at(2))).toMatchObject({ status: 200, body: first.body });
    });

    it("says that the lead is deleted rather than what is wrong with the edit", async () => {
      await asha("DELETE", `/leads/${LEAD}?version=1`);
      expect(await edit({ name: "", phone: "" }, at(1))).toMatchObject({ status: 410, body: { current: { id: LEAD } } });
    });

    it("tells another user nothing", async () => {
      await edit({ phone: "" }, at(2));
      for (const version of [1, 2]) {
        const body = { name: "", phone: "", version, updatedAt: at(1) };
        const reply = await ravi("PATCH", `/leads/${LEAD}`, body);
        expect(reply.status).toBe(404);
        expect(reply.body).toEqual((await ravi("PATCH", `/leads/${idOf(404)}`, body)).body);
      }
    });
  });

  it("needs the version and time of an edit, and the version of a deletion", async () => {
    await asha("POST", "/leads", leadInput(LEAD));
    expect((await asha("PATCH", `/leads/${LEAD}`, { name: "X", updatedAt: at(1) })).status).toBe(400);
    expect((await asha("PATCH", `/leads/${LEAD}`, { name: "X", version: 1 })).status).toBe(400);
    expect((await asha("DELETE", `/leads/${LEAD}`)).status).toBe(400);
  });

  it("rejects a body that is too large", async () => {
    expect((await asha("POST", "/leads", leadInput(LEAD, { notes: "x".repeat(450_000) }))).status).toBe(413);
  });
});

describe("another user", () => {
  it("cannot see, change or delete a lead or event", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    const lead = (await asha("POST", "/leads", leadInput(LEAD, { eventId: EVENT }))).body;
    for (const path of [`/leads/${LEAD}`, `/events/${EVENT}`]) {
      expect((await ravi("GET", path)).status).toBe(404);
      expect((await ravi("PATCH", path, { name: "Mine", version: 1, updatedAt: at(1) })).status).toBe(404);
      expect((await ravi("DELETE", `${path}?version=1`)).status).toBe(404);
    }
    expect((await ravi("GET", "/leads")).body.items).toEqual([]);
    expect((await ravi("GET", "/events")).body.items).toEqual([]);
    expect((await asha("GET", `/leads/${LEAD}`)).body).toEqual(lead);
  });

  it("can use the same id without touching or noticing the other lead", async () => {
    const lead = (await asha("POST", "/leads", leadInput(LEAD))).body;
    expect((await ravi("POST", "/leads", leadInput(LEAD, { name: "Other" }))).status).toBe(201);
    expect((await asha("GET", `/leads/${LEAD}`)).body).toEqual(lead);
  });

  it("cannot attach a lead to someone else's event", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    expect((await ravi("POST", "/leads", leadInput(LEAD, { eventId: EVENT }))).status).toBe(422);
    await ravi("POST", "/leads", leadInput(LEAD));
    expect((await ravi("PATCH", `/leads/${LEAD}`, { eventId: EVENT, version: 1, updatedAt: at(1) })).status).toBe(422);
  });

  it("keeps their leads when an event with the same id is deleted", async () => {
    for (const user of [asha, ravi]) {
      await user("POST", "/events", eventInput(EVENT));
      await user("POST", "/leads", leadInput(LEAD, { eventId: EVENT }));
    }
    await asha("DELETE", `/events/${EVENT}?version=1`);
    expect((await ravi("GET", `/leads/${LEAD}`)).body).toMatchObject({ eventId: EVENT, version: 1 });
  });
});

describe("creating twice", () => {
  it("saves one lead when the same request arrives in parallel", async () => {
    const replies = await Promise.all([1, 2, 3, 4].map(() => asha("POST", "/leads", leadInput(LEAD))));
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(replies.map((reply) => JSON.stringify(reply.body))).size).toBe(1);
    expect((await asha("GET", "/leads")).body.items).toHaveLength(1);
  });

  it("does not hide that the details differ", async () => {
    await asha("POST", "/leads", leadInput(LEAD));
    const reply = await asha("POST", "/leads", leadInput(LEAD, { name: "Edited meanwhile" }));
    expect(reply).toMatchObject({ status: 409, body: { current: { name: "Asha Rao", version: 1 } } });
  });
});

describe("conflicting edits", () => {
  const edit = (name: string, updatedAt: string, version = 1) =>
    asha("PATCH", `/leads/${LEAD}`, { name, version, updatedAt });

  beforeEach(async () => {
    await asha("POST", "/leads", leadInput(LEAD));
  });

  it("lets the later edit win, whichever arrives first", async () => {
    expect((await edit("Early", at(1))).status).toBe(200);
    expect(await edit("Late", at(2))).toMatchObject({ status: 200, body: { name: "Late", version: 3 } });
    expect(await edit("Middle", at(1))).toMatchObject({ status: 409, body: { current: { name: "Late", version: 3 } } });
  });

  it("ends the same when the edits run at once", async () => {
    const replies = await Promise.all([3, 1, 4, 2].map((minute) => edit(`Edit ${minute}`, at(minute))));
    expect(replies[2]!.status).toBe(200);
    for (const { status } of replies) expect([200, 409]).toContain(status);
    expect((await asha("GET", `/leads/${LEAD}`)).body).toMatchObject({ name: "Edit 4", updatedAt: at(4) });
  });

  it("keeps both of two parallel edits to different fields if the later one lands second", async () => {
    // Another request changes the phone between this one's read and its write.
    api.db.before("UPDATE", () =>
      api.db.sqlite.exec(`UPDATE leads SET phone = '555', version = 2, updated_at = '${at(1)}'`),
    );
    expect(await edit("Late", at(2))).toMatchObject({ status: 200, body: { name: "Late", phone: "555", version: 3 } });
  });

  it("refuses an older edit that is overtaken between its read and its write", async () => {
    api.db.before("UPDATE", () =>
      api.db.sqlite.exec(`UPDATE leads SET name = 'Late', version = 2, updated_at = '${at(2)}'`),
    );
    expect(await edit("Early", at(1))).toMatchObject({ status: 409, body: { current: { name: "Late" } } });
  });

  it("accepts a repeated edit without saving it again", async () => {
    const first = await edit("Late", at(2));
    expect(await edit("Late", at(2))).toMatchObject({ status: 200, body: first.body });
  });

  it("accepts an edit of the latest copy from a clock that is behind", async () => {
    expect(await edit("Behind", "2020-01-01T00:00:00.000Z")).toMatchObject({ status: 200, body: { name: "Behind", updatedAt: "2026-12-01T09:00:00.000Z" } });
  });

  it("does not let a clock that is ahead win forever", async () => {
    const { body } = await edit("Ahead", "2099-01-01T00:00:00.000Z");
    expect(Date.parse(body.updatedAt)).toBeLessThanOrEqual(Date.now());
  });

  it("does not let a repeated edit from a clock that is ahead beat a newer one", async () => {
    const ahead = new Date(Date.now() + 30 * 60_000).toISOString();
    expect((await edit("Ahead", ahead)).status).toBe(200);
    const second = await edit("Newer", new Date().toISOString(), 2);
    expect(second.status).toBe(200);
    expect(await edit("Ahead", ahead)).toMatchObject({ status: 409, body: { current: { name: "Newer" } } });
    // Having seen the newer copy, the device may still change it.
    expect((await edit("Ahead", ahead, second.body.version)).status).toBe(200);
  });

  it("remembers a later edit that chose the value already saved", async () => {
    await edit("Same", at(1));
    expect(await edit("Same", at(3))).toMatchObject({ status: 200, body: { updatedAt: at(3) } });
    expect(await edit("Offline", at(2))).toMatchObject({ status: 409, body: { current: { name: "Same" } } });
  });

  it("accepts an edit without changes", async () => {
    expect(await asha("PATCH", `/leads/${LEAD}`, { version: 1, updatedAt: at(1) })).toMatchObject({ status: 200, body: { version: 1 } });
  });

  it("does not delete an edit the device has not seen", async () => {
    await edit("Late", at(2));
    expect(await asha("DELETE", `/leads/${LEAD}?version=1`)).toMatchObject({ status: 409, body: { current: { name: "Late", version: 2 } } });
    api.db.before("UPDATE", () => api.db.sqlite.exec("UPDATE leads SET name = 'Later', version = 3"));
    expect(await asha("DELETE", `/leads/${LEAD}?version=2`)).toMatchObject({ status: 409, body: { current: { name: "Later" } } });
  });

  it("gives up with a retry instead of looping when the lead keeps changing", async () => {
    const interrupt = () => {
      api.db.sqlite.exec("UPDATE leads SET version = version + 1");
      api.db.before("UPDATE", interrupt);
    };
    api.db.before("UPDATE", interrupt);
    expect(await edit("Late", at(2))).toMatchObject({ status: 503, body: { error: { code: "busy" } } });
  });
});

describe("events", () => {
  it("creates, changes and lists", async () => {
    expect(await asha("POST", "/events", eventInput(EVENT))).toMatchObject({
      status: 201,
      body: { ...eventInput(EVENT), posterKey: null, version: 1, deletedAt: null },
    });
    expect(await asha("PATCH", `/events/${EVENT}`, { location: "Mumbai", version: 1, updatedAt: at(1) })).toMatchObject({ status: 200, body: { location: "Mumbai", name: "Textile Expo" } });
    expect((await asha("GET", "/events")).body.items).toHaveLength(1);
  });

  it.each([{ name: " " }, { date: "2026-02-30" }, { date: "" }, { location: undefined }, { poster: "data:" }])(
    "rejects an event with %o",
    async (changes) => {
      expect((await asha("POST", "/events", eventInput(EVENT, changes))).status).toBe(400);
    },
  );

  it("frees its leads when deleted, and other devices hear about it", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    for (const n of [1, 2, 3]) await asha("POST", "/leads", leadInput(idOf(n), { eventId: n < 3 ? EVENT : null }));
    const { cursor } = (await asha("GET", "/leads")).body;

    expect((await asha("DELETE", `/events/${EVENT}?version=1`)).status).toBe(200);
    const changes = (await asha("GET", `/leads?after=${cursor}`)).body.items;
    expect(changes).toMatchObject([1, 2].map((n) => ({ id: idOf(n), eventId: null, updatedAt: leadInput("").updatedAt })));
  });

  it("changes nothing when an outdated deletion fails", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    await asha("POST", "/leads", leadInput(LEAD, { eventId: EVENT }));
    api.db.before("UPDATE", () => api.db.sqlite.exec("UPDATE events SET version = 2"));
    expect((await asha("DELETE", `/events/${EVENT}?version=1`)).status).toBe(409);
    expect((await asha("GET", `/leads/${LEAD}`)).body.eventId).toBe(EVENT);
  });

  it("refuses a lead that arrives before its event, then takes it", async () => {
    const lead = leadInput(LEAD, { eventId: EVENT });
    expect(await asha("POST", "/leads", lead)).toMatchObject({ status: 422, body: { error: { code: "event_not_found" } } });
    await asha("POST", "/events", eventInput(EVENT));
    expect((await asha("POST", "/leads", lead)).status).toBe(201);
  });

  it("never leaves a lead in an event that is deleted at the same moment", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    await asha("POST", "/leads", leadInput(LEAD));
    const removal = `UPDATE events SET deleted_at = '${at(1)}', version = 2`;
    api.db.before("INSERT", () => api.db.sqlite.exec(removal));
    expect((await asha("POST", "/leads", leadInput(idOf(2), { eventId: EVENT }))).status).toBe(422);
    api.db.sqlite.exec("UPDATE events SET deleted_at = NULL");
    api.db.before("UPDATE", () => api.db.sqlite.exec(removal));
    expect((await asha("PATCH", `/leads/${LEAD}`, { eventId: EVENT, version: 1, updatedAt: at(2) })).status).toBe(422);
  });
});

describe("fetching changes", () => {
  it("pages through everything once, deletions included", async () => {
    for (let n = 1; n <= 5; n++) await asha("POST", "/leads", leadInput(idOf(n)));
    await asha("DELETE", `/leads/${idOf(2)}?version=2`);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let more = true; more; ) {
      const { body } = await asha("GET", `/leads?limit=2${cursor ? `&after=${cursor}` : ""}`);
      seen.push(...body.items.map((item: { id: string }) => item.id));
      ({ cursor, hasMore: more } = body);
    }
    expect(seen).toEqual([1, 3, 4, 5, 2].map(idOf));
    expect((await asha("GET", `/leads?after=${cursor}`)).body).toEqual({ items: [], cursor, hasMore: false });
  });

  it("does not skip leads that changed together when a page ends between them", async () => {
    await asha("POST", "/events", eventInput(EVENT));
    for (let n = 1; n <= 3; n++) await asha("POST", "/leads", leadInput(idOf(n), { eventId: EVENT }));
    await asha("DELETE", `/events/${EVENT}?version=1`);
    const first = (await asha("GET", "/leads?limit=2")).body;
    const second = (await asha("GET", `/leads?limit=2&after=${first.cursor}`)).body;
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual([1, 2, 3].map(idOf));
  });

  it("delivers an offline edit that arrives long after it was made", async () => {
    await asha("POST", "/leads", leadInput(idOf(1)));
    await asha("POST", "/leads", leadInput(idOf(2), { updatedAt: at(30) }));
    const { cursor } = (await asha("GET", "/leads")).body;
    await asha("PATCH", `/leads/${idOf(1)}`, { name: "Offline", version: 1, updatedAt: at(1) });
    expect((await asha("GET", `/leads?after=${cursor}`)).body.items).toMatchObject([{ name: "Offline" }]);
  });

  it("rejects a bad cursor or limit", async () => {
    for (const query of ["after=1", "after=x.y", "limit=0", "limit=501", "limit=many"]) {
      expect((await asha("GET", `/leads?${query}`)).status).toBe(400);
    }
  });
});

describe("when D1 fails", () => {
  it.each([
    new Error("D1_ERROR: Network connection lost."),
    // The connection itself broke, so the D1 client had no chance to add its prefix.
    new Error("Network connection lost."),
    Object.assign(new Error("internal error; reference = abc"), { retryable: true }),
  ])("asks to retry during an outage, then carries on: %s", async (outage) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = outage;
    const reply = await asha("POST", "/leads", leadInput(LEAD));
    expect(reply).toMatchObject({ status: 503, body: { error: { code: "database_unavailable" } } });
    expect(reply.headers.get("Retry-After")).toBe("5");
    api.db.outage = null;
    expect((await asha("POST", "/leads", leadInput(LEAD))).status).toBe(201);
    log.mockRestore();
  });

  it("does not leak details of a broken query", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.sqlite.exec("DROP TABLE leads");
    const reply = await asha("GET", "/leads");
    expect(reply.status).toBe(500);
    expect(JSON.stringify(reply.body)).not.toContain("leads");
    log.mockRestore();
  });
});

it("needs a session on every lead and event route", async () => {
  for (const path of ["/leads", "/events"]) {
    for (const [method, target] of [["GET", path], ["POST", path], ["GET", `${path}/${LEAD}`], ["PATCH", `${path}/${LEAD}`], ["DELETE", `${path}/${LEAD}`]] as const) {
      expect((await api.send(method, target)).status).toBe(401);
    }
  }
});
