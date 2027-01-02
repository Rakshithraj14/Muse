import { companyProfileFingerprint, leadScoreSchema } from "@leadlens/shared/schemas";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GPUNET_BASE_URL,
  DEFAULT_GPUNET_SCORING_MODEL,
  GPUNET_USER_AGENT,
  gpunetLeadScorer,
} from "../src/ai/gpunet";
import { createApi, idOf, leadInput } from "./helpers";

const CONTACT = {
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.in",
  company: "Northline Textiles",
  website: "www.northline.in",
};
const SCORE = { points: 82, why: "Heads buying at a mill.", pitch: "Ask about their next season." };
const PROFILE = { company: "Rao Looms", offering: "Weaving machines", idealCustomer: "Textile mills" };
const PROFILE_HASH = companyProfileFingerprint(PROFILE);

const gpunet = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (content: unknown, finishReason = "stop") =>
  Response.json({
    choices: [
      {
        message: { content: typeof content === "string" ? content : JSON.stringify(content) },
        finish_reason: finishReason,
      },
    ],
  });

let api: ReturnType<typeof createApi>;
let user: Awaited<ReturnType<typeof api.signIn>>;
let nextId = 1;

const scoreLead = (body: Record<string, unknown> = { id: idOf(nextId++), ...CONTACT }) =>
  user.send("POST", "/ai/score-lead", body);
const setLimit = (limit: number) =>
  api.db.sqlite.prepare("UPDATE plans SET scans_per_month = ? WHERE id = 'pro'").run(limit);
const scanStatuses = () => api.db.sqlite.prepare("SELECT status FROM scans").all().map((row) => row.status);

