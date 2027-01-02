import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GPUNET_BASE_URL,
  DEFAULT_GPUNET_SCORING_MODEL,
  DEFAULT_GPUNET_VISION_MODEL,
  GPUNET_USER_AGENT,
  gpunetReader,
  TIMEOUT_MS,
} from "../src/ai/gpunet";
import { cardReader } from "../src/ai/provider";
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

const gpunet = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (content: unknown, finishReason = "stop") =>
  Response.json({
    choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: finishReason }],
  });

function answerBoth(
  contactPayload: unknown = { contact: CONTACT },
  scorePayload: unknown = { score: SCORE },
) {
  gpunet.mockImplementation(async (_url, init) => {
    const body = JSON.parse(init.body as string) as { model: string };
    const visionModel = api?.env.GPUNET_VISION_MODEL || DEFAULT_GPUNET_VISION_MODEL;
    if (body.model === visionModel) return says(contactPayload);
    return says(scorePayload);
  });
}

let api: ReturnType<typeof createApi>;
let user: Awaited<ReturnType<typeof api.signIn>>;
let nextId = 1;

const scan = (id = idOf(nextId++), image: unknown = IMAGE) => user.send("POST", "/ai/scan", { id, image });
const setLimit = (limit: number) =>
  api.db.sqlite.prepare("UPDATE plans SET scans_per_month = ? WHERE id = 'pro'").run(limit);
const used = async () => (await user.send("GET", "/ai/quota")).body.quota.used;
const rows = () => api.db.sqlite.prepare("SELECT status FROM scans").all().map((row) => row.status);

