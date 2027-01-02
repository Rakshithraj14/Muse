import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geminiReader } from "../src/ai/gemini";
import { createApi, idOf } from "./helpers";

const IMAGE = { mimeType: "image/jpeg", data: "/9j/4AAQ" };
const CONTACT = {
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.in",
  company: "Northline Textiles",
  website: "www.northline.in",
};
const SCORE = { points: 82, why: "Heads buying at a mill.", pitch: "Ask about their next season." };
const PROFILE = { company: "Rao Looms", offering: "Weaving machines", idealCustomer: "Textile mills" };

const gemini = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (text: string, finishReason = "STOP") =>
  Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });
const answers = (answer: unknown) => gemini.mockImplementation(async () => says(JSON.stringify(answer)));

let api: ReturnType<typeof createApi>;
let user: Awaited<ReturnType<typeof api.signIn>>;
let nextId = 1;

const scan = (id = idOf(nextId++), image: unknown = IMAGE) => user.send("POST", "/ai/scan", { id, image });
const setLimit = (limit: number) =>
  api.db.sqlite.prepare("UPDATE plans SET scans_per_month = ? WHERE id = 'pro'").run(limit);
const rows = () => api.db.sqlite.prepare("SELECT status FROM scans").all().map((row) => row.status);

beforeEach(async () => {
  vi.stubGlobal("fetch", gemini);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gemini.mockReset();
  answers({ contact: CONTACT, score: SCORE });
  api = createApi();
  Object.assign(api.env, { GEMINI_API_KEY: "test-key", GEMINI_MODEL: "test-model" });
  user = await api.signIn("asha");
  api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
  await user.send("PUT", "/company-profile", PROFILE);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a scan", () => {
  it("returns the contact and a score, and counts once", async () => {
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, unclear: [], score: { ...SCORE, rating: "hot" } });
    expect(body.quota).toMatchObject({ used: 1, limit: 200 });
  });

  it("sends the photo, the profile and the key, and keeps the key out of the address", async () => {
    await scan();
    const [url, init] = gemini.mock.calls[0]!;
    expect(url).toContain("/models/test-model:generateContent");
    expect(url).not.toContain("test-key");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("test-key");
    const parts = JSON.parse(init.body as string).contents[0].parts;
    expect(parts[0]).toEqual({ inlineData: IMAGE });
    expect(parts[1].text).toContain("Weaving machines");
  });

  it("reads without a score while there is no company profile", async () => {
    const other = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
    const { status, body } = await other.send("POST", "/ai/scan", { id: idOf(900), image: IMAGE });
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, score: null });
  });

  it.each([[0, "cold"], [39.4, "cold"], [40, "warm"], [69, "warm"], [70, "hot"], [100, "hot"]])(
    "rates %d points as %s",
    async (points, rating) => {
      answers({ contact: CONTACT, score: { ...SCORE, points } });
      expect((await scan()).body.score.rating).toBe(rating);
    },
  );

  it("accepts the largest photo and refuses a larger one", async () => {
    const data = "/9j/".padEnd(5_600_000, "A");
    expect((await scan(undefined, { ...IMAGE, data })).status).toBe(200);
    expect((await scan(undefined, { ...IMAGE, data: `${data}AAAA` })).status).toBe(400);
    expect((await scan(undefined, { ...IMAGE, data: data.repeat(2) })).status).toBe(413);
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no image", undefined],
    ["a type that is not supported", { mimeType: "image/svg+xml", data: "/9j/4AAQ" }],
    ["data of another type", { mimeType: "image/png", data: "/9j/4AAQ" }],
    ["data that is not base64", { mimeType: "image/jpeg", data: "/9j/ <b>" }],
  ])("refuses %s before using the quota", async (_name, image) => {
    expect((await scan(undefined, image ?? null)).status).toBe(400);
    expect(rows()).toEqual([]);
  });

  it("needs a session", async () => {
    expect((await api.send("POST", "/ai/scan", { body: { id: idOf(1), image: IMAGE } })).status).toBe(401);
  });
});

