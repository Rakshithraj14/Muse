import type { Lead } from "@leadlens/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventStore } from "../events";
import { EMPTY_FIELDS } from "../lead-fields";
import { LeadStore } from "../lead-store";
import { memoryStorage } from "../memory-storage";
import { ApiClient, ApiError, NetworkError } from "./api-client";
import { SessionStore } from "./session";
import { SyncEngine, SyncStopped } from "./sync-engine";
import { newSyncData, openSyncState } from "./sync-state";

// The real API on an in-memory database. Not imported by name, because the API's types
// (Cloudflare) and the web app's (DOM) cannot be checked together.
const files = import.meta.glob<any>("../../../../api/{test/helpers,src/auth/session}.ts");
const { createApi } = await files["../../../../api/test/helpers.ts"]!();
const { createSession } = await files["../../../../api/src/auth/session.ts"]!();

type Hook = (method: string, path: string) => void | Promise<void>;

let api: any;
/** Runs before the API sees a request; throw to lose the request. */
let before: Hook;
/** Runs after the API has answered; throw to lose only the answer. */
let after: Hook;
let requests: string[];

const fakeFetch = (async (url: string, init: RequestInit) => {
  const path = url.replace("https://api.example.com", "");
  requests.push(`${init.method} ${path.replace(/[0-9a-f]{32}/g, "ID").replace(/\?.*/, "")}`);
  await before(init.method!, path);
  const reply = await api.send(init.method, path, { body: init.body, headers: init.headers });
  await after(init.method!, path);
  return new Response(JSON.stringify(reply.body), { status: reply.status, headers: reply.headers });
}) as unknown as typeof fetch;

async function newToken(sub: string) {
  const { id } = await api.signIn(sub);
  const user = { id, email: `${sub}@example.com`, name: sub, avatarUrl: null, plan: "free", createdAt: "" };
  return { ...(await createSession(id, api.env)), user };
}

/** A browser of its own, signed in as the given user. */
async function device(sub = "asha") {
  const storage = memoryStorage();
  const leads = new LeadStore(storage);
  const events = new EventStore(storage);
  const session = new SessionStore(storage);
  const state = openSyncState(storage);
  const engine = new SyncEngine({
    api: new ApiClient("https://api.example.com", fakeFetch),
    session,
    state,
    leads,
    events,
  });
  const start = await newToken(sub);
  state.set(newSyncData(start.user));
  session.set(start);
  return {
    storage, leads, events, session, state, engine,
    sync: () => engine.run(),
    lead: (id: string) => leads.list().find((lead) => lead.id === id),
    conflicts: () => state.get()!.conflicts,
  };
}

const plain = (leads: Lead[]) =>
  leads.map(({ id, name, phone, notes, status, eventId }) => ({ id, name, phone, notes, status, eventId }));
const asha = { ...EMPTY_FIELDS, name: "Asha Rao", phone: "+91 98450 12345" };
const expo = { name: "Expo", date: "2026-12-31", location: "Surat" };
const tick = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const lose = () => {
  throw new TypeError("Failed to fetch");
};
/** Runs the hook only for the first request that matches. */
const once = (match: string, act: () => void | Promise<void>): Hook => {
  let isDone = false;
  return (method, path) => {
    if (isDone || !`${method} ${path}`.startsWith(match)) return;
    isDone = true;
    return act();
  };
};

beforeEach(() => {
  // Only the clock: the fake database needs its timers.
  vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z"), toFake: ["Date"] });
  api = createApi();
  before = after = () => {};
  requests = [];
});
afterEach(() => void vi.useRealTimers());