beforeEach(async () => {
  vi.stubGlobal("fetch", gpunet);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gpunet.mockReset();
  gpunet.mockImplementation(async () => says({ score: SCORE }));
  api = createApi();
  Object.assign(api.env, { GPUNET_API_KEY: "gpunet-test-secret" });
  user = await api.signIn("asha");
  api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
  await user.send("PUT", "/company-profile", PROFILE);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /ai/score-lead", () => {
  it("scores an existing lead with the GPUNET scoring model and counts 1 scan", async () => {
    const id = idOf(10);
    const { status, body } = await scoreLead({ id, ...CONTACT });
    expect(status).toBe(200);
    expect(body).toEqual({
      id,
      score: { ...SCORE, rating: "hot" },
      profileHash: PROFILE_HASH,
      quota: { used: 1, limit: 200, resetsAt: expect.any(String) },
    });

    expect(gpunet).toHaveBeenCalledTimes(1);
    const [url, init] = gpunet.mock.calls[0]!;
    expect(url).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
    expect(url).not.toContain("gpunet-test-secret");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer gpunet-test-secret");
    expect(new Headers(init.headers).get("User-Agent")).toBe(GPUNET_USER_AGENT);
    const reqBody = JSON.parse(init.body as string);
    expect(reqBody.model).toBe(DEFAULT_GPUNET_SCORING_MODEL);
    expect(reqBody.messages[1].content).toContain("Weaving machines");
    expect(reqBody.messages[1].content).toContain("Meera Nair");
  });

  it("works when id is omitted and generates a 32-char hex id", async () => {
    const { status, body } = await scoreLead({ ...CONTACT });
    expect(status).toBe(200);
    expect(body.id).toMatch(/^[0-9a-f]{32}$/);
    expect(body.score).toMatchObject({ ...SCORE, rating: "hot" });
    expect(body.quota.used).toBe(1);
  });

  it.each([
    [0, "cold"],
    [39.4, "cold"],
    [40, "warm"],
    [69, "warm"],
    [70, "hot"],
    [100, "hot"],
  ])("rates %d points as %s", async (points, rating) => {
    gpunet.mockResolvedValueOnce(says({ score: { ...SCORE, points } }));
    const { status, body } = await scoreLead();
    expect(status).toBe(200);
    expect(body.score.rating).toBe(rating);
    expect(body.score.points).toBe(Math.round(points));
  });

  // The exact text shape SCORING_INSTRUCTIONS asks for: no rating, which the API adds itself.
  it.each([
    [70, "hot"],
    [40, "warm"],
    [39, "cold"],
  ])("accepts a raw model answer without a rating (%d points is %s)", async (points, rating) => {
    gpunet.mockResolvedValueOnce(
      says(`{"score":{"points":${points},"why":"Heads buying at a mill.","pitch":"Ask about their next season."}}`),
    );
    const { status, body } = await scoreLead();
    expect(status).toBe(200);
    expect(body.score).toEqual({ ...SCORE, points, rating });
    // The web app refuses a response that does not pass this schema.
    expect(leadScoreSchema.safeParse(body.score).success).toBe(true);
  });

  it("ignores a rating from the model that contradicts the points", async () => {
    gpunet.mockResolvedValueOnce(says({ score: { ...SCORE, rating: "cold" } }));
    expect((await scoreLead()).body.score).toEqual({ ...SCORE, rating: "hot" });
  });

  it.each([
    ["no score wrapper", SCORE, SCORE],
    ["points as a string", { score: { ...SCORE, points: "82" } }, SCORE],
    ["points as a float string", { score: { ...SCORE, points: " 81.6 " } }, SCORE],
    ["points as a float", { score: { ...SCORE, points: 81.6 } }, SCORE],
    ["points out of 100", { score: { ...SCORE, points: "82/100" } }, SCORE],
    ["points as a percentage", { ...SCORE, points: "82%" }, SCORE],
    ["another word for the rating", { score: { ...SCORE, rating: "High" } }, SCORE],
    ["a rating that is no word", { score: { ...SCORE, rating: 5 } }, SCORE],
    ["long texts", { score: { ...SCORE, why: "w".repeat(1500), pitch: "p".repeat(1001) } },
      { ...SCORE, why: "w".repeat(1000), pitch: "p".repeat(1000) }],
    ["an emoji at the cut", { score: { ...SCORE, why: `${"w".repeat(999)}😀 more` } },
      { ...SCORE, why: "w".repeat(999) }],
  ])("accepts %s at the first try", async (_name, answer, expected) => {
    gpunet.mockImplementation(async () => says(answer));
    const { status, body } = await scoreLead();
    expect(status).toBe(200);
    expect(body.score).toEqual({ ...expected, rating: "hot" });
    expect(leadScoreSchema.safeParse(body.score).success).toBe(true);
    expect(gpunet).toHaveBeenCalledTimes(1);
  });

  it("handles fenced JSON and array content parts", async () => {
    gpunet.mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: { content: [{ type: "text", text: `\`\`\`json\n${JSON.stringify({ score: SCORE })}\n\`\`\`` }] },
            finish_reason: "stop",
          },
        ],
      }),
    );
    const { status, body } = await scoreLead();
    expect(status).toBe(200);
    expect(body.score).toEqual({ ...SCORE, rating: "hot" });
  });

  it("uses env-configured GPUNET_BASE_URL and GPUNET_SCORING_MODEL", async () => {
    Object.assign(api.env, {
      GPUNET_BASE_URL: "https://proxy.example.com/v1///",
      GPUNET_SCORING_MODEL: "custom/score-2",
    });
    const { status } = await scoreLead();
    expect(status).toBe(200);
    expect(gpunet.mock.calls[0]![0]).toBe("https://proxy.example.com/v1/chat/completions");
    expect(JSON.parse(gpunet.mock.calls[0]![1].body as string).model).toBe("custom/score-2");
  });

  it("changes profileHash only when profile content actually changes", async () => {
    const first = await scoreLead();
    await user.send("PUT", "/company-profile", { ...PROFILE, company: "  Rao Looms  " });
    const same = await scoreLead();
    expect(same.body.profileHash).toBe(first.body.profileHash);

    await user.send("PUT", "/company-profile", { ...PROFILE, offering: "Cotton yarn" });
    const changed = await scoreLead();
    expect(changed.body.profileHash).not.toBe(first.body.profileHash);
  });

  it("needs a session", async () => {
    expect((await api.send("POST", "/ai/score-lead", { body: CONTACT })).status).toBe(401);
    expect(gpunet).not.toHaveBeenCalled();
  });

  it.each([
    ["all contact fields empty", { name: "  ", phone: "", email: "", company: "", website: "" }],
    ["unknown extra field", { ...CONTACT, notes: "secret" }],
    ["invalid id", { id: "bad", ...CONTACT }],
    ["overlong name", { ...CONTACT, name: "x".repeat(501) }],
  ])("rejects invalid body (%s) before touching quota", async (_case, body) => {
    const res = await scoreLead(body);
    expect(res.status).toBe(400);
    expect(scanStatuses()).toEqual([]);
    expect(gpunet).not.toHaveBeenCalled();
  });
});