describe("when the AI does not answer", () => {
  it.each([
    ["is down", async () => { throw new TypeError("fetch failed"); }, 503, "ai_unavailable"],
    ["is overloaded", async () => new Response("overloaded", { status: 503 }), 503, "ai_unavailable"],
    ["is out of our own quota", async () => new Response("", { status: 429 }), 503, "ai_unavailable"],
    ["refuses the key", async () => new Response("bad key", { status: 400 }), 503, "ai_unavailable"],
    ["answers with a web page", async () => new Response("<html>"), 503, "ai_unavailable"],
    ["takes too long", async () => { throw new DOMException("", "TimeoutError"); }, 503, "ai_timeout"],
    ["sends no answer at all", async () => Response.json({ candidates: [] }), 503, "ai_unavailable"],
  ])("explains it and does not count the scan when it %s", async (_name, reply, status, code) => {
    setLimit(1);
    gemini.mockImplementationOnce(reply as never);
    const failed = await scan(idOf(1));
    expect(failed).toMatchObject({ status, body: { error: { code } } });
    expect(failed.body.error.message).toContain("not counted");
    expect(JSON.stringify(failed.body)).not.toContain("bad key");
    // Back up: the same scan goes through, although only one is allowed.
    expect((await scan(idOf(1))).status).toBe(200);
  });

  it("says so when no key is set, without touching the quota", async () => {
    api.env.GEMINI_API_KEY = "";
    expect(await scan()).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(rows()).toEqual([]);
  });
});