describe("two devices of one user", () => {
  it("end up with the same leads and events, and then have nothing to say", async () => {
    const phone = await device();
    const laptop = await device();
    const event = phone.events.add(expo);
    phone.leads.add({ ...asha, eventId: event.id, thumbnail: "photo" });
    tick();
    phone.leads.add({ ...asha, name: "Second" });
    await phone.sync();
    await laptop.sync();
    expect(plain(laptop.leads.list())).toEqual(plain(phone.leads.list()));
    expect(laptop.events.list()).toEqual(phone.events.list());
    // Photos stay where they were taken.
    expect(phone.leads.list()[1]!.thumbnail).toBe("photo");
    expect(laptop.leads.list()[1]).not.toHaveProperty("thumbnail");

    requests = [];
    await phone.sync();
    await laptop.sync();
    expect(requests).toEqual(["GET /events", "GET /leads", "GET /events", "GET /leads"]);
  });

  it("merge edits of different fields, and keep the photo", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add({ ...asha, thumbnail: "photo" });
    await phone.sync();
    await laptop.sync();
    tick();
    laptop.leads.update(id, { notes: "Call Monday" });
    tick();
    phone.leads.update(id, { status: "contacted" });
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    for (const { lead, conflicts } of [phone, laptop]) {
      expect(lead(id)).toMatchObject({ notes: "Call Monday", status: "contacted" });
      expect(conflicts()).toEqual([]);
    }
    expect(phone.lead(id)!.thumbnail).toBe("photo");
  });

  async function conflicting() {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();
    tick();
    phone.leads.update(id, { notes: "from phone", company: "Rao" });
    tick();
    laptop.leads.update(id, { notes: "from laptop" });
    await laptop.sync();
    await phone.sync();
    return { phone, laptop, id };
  }

  // Each device sends its whole list of voice notes, so one must not wipe the note of the other.
  it.each(["phone", "laptop"] as const)("keep voice notes added on both, when the %s syncs first", async (first) => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    phone.leads.addVoiceNote(id, { text: "Old" });
    await phone.sync();
    await laptop.sync();
    tick();
    phone.leads.addVoiceNote(id, { text: "From phone" });
    tick();
    laptop.leads.addVoiceNote(id, { text: "From laptop" });
    for (const one of first === "phone" ? [phone, laptop, phone] : [laptop, phone, laptop]) await one.sync();
    for (const { lead, conflicts, engine } of [phone, laptop]) {
      expect(lead(id)!.voiceNotes!.map(({ text }) => text)).toEqual(["Old", "From phone", "From laptop"]);
      expect(conflicts()).toEqual([]);
      expect(engine.pending()).toEqual({ waiting: 0, rejected: [] });
    }
  });

  it("delete a voice note on both, while the other one adds its own", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    const old = phone.leads.addVoiceNote(id, { text: "Old" })!;
    await phone.sync();
    await laptop.sync();
    tick();
    phone.leads.addVoiceNote(id, { text: "New" });
    tick();
    laptop.leads.removeVoiceNote(id, old.id);
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    for (const { lead } of [phone, laptop]) {
      expect(lead(id)!.voiceNotes!.map(({ text }) => text)).toEqual(["New"]);
    }
  });

  it("fetch voice notes that an earlier version of the app skipped, before sending one", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    phone.leads.addVoiceNote(id, { text: "From phone" });
    await phone.sync();
    await laptop.sync();
    // As the earlier version left it: the newest version confirmed, but without the field.
    laptop.state.change((data) => void delete (data.base.leads[id]!.fields as any).voiceNotes);
    laptop.leads.applySynced((items) => items.map(({ voiceNotes: _, ...lead }) => lead));
    expect(laptop.lead(id)!.voiceNotes ?? null).toBeNull();
    tick();
    laptop.leads.addVoiceNote(id, { text: "From laptop" });
    await laptop.sync();
    await phone.sync();
    for (const { lead } of [phone, laptop]) {
      expect(lead(id)!.voiceNotes!.map(({ text }) => text)).toEqual(["From phone", "From laptop"]);
    }
    requests = [];
    await laptop.sync();
    expect(requests).toEqual(["GET /events", "GET /leads"]);
  });

  it("sync a lead with as many and as long voice notes as the form allows", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    for (let i = 0; i < 50; i++) phone.leads.addVoiceNote(id, { text: "\u0928".repeat(2000) });
    await phone.sync();
    await laptop.sync();
    expect(phone.engine.pending().rejected).toEqual([]);
    expect(laptop.lead(id)!.voiceNotes).toHaveLength(50);
  });

  it("take the account's copy on a conflict and keep the lost edit for the user", async () => {
    const { phone, id } = await conflicting();
    expect(phone.lead(id)).toMatchObject({ notes: "from laptop", company: "" });
    expect(phone.conflicts()).toEqual([
      { table: "leads", id, kind: "changed", mine: { notes: "from phone", company: "Rao" } },
    ]);
    expect(phone.engine.pending().waiting).toBe(0);
  });

  it("apply the lost edit again when the user wants it", async () => {
    const { phone, laptop, id } = await conflicting();
    tick();
    phone.engine.resolve(phone.conflicts()[0]!, true);
    await phone.sync();
    await laptop.sync();
    expect(laptop.lead(id)).toMatchObject({ notes: "from phone", company: "Rao" });
    expect([...phone.conflicts(), ...laptop.conflicts()]).toEqual([]);
  });

  it("change nothing when the user keeps the account's copy", async () => {
    const { phone, id } = await conflicting();
    phone.engine.resolve(phone.conflicts()[0]!, false);
    expect(phone.lead(id)!.notes).toBe("from laptop");
    expect(phone.conflicts()).toEqual([]);
    expect(phone.engine.pending().waiting).toBe(0);
  });

  it("still offer the lost edit when the lead is deleted before the user decides", async () => {
    const { phone, laptop, id } = await conflicting();
    laptop.leads.remove(id);
    await laptop.sync();
    await phone.sync();
    expect(phone.leads.list()).toEqual([]);
    expect(phone.conflicts()).toMatchObject([{ id, kind: "deleted", item: { notes: "from phone", company: "Rao" } }]);
    phone.engine.resolve(phone.conflicts()[0]!, true);
    await phone.sync();
    await laptop.sync();
    expect(laptop.leads.list()).toMatchObject([{ notes: "from phone", company: "Rao" }]);
  });

  it("restore a deleted event together with its leads", async () => {
    const phone = await device();
    const laptop = await device();
    const event = phone.events.add(expo);
    const { id } = phone.leads.add({ ...asha, eventId: event.id });
    phone.leads.add({ ...asha, name: "Not from there" });
    await phone.sync();
    await laptop.sync();
    laptop.leads.leaveEvent(event.id);
    laptop.events.remove(event.id);
    await laptop.sync();
    tick();
    phone.events.update(event.id, { ...expo, name: "Textile Expo" });
    await phone.sync();
    expect(phone.lead(id)!.eventId).toBeNull();
    tick();
    // The storage fills up halfway. Trying again must not add a second event.
    const { setItem } = phone.storage;
    phone.storage.setItem = (key, value) => {
      if (key.startsWith("leadlens.leads")) throw new Error("QuotaExceededError");
      setItem(key, value);
    };
    expect(() => phone.engine.resolve(phone.conflicts()[0]!, true)).toThrow();
    phone.storage.setItem = setItem;
    phone.engine.resolve(phone.conflicts()[0]!, true);
    await phone.sync();
    await laptop.sync();
    expect(laptop.events.list()).toHaveLength(1);
    const restored = laptop.events.list()[0]!;
    expect(restored.name).toBe("Textile Expo");
    expect(laptop.leads.list().filter(({ eventId }) => eventId === restored.id).map((lead) => lead.id)).toEqual([id]);
  });

  it("delete on both, and a clean copy goes without a question", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();
    phone.leads.remove(id);
    await phone.sync();
    await laptop.sync();
    expect(laptop.leads.list()).toEqual([]);
    expect(laptop.conflicts()).toEqual([]);
    expect(phone.state.get()).toMatchObject({ base: { leads: {} }, removed: { leads: [] } });
  });

  it("ask about a lead that was edited here and deleted there", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add({ ...asha, thumbnail: "photo" });
    await phone.sync();
    await laptop.sync();
    laptop.leads.remove(id);
    await laptop.sync();
    tick();
    phone.leads.update(id, { notes: "important" });
    await phone.sync();
    expect(phone.leads.list()).toEqual([]);
    expect(phone.conflicts()).toMatchObject([{ id, kind: "deleted" }]);

    phone.engine.resolve(phone.conflicts()[0]!, true);
    await phone.sync();
    await laptop.sync();
    expect(phone.leads.list()).toMatchObject([{ notes: "important", thumbnail: "photo" }]);
    expect(phone.leads.list()[0]!.id).not.toBe(id);
    expect(laptop.leads.list()).toMatchObject([{ notes: "important" }]);
  });

  it("keep a lead that was deleted here but changed there, and ask", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();
    tick();
    laptop.leads.update(id, { notes: "important" });
    await laptop.sync();
    phone.leads.remove(id);
    await phone.sync();
    expect(phone.lead(id)).toMatchObject({ notes: "important" });
    expect(phone.conflicts()).toEqual([{ table: "leads", id, kind: "kept" }]);

    phone.engine.resolve(phone.conflicts()[0]!, true);
    await phone.sync();
    await laptop.sync();
    expect([phone.leads.list(), laptop.leads.list(), phone.conflicts()]).toEqual([[], [], []]);
  });

  it("keep the leads of a deleted event, also one edited offline meanwhile", async () => {
    const phone = await device();
    const laptop = await device();
    const event = phone.events.add(expo);
    const { id } = phone.leads.add({ ...asha, eventId: event.id });
    await phone.sync();
    await laptop.sync();
    tick();
    laptop.leads.update(id, { notes: "offline edit" });
    const offline = laptop.leads.add({ ...asha, name: "Scanned offline", eventId: event.id });
    tick();
    phone.leads.leaveEvent(event.id);
    phone.events.remove(event.id);
    await phone.sync();
    await laptop.sync();
    await phone.sync();
    for (const { events, lead, conflicts } of [phone, laptop]) {
      expect(events.list()).toEqual([]);
      expect(lead(id)).toMatchObject({ notes: "offline edit", eventId: null });
      expect(lead(offline.id)).toMatchObject({ eventId: null });
      expect(conflicts()).toEqual([]);
    }
  });

  it("do not send back that an event is gone", async () => {
    const phone = await device();
    const laptop = await device();
    const event = phone.events.add(expo);
    phone.leads.add({ ...asha, eventId: event.id });
    await phone.sync();
    await laptop.sync();
    phone.leads.leaveEvent(event.id);
    phone.events.remove(event.id);
    await phone.sync();
    requests = [];
    await laptop.sync();
    expect(laptop.leads.list()).toMatchObject([{ eventId: null }]);
    expect(requests).toEqual(["GET /events", "GET /leads"]);
  });

  it("save a lead whose event no longer exists anywhere", async () => {
    const phone = await device();
    phone.leads.add({ ...asha, eventId: "f".repeat(32) });
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
    expect(phone.leads.list()).toMatchObject([{ eventId: null }]);
  });

  it("fetch more than one page", async () => {
    const phone = await device();
    for (let i = 0; i < 230; i++) phone.leads.add({ ...asha, name: `Lead ${i}` });
    await phone.sync();
    const laptop = await device();
    requests = [];
    await laptop.sync();
    expect(laptop.leads.list()).toHaveLength(230);
    expect(requests).toEqual(["GET /events", "GET /leads", "GET /leads"]);
  });
});