describe("score-lead failure paths", () => {
  it("returns 402 plan_required for free users without calling GPUNET", async () => {
    api.db.sqlite.prepare("UPDATE users SET plan = 'free'").run();
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 402, body: { error: { code: "plan_required" } } });
    expect(res.body.quota).toMatchObject({ used: 0, limit: 0 });
    expect(gpunet).not.toHaveBeenCalled();
  });

  it("returns 422 profile_required with clear message when no company profile is saved", async () => {
    const other = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
    const res = await other.send("POST", "/ai/score-lead", { id: idOf(900), ...CONTACT });
    expect(res).toMatchObject({ status: 422, body: { error: { code: "profile_required" } } });
    expect(res.body.error.message).toMatch(/company profile/i);
    expect(res.body.error.message).toMatch(/not counted/i);
    expect(scanStatuses()).toEqual([]);
    expect(gpunet).not.toHaveBeenCalled();
  });

  it("returns 503 when GPUNET is not configured without consuming quota", async () => {
    api.env.GPUNET_API_KEY = "";
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(scanStatuses()).toEqual([]);
  });

  it("returns 503 when AI_PROVIDER is not gpunet", async () => {
    api.env.AI_PROVIDER = "gemini";
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(scanStatuses()).toEqual([]);
  });

  it.each([
    ["network down", async () => { throw new TypeError("fetch failed"); }, 503, "ai_unavailable", "30"],
    ["503 upstream", async () => new Response("overloaded", { status: 503 }), 503, "ai_unavailable", "30"],
    ["429 throttled", async () => new Response("rate limited", { status: 429 }), 503, "ai_unavailable", "30"],
    ["401 rejected key", async () => new Response("bad key gpunet-test-secret", { status: 401 }), 503, "ai_unavailable", null],
    ["403 forbidden", async () => new Response("forbidden", { status: 403 }), 503, "ai_unavailable", null],
    ["timeout", async () => { throw new DOMException("", "TimeoutError"); }, 503, "ai_timeout", "30"],
    ["non-JSON HTML", async () => new Response("<html>502</html>"), 503, "ai_unavailable", "30"],
    ["empty choices", async () => Response.json({ choices: [] }), 503, "ai_unavailable", "30"],
  ])("handles provider error (%s) honestly without counting quota", async (_name, reply, status, code, retryAfter) => {
    setLimit(1);
    const id = idOf(50);
    gpunet.mockImplementationOnce(reply as never);
    const failed = await scoreLead({ id, ...CONTACT });
    expect(failed.status).toBe(status);
    expect(failed.body.error.code).toBe(code);
    expect(failed.body.error.message).toContain("not counted");
    expect(failed.headers.get("Retry-After")).toBe(retryAfter);
    expect(JSON.stringify(failed.body)).not.toContain("gpunet-test-secret");
    expect(scanStatuses()).toEqual(["failed"]);

    // Recovers cleanly with the same id once provider comes back.
    expect((await scoreLead({ id, ...CONTACT })).status).toBe(200);
    expect(scanStatuses()).toEqual(["done"]);
  });

  it.each([
    ["not JSON", "Great fit!"],
    ["truncated JSON", '{"score":{"points":82'],
    ["empty string", ""],
    ["null JSON", "null"],
    ["array JSON", "[]"],
    ["null score", JSON.stringify({ score: null })],
    ["missing why", JSON.stringify({ score: { points: 80, pitch: "Hi" } })],
    ["empty pitch", JSON.stringify({ score: { points: 80, why: "Good", pitch: "  " } })],
    ["points above 100", JSON.stringify({ score: { ...SCORE, points: 140 } })],
    ["negative points", JSON.stringify({ score: { ...SCORE, points: -1 } })],
    ["points as a word", JSON.stringify({ score: { ...SCORE, points: "high" } })],
    ["empty points", JSON.stringify({ score: { ...SCORE, points: "" } })],
    ["null points", JSON.stringify({ score: { ...SCORE, points: null } })],
    ["rating without points", JSON.stringify({ score: { rating: "hot", why: "Good", pitch: "Hi" } })],
  ])("rejects malformed scoring output (%s) twice with 502 and counts it once", async (_name, payload) => {
    gpunet.mockImplementation(async () => says(payload));
    const res = await scoreLead();
    expect(gpunet).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ status: 502, body: { error: { code: "ai_bad_answer" } } });
    expect(res.body.error.message).toContain("counts toward");
    expect(res.body.quota.used).toBe(1);
    expect((await user.send("GET", "/ai/quota")).body.quota.used).toBe(1);
  });

  it.each([
    ["at once", () => gpunet.mockImplementation(async () => says("", "content_filter")), 422, "lead_refused", 1],
    [
      "after an unusable answer",
      () => gpunet.mockResolvedValueOnce(says("Great fit!")).mockResolvedValueOnce(says("", "content_filter")),
      502,
      "ai_bad_answer",
      2,
    ],
  ])("counts a refusal %s, and the next visits neither ask nor count again", async (_name, mock, status, code, calls) => {
    mock();
    const id = idOf(51);
    for (let visit = 0; visit < 3; visit++) {
      expect(await scoreLead({ id, ...CONTACT })).toMatchObject({ status, body: { error: { code }, quota: { used: 1 } } });
    }
    expect(gpunet).toHaveBeenCalledTimes(calls);
  });

  it("does not charge for an unchanged lead again next month, but tries again once it was edited", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00.000Z"), toFake: ["Date"] });
    const id = idOf(52);
    gpunet.mockResolvedValueOnce(says("", "content_filter"));
    expect((await scoreLead({ id, ...CONTACT })).status).toBe(422);
    vi.setSystemTime(new Date("2027-01-02T09:00:00.000Z"));
    expect(await scoreLead({ id, ...CONTACT })).toMatchObject({ status: 422, body: { quota: { used: 0 } } });
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(await scoreLead({ id, ...CONTACT, name: "Meera N" })).toMatchObject({ status: 200, body: { quota: { used: 1 } } });
  });

  it("counts every failure of a lead that keeps changing, up to the limit", async () => {
    setLimit(2);
    const id = idOf(53);
    gpunet.mockImplementation(async () => says("", "content_filter"));
    const ask = async (name: string) => (await scoreLead({ id, ...CONTACT, name })).status;
    expect([await ask("A"), await ask("B"), await ask("C"), await ask("D")]).toEqual([422, 422, 402, 402]);
    expect(gpunet).toHaveBeenCalledTimes(2);
  });

  it("tries a failed lead again after the company profile changed, once for parallel requests", async () => {
    const id = idOf(54);
    gpunet.mockResolvedValueOnce(says("", "content_filter"));
    await scoreLead({ id, ...CONTACT });
    await user.send("PUT", "/company-profile", { ...PROFILE, offering: "Cotton yarn" });
    const replies = await Promise.all([1, 2, 3].map(() => scoreLead({ id, ...CONTACT })));
    expect(replies.filter(({ status }) => status === 200).length).toBeGreaterThanOrEqual(1);
    expect(replies.every(({ status }) => status === 200 || status === 409)).toBe(true);
    expect(gpunet).toHaveBeenCalledTimes(2);
    expect((await user.send("GET", "/ai/quota")).body.quota.used).toBe(2);
  });

  it("asks once more after an unusable answer and counts 1 scan", async () => {
    setLimit(1);
    gpunet.mockResolvedValueOnce(says("Great fit!"));
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 200, body: { score: { ...SCORE, rating: "hot" }, quota: { used: 1 } } });
    expect(gpunet).toHaveBeenCalledTimes(2);
    expect(scanStatuses()).toEqual(["done"]);
  });

  it("does not ask again after a provider error", async () => {
    gpunet.mockImplementation(async () => new Response("overloaded", { status: 503 }));
    expect((await scoreLead()).status).toBe(503);
    expect(gpunet).toHaveBeenCalledTimes(1);
  });

  it("gives the scan back if the provider goes down before the second try", async () => {
    gpunet.mockResolvedValueOnce(says("Great fit!")).mockResolvedValueOnce(new Response("", { status: 503 }));
    expect(await scoreLead()).toMatchObject({
      status: 502,
      body: { error: { code: "ai_bad_answer", message: expect.stringContaining("not counted") } },
    });
    expect((await user.send("GET", "/ai/quota")).body.quota.used).toBe(0);
    expect(scanStatuses()).toEqual(["failed"]);
  });

  it("has no time for a second try once the first used it up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    gpunet.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 61_000);
      return says("Great fit!");
    });
    expect(await scoreLead()).toMatchObject({
      status: 502,
      body: { error: { code: "ai_bad_answer", message: expect.stringContaining("not counted") } },
    });
    expect((await user.send("GET", "/ai/quota")).body.quota.used).toBe(0);
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(scanStatuses()).toEqual(["failed"]);
  });

  it("logs where an answer was wrong, never what it said", async () => {
    gpunet.mockImplementation(async () => says({ score: { points: "secret-points", why: "", pitch: "secret-pitch" } }));
    await scoreLead();
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).toContain("points");
    expect(logged).toContain("why");
    expect(logged).not.toContain("secret");
  });

  it("enforces atomic quota under parallel requests", async () => {
    setLimit(3);
    const replies = await Promise.all(Array.from({ length: 12 }, () => scoreLead()));
    expect(replies.filter((r) => r.status === 200)).toHaveLength(3);
    expect(replies.filter((r) => r.status === 402)).toHaveLength(9);
    expect(gpunet).toHaveBeenCalledTimes(3);
  });

  it("prevents duplicate billing on replay and returns 409 while running", async () => {
    setLimit(1);
    const id = idOf(77);
    let resolveFirst!: (response: Response) => void;
    gpunet.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    const first = scoreLead({ id, ...CONTACT });
    await vi.waitFor(() => expect(gpunet).toHaveBeenCalledTimes(1));
    expect((await scoreLead({ id, ...CONTACT })).status).toBe(409);

    resolveFirst(says({ score: SCORE }));
    const done = await first;
    expect(done.status).toBe(200);
    const replay = await scoreLead({ id, ...CONTACT });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(done.body);
    expect(gpunet).toHaveBeenCalledTimes(1);
  });

  it("rejects reusing a card scan id on score-lead with 409 id_conflict", async () => {
    const id = idOf(88);
    gpunet
      .mockResolvedValueOnce(says({ contact: CONTACT }))
      .mockResolvedValueOnce(says({ score: SCORE }));
    const scanRes = await user.send("POST", "/ai/scan", {
      id,
      image: { mimeType: "image/jpeg", data: "/9j/4AAQ" },
    });
    expect(scanRes.status).toBe(200);
    const scoreRes = await scoreLead({ id, ...CONTACT });
    expect(scoreRes).toMatchObject({ status: 409, body: { error: { code: "id_conflict" } } });
  });

  it("still refuses when quota is already past the lowered limit", async () => {
    await scoreLead();
    await scoreLead();
    setLimit(1);
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 402, body: { error: { code: "scan_limit_reached" } } });
  });

  it("returns 503 on D1 outage before calling GPUNET and recovers", async () => {
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await scoreLead()).status).toBe(503);
    expect(gpunet).not.toHaveBeenCalled();
    api.db.outage = null;
    expect((await scoreLead()).status).toBe(200);
  });

  it("still returns the score if settling fails during a D1 outage", async () => {
    gpunet.mockImplementationOnce(async () => {
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      return says({ score: SCORE });
    });
    const res = await scoreLead();
    expect(res).toMatchObject({ status: 200, body: { score: { ...SCORE, rating: "hot" } } });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("lead score sync persistence", () => {
  it("stores and updates complete score fields and rejects partial score patches", async () => {
    const id = idOf(200);
    const created = await user.send("POST", "/leads", leadInput(id));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      scoreRating: null,
      scorePoints: null,
      scoreWhy: null,
      scorePitch: null,
      scoreProfileHash: null,
    });

    // Idempotent retry omitting score fields matches saved null score fields.
    const retry = await user.send("POST", "/leads", leadInput(id));
    expect(retry.status).toBe(200);

    // Partial score update is rejected cleanly.
    const partial = await user.send("PATCH", `/leads/${id}`, {
      scoreRating: "hot",
      version: 1,
      updatedAt: "2026-12-01T10:00:00.000Z",
    });
    expect(partial).toMatchObject({ status: 422, body: { error: { code: "score_incomplete" } } });

    const scored = await user.send("PATCH", `/leads/${id}`, {
      scoreRating: "hot",
      scorePoints: 82,
      scoreWhy: "Heads buying at a mill.",
      scorePitch: "Ask about their next season.",
      scoreProfileHash: PROFILE_HASH,
      version: 1,
      updatedAt: "2026-12-01T10:01:00.000Z",
    });
    expect(scored.status).toBe(200);
    expect(scored.body).toMatchObject({
      scoreRating: "hot",
      scorePoints: 82,
      scoreWhy: "Heads buying at a mill.",
      scorePitch: "Ask about their next season.",
      scoreProfileHash: PROFILE_HASH,
      version: 2,
    });
  });
});