describe("when the AI refuses the photo", () => {
  const refusals = [
    ["blocks it", async () => Response.json({ promptFeedback: { blockReason: "SAFETY" } })],
    ["stops for safety", async () => says("", "SAFETY")],
  ] as const;

  it.each(refusals)("counts the scan and says so: %s", async (_name, reply) => {
    setLimit(1);
    gemini.mockImplementationOnce(reply as never);
    const failed = await scan(idOf(1));
    expect(failed).toMatchObject({
      status: 422,
      body: { error: { code: "card_refused" }, quota: { used: 1, limit: 1 } },
    });
    expect(failed.body.error.message).toContain("counts toward");
    expect(failed.body.error.message).not.toContain("not counted");
    expect((await user.send("GET", "/ai/quota")).body.quota).toMatchObject({ used: 1, limit: 1 });
    expect(await scan(idOf(2))).toMatchObject({ status: 402, body: { error: { code: "scan_limit_reached" } } });
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("repeats the refusal for the same scan without asking again or counting twice, also at the limit", async () => {
    setLimit(1);
    gemini.mockImplementation(refusals[1][1]);
    const first = await scan(idOf(1));
    const again = await Promise.all([scan(idOf(1)), scan(idOf(1))]);
    for (const { status, body } of again) expect({ status, body }).toEqual({ status: first.status, body: first.body });
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("repeats the refusal in the next month too, without counting there", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T23:00:00.000Z"), toFake: ["Date"] });
    gemini.mockImplementationOnce(refusals[1][1]);
    expect((await scan(idOf(1))).status).toBe(422);
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    expect(await scan(idOf(1))).toMatchObject({ status: 422, body: { quota: { used: 0 } } });
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("is never passed by parallel refusals", async () => {
    setLimit(3);
    gemini.mockImplementation(refusals[1][1]);
    const replies = await Promise.all(Array.from({ length: 12 }, () => scan()));
    expect(replies.filter(({ status }) => status === 422)).toHaveLength(3);
    expect(replies.filter(({ status }) => status === 402)).toHaveLength(9);
    expect(gemini).toHaveBeenCalledTimes(3);
  });

  it("still explains the refusal when the database goes down before it is saved", async () => {
    gemini.mockImplementationOnce(async () => {
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      return says("", "SAFETY");
    });
    expect(await scan(idOf(1))).toMatchObject({ status: 422, body: { error: { code: "card_refused" } } });
    expect(console.error).toHaveBeenCalled();
    api.db.outage = null;
    expect((await scan(idOf(1))).status).toBe(409);
  });
});

describe("a malformed AI answer", () => {
  it.each([
    ["not JSON", "Sure! Here is the card:"],
    ["cut off", '{"contact":{"name":"Me'],
    ["empty", ""],
    ["null", "null"],
    ["a list", "[]"],
    ["without contact", JSON.stringify({ score: SCORE })],
    ["with a field missing", JSON.stringify({ contact: { name: "Meera" }, score: SCORE })],
    ["with a number as name", JSON.stringify({ contact: { ...CONTACT, name: 7 }, score: SCORE })],
    ["with an endless name", JSON.stringify({ contact: { ...CONTACT, name: "x".repeat(501) }, score: SCORE })],
  ])("is refused and counted: %s", async (_name, text) => {
    gemini.mockImplementationOnce(async () => says(text));
    expect(await scan()).toMatchObject({
      status: 502,
      body: { error: { code: "ai_bad_answer", message: expect.stringContaining("counts toward") }, quota: { used: 1 } },
    });
    expect((await user.send("GET", "/ai/quota")).body.quota.used).toBe(1);
  });

  it.each([
    ["with 140 points", { contact: CONTACT, score: { ...SCORE, points: 140 } }],
    ["with points as text", { contact: CONTACT, score: { ...SCORE, points: "82" } }],
    ["without the score", { contact: CONTACT, score: null }],
  ])("keeps the contact and counts once when only the score is unusable: %s", async (_name, answer) => {
    answers(answer);
    expect(await scan()).toMatchObject({ status: 200, body: { contact: CONTACT, score: null, quota: { used: 1 } } });
  });

  it("leaves out single details that make no sense, and says which", async () => {
    answers({ contact: { ...CONTACT, email: "see website", phone: "n/a", website: "javascript:alert(1)" }, score: SCORE });
    const { body } = await scan();
    expect(body.contact).toEqual({ ...CONTACT, email: "", phone: "", website: "" });
    expect(body.unclear.sort()).toEqual(["email", "phone", "website"]);
  });

  it.each(["foo?a.b", "foo#a.b", "foo\\bar.com", "https://bank.com@evil.com"])(
    "drops malformed website %j from AI output",
    async (website) => {
      answers({ contact: { ...CONTACT, website }, score: SCORE });
      const { body } = await scan();
      expect(body.contact.website).toBe("");
      expect(body.unclear).toEqual(["website"]);
    },
  );

  it("gives no score to a photo without any contact details", async () => {
    answers({ contact: { name: "", phone: "", email: "", company: "", website: "" }, score: SCORE });
    expect((await scan()).body.score).toBeNull();
  });
});

describe("the scan limit", () => {
  it("is never passed by parallel scans", async () => {
    setLimit(3);
    const replies = await Promise.all(Array.from({ length: 12 }, () => scan()));
    expect(replies.filter(({ status }) => status === 200)).toHaveLength(3);
    expect(replies.filter(({ status }) => status === 402)).toHaveLength(9);
    expect(gemini).toHaveBeenCalledTimes(3);
  });

  it("answers 402 with the quota once it is used up", async () => {
    setLimit(1);
    await scan();
    const { status, body } = await scan();
    expect(status).toBe(402);
    expect(body).toMatchObject({ error: { code: "scan_limit_reached" }, quota: { used: 1, limit: 1 } });
  });

  it("still holds when the plan's limit drops below what is used", async () => {
    await scan();
    await scan();
    setLimit(1);
    expect((await scan()).status).toBe(402);
  });

  it("tells free users that they need a plan", async () => {
    api.db.sqlite.prepare("UPDATE users SET plan = 'free'").run();
    expect(await scan()).toMatchObject({ status: 402, body: { error: { code: "plan_required" } } });
    expect(gemini).not.toHaveBeenCalled();
  });

  it("starts again in the next month", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T23:59:00.000Z"), toFake: ["Date"] });
    setLimit(1);
    const last = await scan();
    expect(last.body.quota.resetsAt).toBe("2027-01-01T00:00:00.000Z");
    expect((await scan()).status).toBe(402);
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    expect((await scan()).status).toBe(200);
  });

  it("is counted per user", async () => {
    setLimit(1);
    const other = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
    await scan(idOf(1));
    expect((await other.send("POST", "/ai/scan", { id: idOf(1), image: IMAGE })).status).toBe(200);
  });
});

describe("a repeated scan", () => {
  it("returns the first result without asking again, also at the limit", async () => {
    setLimit(1);
    const first = await scan(idOf(1));
    const again = await scan(idOf(1));
    expect(again.body).toEqual(first.body);
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("is told to wait while the first one is running", async () => {
    setLimit(1);
    let finishFirst!: (response: Response) => void;
    gemini.mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)));
    const first = scan(idOf(1));
    await vi.waitFor(() => expect(gemini).toHaveBeenCalledTimes(1));
    const second = await scan(idOf(1));
    expect(second.status).toBe(409);
    finishFirst(says(JSON.stringify({ contact: CONTACT, score: SCORE })));
    expect((await first).status).toBe(200);
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("takes over a scan whose request was cut off, which stops counting", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z"), toFake: ["Date"] });
    setLimit(1);
    let answerLate!: (response: Response) => void;
    gemini.mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)));
    const cutOff = scan(idOf(1));
    await vi.waitFor(() => expect(gemini).toHaveBeenCalledTimes(1));
    expect((await scan(idOf(1))).status).toBe(409);

    vi.setSystemTime(new Date("2026-12-31T09:02:00.000Z"));
    expect((await scan(idOf(1))).status).toBe(200);
    // The first request comes back after all and must not undo the second.
    answerLate(says("nonsense"));
    expect((await cutOff).status).toBe(502);
    expect(rows()).toEqual(["done"]);
  });
});

describe("when the database fails", () => {
  it("answers 503 before asking the AI", async () => {
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await scan()).status).toBe(503);
    expect(gemini).not.toHaveBeenCalled();
    api.db.outage = null;
    expect((await scan()).status).toBe(200);
  });

  it("still returns a result that it could not save", async () => {
    gemini.mockImplementationOnce(async () => {
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      return says(JSON.stringify({ contact: CONTACT, score: SCORE }));
    });
    expect(await scan()).toMatchObject({ status: 200, body: { contact: CONTACT } });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("the company profile", () => {
  it("is empty at first, and saving replaces it", async () => {
    const other = await api.signIn("ravi");
    expect((await other.send("GET", "/company-profile")).body).toEqual({ profile: null });
    await other.send("PUT", "/company-profile", PROFILE);
    await other.send("PUT", "/company-profile", { ...PROFILE, offering: "Yarn" });
    expect((await other.send("GET", "/company-profile")).body.profile.offering).toBe("Yarn");
    expect((await user.send("GET", "/company-profile")).body.profile).toEqual(PROFILE);
  });

  it("needs a company and an offering", async () => {
    expect((await user.send("PUT", "/company-profile", { ...PROFILE, offering: " " })).status).toBe(400);
  });
});

describe("the Gemini client, over a real connection", () => {
  let server: Server;
  async function readerFor(listener: RequestListener) {
    vi.unstubAllGlobals();
    server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return geminiReader({ apiKey: "k", model: "m", baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 150 });
  }
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("gives up when no answer comes", async () => {
    const read = await readerFor(() => {});
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("gives up when the answer stops halfway", async () => {
    const read = await readerFor((_request, response) => void response.write('{"candidates":['));
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports a broken connection, and works again afterwards", async () => {
    let isDown = true;
    const read = await readerFor((request, response) => {
      if (isDown) request.socket.destroy();
      else response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }));
    });
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "unavailable" });
    isDown = false;
    await expect(read(IMAGE, null)).resolves.toEqual({});
  });
});