beforeEach(async () => {
  vi.stubGlobal("fetch", gpunet);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gpunet.mockReset();
  api = createApi();
  Object.assign(api.env, { GPUNET_API_KEY: "gpunet-test-secret" });
  answerBoth();
  user = await api.signIn("asha");
  api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
  await user.send("PUT", "/company-profile", PROFILE);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GPUNET scan flow", () => {
  it("reads with the vision model, scores with the scoring model, and returns quota", async () => {
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, unclear: [], score: { ...SCORE, rating: "hot" } });
    expect(body.quota).toMatchObject({ used: 1, limit: 200 });

    expect(gpunet).toHaveBeenCalledTimes(2);
    const [visionUrl, visionInit] = gpunet.mock.calls[0]!;
    const [scoreUrl, scoreInit] = gpunet.mock.calls[1]!;

    expect(visionUrl).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
    expect(scoreUrl).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
    expect(visionUrl).not.toContain("gpunet-test-secret");
    expect(new Headers(visionInit.headers).get("Authorization")).toBe("Bearer gpunet-test-secret");
    expect(new Headers(scoreInit.headers).get("Authorization")).toBe("Bearer gpunet-test-secret");
    expect(new Headers(visionInit.headers).get("User-Agent")).toBe(GPUNET_USER_AGENT);
    expect(new Headers(scoreInit.headers).get("User-Agent")).toBe(GPUNET_USER_AGENT);
    expect(GPUNET_USER_AGENT).toMatch(/^Mozilla\/5\.0\b/);

    const visionBody = JSON.parse(visionInit.body as string);
    expect(visionBody.model).toBe(DEFAULT_GPUNET_VISION_MODEL);
    expect(visionBody).not.toHaveProperty("response_format");
    expect(visionBody.messages[1].content[0]).toEqual({
      type: "image_url",
      image_url: { url: `data:${IMAGE.mimeType};base64,${IMAGE.data}` },
    });

    const scoreBody = JSON.parse(scoreInit.body as string);
    expect(scoreBody.model).toBe(DEFAULT_GPUNET_SCORING_MODEL);
    expect(scoreBody).not.toHaveProperty("response_format");
    expect(scoreBody.messages[1].content).toContain("Weaving machines");
    expect(scoreBody.messages[1].content).toContain("Meera Nair");
    expect(TIMEOUT_MS).toBe(60_000);
  });

  it("uses env-configured base URL and models (trimming trailing slashes)", async () => {
    Object.assign(api.env, {
      GPUNET_BASE_URL: "https://proxy.example.com/v1///",
      GPUNET_VISION_MODEL: "custom/vision-1",
      GPUNET_SCORING_MODEL: "custom/score-1",
    });
    answerBoth();
    const { status } = await scan();
    expect(status).toBe(200);
    expect(gpunet.mock.calls[0]![0]).toBe("https://proxy.example.com/v1/chat/completions");
    expect(JSON.parse(gpunet.mock.calls[0]![1].body as string).model).toBe("custom/vision-1");
    expect(JSON.parse(gpunet.mock.calls[1]![1].body as string).model).toBe("custom/score-1");
  });

  it("skips the scoring model when there is no company profile", async () => {
    const other = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
    const { status, body } = await other.send("POST", "/ai/scan", { id: idOf(900), image: IMAGE });
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, score: null });
    expect(gpunet).toHaveBeenCalledTimes(1);
  });

  it("skips the scoring model when the card has no readable contact details", async () => {
    const empty = { name: "", phone: "", email: "", company: "", website: "" };
    answerBoth({ contact: empty });
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: empty, score: null });
    expect(gpunet).toHaveBeenCalledTimes(1);
  });

  it.each([
    [70, "hot"],
    [40, "warm"],
    [39, "cold"],
  ])("scans with a raw scoring answer without a rating (%d points is %s)", async (points, rating) => {
    answerBoth(
      { contact: CONTACT },
      `{"score":{"points":${points},"why":"Heads buying at a mill.","pitch":"Ask about their next season."}}`,
    );
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body.score).toEqual({ ...SCORE, points, rating });
  });

  it("supports array content parts in OpenAI-compatible responses", async () => {
    gpunet
      .mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { content: [{ type: "text", text: JSON.stringify({ contact: CONTACT }) }] }, finish_reason: "stop" }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [{ message: { content: [{ type: "text", text: JSON.stringify({ score: SCORE }) }] }, finish_reason: "stop" }],
        }),
      );
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, score: { ...SCORE, rating: "hot" } });
  });

  it.each([
    ["json fence", "```json\n", "\n```"],
    ["uppercase JSON fence with CRLF", "  ```JSON\r\n", "\r\n```  "],
    ["bare fence", "```\n", "\n```"],
    ["single-line json fence", "```json ", " ```"],
  ])("strips %s around JSON responses", async (_name, prefix, suffix) => {
    gpunet
      .mockResolvedValueOnce(says(`${prefix}${JSON.stringify({ contact: CONTACT })}${suffix}`))
      .mockResolvedValueOnce(says(`${prefix}${JSON.stringify({ score: SCORE })}${suffix}`));
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, score: { ...SCORE, rating: "hot" } });
  });

  it("preserves triple backticks inside JSON strings wrapped in code fences", async () => {
    const scoreWithTicks = { ...SCORE, why: "Saw ```CNC``` machines on card." };
    gpunet
      .mockResolvedValueOnce(says(`\`\`\`json\n${JSON.stringify({ contact: CONTACT })}\n\`\`\``))
      .mockResolvedValueOnce(says(`\`\`\`json\n${JSON.stringify({ score: scoreWithTicks })}\n\`\`\``));
    const { status, body } = await scan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ contact: CONTACT, score: { ...scoreWithTicks, rating: "hot" } });
  });

  it("preserves provider selection rules", () => {
    const base = { ...api.env };
    expect(cardReader({ ...base, GPUNET_API_KEY: "", GEMINI_API_KEY: "", GEMINI_MODEL: "" })).toBeNull();
    expect(cardReader({ ...base, GPUNET_API_KEY: "gk", GEMINI_API_KEY: "k", GEMINI_MODEL: "m" })).not.toBeNull();
    expect(cardReader({ ...base, AI_PROVIDER: "gpunet", GPUNET_API_KEY: "", GEMINI_API_KEY: "k", GEMINI_MODEL: "m" })).toBeNull();
    expect(cardReader({ ...base, AI_PROVIDER: "gemini", GPUNET_API_KEY: "gk", GEMINI_API_KEY: "k", GEMINI_MODEL: "m" })).not.toBeNull();
    expect(cardReader({ ...base, AI_PROVIDER: "unknown", GPUNET_API_KEY: "gk" })).toBeNull();
  });
});