describe("when requests fail", () => {
  it("sends everything after hours offline, events first", async () => {
    const phone = await device();
    before = lose;
    const event = phone.events.add(expo);
    phone.leads.add({ ...asha, eventId: event.id });
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    tick(3 * 3_600_000);
    phone.leads.add({ ...asha, name: "Later" });
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    expect(phone.engine.pending().waiting).toBe(3);

    before = () => {};
    requests = [];
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
    expect(requests.filter((request) => request.startsWith("POST"))).toEqual(["POST /events", "POST /leads", "POST /leads"]);
    const laptop = await device();
    await laptop.sync();
    expect(laptop.leads.list()).toHaveLength(2);
  });

  it("does not add a lead twice when the answer is lost, even if it is edited before the retry", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    after = once("POST /leads", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    tick();
    phone.leads.update(id, { notes: "edited since" });
    await phone.sync();
    expect(phone.conflicts()).toEqual([]);
    const laptop = await device();
    await laptop.sync();
    expect(plain(laptop.leads.list())).toEqual(plain(phone.leads.list()));
    expect(laptop.leads.list()).toMatchObject([{ notes: "edited since" }]);
  });

  it("keeps an edit from elsewhere to a lead whose first answer was lost", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    after = once("POST /leads", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    await laptop.sync();
    tick();
    laptop.leads.update(id, { notes: "from laptop" });
    await laptop.sync();
    tick();
    phone.leads.update(id, { company: "Rao" });
    await phone.sync();
    await laptop.sync();
    for (const { lead, conflicts } of [phone, laptop]) {
      expect(lead(id)).toMatchObject({ notes: "from laptop", company: "Rao" });
      expect(conflicts()).toEqual([]);
    }
    expect(phone.state.get()!.unanswered.leads).toEqual({});
  });

  it("keeps an edit when the retry after a lost answer fails as well", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    after = once("POST /leads", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    tick();
    phone.leads.update(id, { notes: "edited since" });
    before = once("POST /leads", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    await phone.sync();
    expect(phone.lead(id)!.notes).toBe("edited since");
    const laptop = await device();
    await laptop.sync();
    expect(laptop.lead(id)!.notes).toBe("edited since");
  });

  it("does not bring back a lead that was deleted after its answer was lost", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    after = once("POST /leads", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    phone.leads.remove(id);
    await phone.sync();
    expect(phone.leads.list()).toEqual([]);
    const laptop = await device();
    await laptop.sync();
    expect(laptop.leads.list()).toEqual([]);
    expect(phone.state.get()!.removed.leads).toEqual([]);
  });

  it("repeats a deletion whose answer was lost", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    phone.leads.remove(id);
    after = once("DELETE", lose);
    await expect(phone.sync()).rejects.toThrow(NetworkError);
    await phone.sync();
    expect([phone.leads.list(), phone.conflicts(), phone.state.get()!.removed.leads]).toEqual([[], [], []]);
  });

  it("recovers from a database outage", async () => {
    const phone = await device();
    phone.leads.add(asha);
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = new Error("D1 is down");
    await expect(phone.sync()).rejects.toThrow(ApiError);
    api.db.outage = null;
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
    vi.restoreAllMocks();
  });

  it("keeps edits made while a request is on its way", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    before = once("POST /leads", () => {
      tick();
      phone.leads.update(id, { notes: "typed meanwhile" });
      phone.leads.add({ ...asha, name: "Added meanwhile" });
    });
    await phone.sync();
    expect(phone.lead(id)!.notes).toBe("typed meanwhile");
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
    const laptop = await device();
    await laptop.sync();
    expect(laptop.lead(id)!.notes).toBe("typed meanwhile");
    expect(laptop.leads.list()).toHaveLength(2);
  });

  it("deletes a lead that was removed while it was being sent", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    before = once("POST /leads", () => phone.leads.remove(id));
    await phone.sync();
    const laptop = await device();
    await laptop.sync();
    expect([phone.leads.list(), laptop.leads.list()]).toEqual([[], []]);
  });

  it("does not miss a newer copy that arrives while the lead is being edited and changed back", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();
    tick();
    laptop.leads.update(id, { notes: "from laptop" });
    await laptop.sync();
    before = once("GET /leads", () => phone.leads.update(id, { name: "Typo" }));
    await phone.sync();
    phone.leads.update(id, { name: asha.name });
    await phone.sync();
    expect(phone.lead(id)).toMatchObject({ name: asha.name, notes: "from laptop" });
    expect(phone.engine.pending().waiting).toBe(0);
  });

  it("sets one refused lead aside, says so, and sends it once it is fixed", async () => {
    const phone = await device();
    const long = phone.leads.add({ ...asha, name: "x".repeat(501) });
    phone.leads.add({ ...asha, name: "Fine" });
    await phone.sync();
    expect(phone.engine.pending()).toMatchObject({ waiting: 0, rejected: [{ table: "leads", id: long.id }] });
    requests = [];
    await phone.sync();
    expect(requests).toEqual(["GET /events", "GET /leads"]);
    phone.leads.update(long.id, { name: "Shorter" });
    await phone.sync();
    expect(phone.engine.pending()).toEqual({ waiting: 0, rejected: [] });
  });

  it("runs in two tabs at once without adding or losing anything", async () => {
    const phone = await device();
    for (let i = 0; i < 5; i++) phone.leads.add({ ...asha, name: `Lead ${i}` });
    const otherTab = new SyncEngine({
      api: new ApiClient("https://api.example.com", fakeFetch),
      session: new SessionStore(phone.storage),
      state: openSyncState(phone.storage),
      leads: new LeadStore(phone.storage),
      events: new EventStore(phone.storage),
    });
    await Promise.all([phone.sync(), otherTab.run()]);
    expect(phone.leads.list()).toHaveLength(5);
    expect([phone.engine.pending().waiting, phone.conflicts()]).toEqual([0, []]);
    const laptop = await device();
    await laptop.sync();
    expect(laptop.leads.list()).toHaveLength(5);
  });
});