describe("automatic scores and edits from other devices", () => {
  it("saves a score that keeps the lead's time, and an earlier offline edit still wins", async () => {
    const id = idOf(300);
    const { body: lead } = await user.send("POST", "/leads", leadInput(id));
    const scored = await user.send("PATCH", `/leads/${id}`, {
      scoreRating: "hot",
      scorePoints: 82,
      scoreWhy: "Fit.",
      scorePitch: "Call.",
      scoreProfileHash: null,
      version: lead.version,
      updatedAt: lead.updatedAt,
    });
    expect(scored).toMatchObject({ status: 200, body: { scorePoints: 82, updatedAt: lead.updatedAt } });

    // Made on a phone that has not seen the score.
    const updatedAt = new Date(Date.parse(lead.updatedAt) + 1000).toISOString();
    const edited = await user.send("PATCH", `/leads/${id}`, { phone: "222", version: lead.version, updatedAt });
    expect(edited).toMatchObject({ status: 200, body: { phone: "222", scorePoints: 82 } });
  });
});

describe("gpunetLeadScorer over a real local HTTP connection", () => {
  let server: Server;
  async function scorerFor(listener: RequestListener, timeoutMs = 150) {
    vi.unstubAllGlobals();
    server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return gpunetLeadScorer({ apiKey: "k", baseUrl: `http://127.0.0.1:${port}/api/v1`, timeoutMs });
  }
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("times out when the server hangs", async () => {
    const scorer = await scorerFor(() => {});
    await expect(scorer(CONTACT, PROFILE)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports connection drop and recovers on next call", async () => {
    let down = true;
    const scorer = await scorerFor((req, res) => {
      if (down) {
        req.socket.destroy();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ score: SCORE }) }, finish_reason: "stop" }],
        }),
      );
    });
    await expect(scorer(CONTACT, PROFILE)).rejects.toMatchObject({ kind: "unavailable" });
    down = false;
    await expect(scorer(CONTACT, PROFILE)).resolves.toEqual({ score: SCORE });
  });
});