describe("GPUNET failure paths", () => {
  it.each([
    ["timeout", async () => { throw new DOMException("", "TimeoutError"); }, 503, "ai_timeout", "30"],
    ["401 unauthorized", async () => new Response("bad key gpunet-test-secret", { status: 401 }), 503, "ai_unavailable", null],
    ["403 forbidden", async () => new Response("forbidden", { status: 403 }), 503, "ai_unavailable", null],
    ["429 rate limited", async () => new Response("rate limited", { status: 429 }), 503, "ai_unavailable", "30"],
    ["413 image too large", async () => new Response("payload too large", { status: 413 }), 413, "image_too_large", null],
    ["503 upstream down", async () => new Response("overloaded", { status: 503 }), 503, "ai_unavailable", "30"],
    ["network failure", async () => { throw new TypeError("fetch failed"); }, 503, "ai_unavailable", "30"],
    ["non-JSON envelope", async () => new Response("<html>502</html>"), 503, "ai_unavailable", "30"],
    ["error envelope with status 200", async () => Response.json({ error: { message: "payload too large" } }), 503, "ai_unavailable", "30"],
    ["empty choices", async () => Response.json({ choices: [] }), 503, "ai_unavailable", "30"],
  ])("handles %s without counting the scan or leaking upstream secrets", async (_name, reply, status, code, retryAfter) => {
    setLimit(1);
    gpunet.mockImplementationOnce(reply as never);
    const failed = await scan(idOf(1));
    expect(failed.status).toBe(status);
    expect(failed.body.error.code).toBe(code);
    expect(failed.body.error.message).toContain("not counted");
    expect(failed.headers.get("Retry-After")).toBe(retryAfter);
    const serialized = JSON.stringify(failed.body);
    expect(serialized).not.toContain("gpunet-test-secret");
    expect(serialized).not.toContain("payload too large");
    expect(rows()).toEqual(["failed"]);

    // Retry with same id succeeds once provider recovers.
    expect((await scan(idOf(1))).status).toBe(200);
    expect(rows()).toEqual(["done"]);
  });

  it.each(["content_filter", "sensitive"])("counts a %s refusal of the card", async (reason) => {
    gpunet.mockResolvedValueOnce(says("", reason));
    expect(await scan()).toMatchObject({ status: 422, body: { error: { code: "card_refused" }, quota: { used: 1 } } });
    expect(await used()).toBe(1);
  });

  it.each(["network_error", "error"])("takes finish reason %s for an outage and does not count it", async (reason) => {
    gpunet.mockResolvedValueOnce(says("", reason));
    expect(await scan()).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(await used()).toBe(0);
  });

  it("handles failures on the scoring step without counting the scan", async () => {
    setLimit(1);
    gpunet
      .mockResolvedValueOnce(says({ contact: CONTACT }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    const failed = await scan(idOf(1));
    expect(failed).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
    expect(rows()).toEqual(["failed"]);
  });

  it.each([
    ["not JSON", "Sure! Here is the contact:"],
    ["unclosed code fence", `\`\`\`json\n${JSON.stringify({ contact: CONTACT })}`],
    ["empty code fence", "```json\n```"],
    ["truncated JSON", '{"contact":{"name":"Me'],
    ["empty string", ""],
    ["null JSON", "null"],
    ["array JSON", "[]"],
    ["missing contact field", JSON.stringify({ contact: { name: "Meera" } })],
    ["wrong field type", JSON.stringify({ contact: { ...CONTACT, name: 7 } })],
    ["overlong name", JSON.stringify({ contact: { ...CONTACT, name: "x".repeat(501) } })],
  ])("rejects malformed vision output (%s) with 502, counts it and does not call scoring", async (_name, payload) => {
    gpunet.mockResolvedValueOnce(says(payload));
    const result = await scan();
    expect(result).toMatchObject({ status: 502, body: { error: { code: "ai_bad_answer" } } });
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(await used()).toBe(1);
  });

  it.each([
    ["not JSON", "Great lead!"],
    ["missing score key", JSON.stringify({ points: 82 })],
    ["null score", JSON.stringify({ score: null })],
    ["out of range points", JSON.stringify({ score: { ...SCORE, points: 140 } })],
    ["points as string", JSON.stringify({ score: { ...SCORE, points: "82" } })],
  ])("keeps the contact after malformed scoring output (%s) and counts once", async (_name, payload) => {
    gpunet
      .mockResolvedValueOnce(says({ contact: CONTACT }))
      .mockResolvedValueOnce(says(payload));
    const result = await scan();
    expect(result).toMatchObject({ status: 200, body: { contact: CONTACT, score: null } });
    expect(await used()).toBe(1);
  });

  it("keeps the contact when only the score is refused", async () => {
    gpunet.mockResolvedValueOnce(says({ contact: CONTACT })).mockResolvedValueOnce(says("", "content_filter"));
    expect(await scan()).toMatchObject({ status: 200, body: { contact: CONTACT, score: null, quota: { used: 1 } } });
  });

  it("refuses oversized images locally before calling GPUNET or consuming quota", async () => {
    const maxData = "/9j/".padEnd(5_600_000, "A");
    expect((await scan(undefined, { ...IMAGE, data: maxData })).status).toBe(200);
    expect((await scan(undefined, { ...IMAGE, data: `${maxData}AAAA` })).status).toBe(400);
    expect((await scan(undefined, { ...IMAGE, data: maxData.repeat(2) })).status).toBe(413);
    expect(gpunet).toHaveBeenCalledTimes(2); // only the first valid scan (vision + scoring)
  });

  it("redacts key error when 401 occurs and does not log the upstream body", async () => {
    gpunet.mockResolvedValueOnce(new Response("invalid key: gpunet-test-secret", { status: 401 }));
    await scan();
    const logs = (console.error as ReturnType<typeof vi.fn>).mock.calls.flat().map(String).join(" ");
    expect(logs).not.toContain("gpunet-test-secret");
  });
});

describe("the GPUNET client, over a real connection", () => {
  let server: Server;
  async function readerFor(listener: RequestListener, timeoutMs = 150) {
    vi.unstubAllGlobals();
    server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return gpunetReader({ apiKey: "k", baseUrl: `http://127.0.0.1:${port}/api/v1`, timeoutMs });
  }
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("times out when no answer comes", async () => {
    const read = await readerFor(() => {});
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("times out when the response body stalls halfway", async () => {
    const read = await readerFor((_req, res) => void res.write('{"choices":['));
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("shares the timeout budget across vision and scoring", async () => {
    let calls = 0;
    const read = await readerFor((_req, res) => {
      calls++;
      if (calls === 1) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ contact: CONTACT }) }, finish_reason: "stop" }] }));
      }
      // Second call hangs intentionally.
    }, 150);
    await expect(read(IMAGE, PROFILE)).rejects.toMatchObject({ kind: "timeout" });
    expect(calls).toBe(2);
  });

  it("reports a broken connection and recovers on the next request", async () => {
    let isDown = true;
    const read = await readerFor((req, res) => {
      if (isDown) {
        req.socket.destroy();
      } else {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ contact: CONTACT }) }, finish_reason: "stop" }] }));
      }
    });
    await expect(read(IMAGE, null)).rejects.toMatchObject({ kind: "unavailable" });
    isDown = false;
    await expect(read(IMAGE, null)).resolves.toEqual({ contact: CONTACT, score: null });
  });

  it("sends the browser User-Agent header over HTTP", async () => {
    let seenUserAgent: string | undefined;
    const read = await readerFor((req, res) => {
      seenUserAgent = req.headers["user-agent"];
      if (!seenUserAgent?.startsWith("Mozilla/5.0")) {
        res.statusCode = 403;
        res.end("error code: 1010");
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ contact: CONTACT }) }, finish_reason: "stop" }] }));
    });
    await expect(read(IMAGE, null)).resolves.toEqual({ contact: CONTACT, score: null });
    expect(seenUserAgent).toBe(GPUNET_USER_AGENT);
  });
});