describe("when data on the device is lost or cannot be stored", () => {
  it("restores damaged leads from the account instead of deleting them there", async () => {
    const phone = await device();
    phone.leads.add(asha);
    await phone.sync();
    phone.storage.setItem("leadlens.leads.v1", "{broken");
    await phone.sync();
    expect(phone.leads.list()).toMatchObject([{ name: "Asha Rao" }]);
    expect(phone.leads.unreadable()).toBe("{broken");
    phone.leads.discardUnreadable();
    const laptop = await device();
    await laptop.sync();
    expect(laptop.leads.list()).toHaveLength(1);
  });

  it("starts over without doubling anything when its own notes are damaged", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    phone.events.add(expo);
    await phone.sync();
    tick();
    phone.leads.update(id, { notes: "unsent" });
    phone.storage.setItem("leadlens.sync.v1", "{broken");
    await phone.sync();
    const laptop = await device();
    await laptop.sync();
    expect(laptop.leads.list()).toHaveLength(1);
    expect(laptop.events.list()).toHaveLength(1);
    // Nobody can tell any more who changed what, so the user is asked.
    expect(phone.conflicts()).toEqual([{ table: "leads", id, kind: "changed", mine: { notes: "unsent" } }]);
  });

  it("keeps the lead and its edit when a conflict does not fit in the storage", async () => {
    const phone = await device();
    const laptop = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();
    phone.leads.update(id, { notes: "mine" });
    tick();
    laptop.leads.update(id, { notes: "theirs" });
    await laptop.sync();
    const { setItem } = phone.storage;
    phone.storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    await expect(phone.sync()).rejects.toThrow("QuotaExceededError");
    expect(phone.lead(id)!.notes).toBe("mine");
    phone.storage.setItem = setItem;
    await phone.sync();
    expect(phone.conflicts()).toMatchObject([{ mine: { notes: "mine" } }]);
  });

  it("sends the leads again when the account was emptied", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    api.db.sqlite.exec("DELETE FROM leads");
    phone.leads.update(id, { notes: "still here" });
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
    expect(api.db.sqlite.prepare("SELECT notes FROM leads").all()).toMatchObject([{ notes: "still here" }]);
  });
});

describe("sessions", () => {
  it("ends the session on 401 and keeps every unsent change", async () => {
    const phone = await device();
    phone.leads.add(asha);
    api.env.SESSION_SECRET = "another-secret-that-is-long-enough-1";
    await expect(phone.sync()).rejects.toThrow();
    expect(phone.session.get()).toBeNull();
    expect(phone.leads.list()).toHaveLength(1);
    phone.session.set(await newToken("asha"));
    await phone.sync();
    expect(phone.engine.pending().waiting).toBe(0);
  });

  it("does not end a newer session because the one before it ran out", async () => {
    const phone = await device();
    const newer = { ...(await newToken("asha")), token: "newer" };
    api.env.SESSION_SECRET = "another-secret-that-is-long-enough-1";
    before = once("GET /events", () => phone.session.set(newer));
    await expect(phone.sync()).rejects.toThrow(SyncStopped);
    expect(phone.session.get()?.token).toBe("newer");
  });

  it("notes deletions made while signed out", async () => {
    const phone = await device();
    const { id } = phone.leads.add(asha);
    await phone.sync();
    phone.session.clear();
    phone.leads.remove(id);
    await phone.sync();
    phone.session.set(await newToken("asha"));
    await phone.sync();
    expect(phone.leads.list()).toEqual([]);
  });

  it("does not save an answer for a user who signed out meanwhile", async () => {
    const other = await device();
    other.leads.add(asha);
    await other.sync();
    const phone = await device();
    after = once("GET /leads", () => phone.session.clear());
    await expect(phone.sync()).rejects.toThrow();
    expect(phone.leads.list()).toEqual([]);
  });

  it("never mixes two accounts by itself", async () => {
    const phone = await device("asha");
    phone.leads.add(asha);
    await phone.sync();
    phone.session.set(await newToken("bela"));
    requests = [];
    await phone.sync();
    expect(requests).toEqual([]);
    expect(phone.session.get()).toBeNull();
  });

  it("syncs lead AI scores across devices and preserves them on subsequent edits", async () => {
    const phone = await device();
    const laptop = await device();
    const saved = phone.leads.add(asha);
    await phone.sync();
    await laptop.sync();

    phone.leads.setScore(
      saved.id,
      { rating: "hot", points: 86, why: "Matches target buyers.", pitch: "Offer a sample kit." },
      "0123456789abcdef",
    );
    await phone.sync();
    await laptop.sync();

    expect(laptop.lead(saved.id)).toMatchObject({
      scoreRating: "hot",
      scorePoints: 86,
      scoreWhy: "Matches target buyers.",
      scorePitch: "Offer a sample kit.",
      scoreProfileHash: "0123456789abcdef",
    });

    // Editing notes preserves the score fields.
    tick();
    laptop.leads.update(saved.id, { notes: "Follow up Tuesday" });
    await laptop.sync();
    await phone.sync();
    expect(phone.lead(saved.id)).toMatchObject({
      notes: "Follow up Tuesday",
      scoreRating: "hot",
      scorePoints: 86,
      scoreProfileHash: "0123456789abcdef",
    });

    // Upgrading an older unscored base record without score keys does not trigger a spurious PATCH.
    const unscored = phone.leads.add({ ...asha, name: "Ravi" });
    await phone.sync();
    phone.state.change((data) => {
      const base = data.base.leads[unscored.id];
      if (base) {
        delete base.fields.scoreRating;
        delete base.fields.scorePoints;
        delete base.fields.scoreWhy;
        delete base.fields.scorePitch;
        delete base.fields.scoreProfileHash;
      }
    });
    requests = [];
    await phone.sync();
    expect(requests.filter((r) => r.startsWith("PATCH"))).toEqual([]);
  });
});
