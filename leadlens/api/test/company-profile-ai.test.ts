import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROFILE_CACHE_TTL_SECONDS,
  profileCacheKey,
  WEBSITE_CACHE_TTL_SECONDS,
  websiteCacheKey,
} from "../src/ai/cache";
import { MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR } from "../src/ai/company-profile-ai";
import {
  DEFAULT_GPUNET_BASE_URL,
  DEFAULT_GPUNET_SCORING_MODEL,
  GPUNET_USER_AGENT,
  gpunetCompanyProfiler,
} from "../src/ai/gpunet";
import { companyProfileFetcher } from "../src/ai/provider";
import { DOH_ENDPOINT } from "../src/ai/website-fetch";
import { FakeKV } from "./fake-kv";
import { createApi, idOf } from "./helpers";

const KNOWN_DRAFT = {
  company: "Stripe",
  what_they_sell: "Online payment processing APIs, billing software, and financial infrastructure for internet businesses.",
  ideal_customer: "Software companies, e-commerce brands, SaaS founders, and engineering or finance leads managing online payments.",
  industries: ["Fintech", "Payments", "SaaS"],
  confidence: "high",
  notes: "Well-known public company. Review and tailor to your specific sales motion before saving.",
};

const UNKNOWN_DRAFT = {
  company: "Zyrblx Holdings 99123",
  what_they_sell: "",
  ideal_customer: "",
  industries: [],
  confidence: "low",
  notes: "I do not have reliable information about this company. Please fill in these details manually.",
};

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

const lookup = (company: unknown = "Stripe", sender = user, website?: unknown) =>
  sender.send("POST", "/ai/company-profile", website === undefined ? { company } : { company, website });

const insertDoneScans = (userId: string, count: number) => {
  const period = new Date().toISOString().slice(0, 7);
  const now = new Date().toISOString();
  const stmt = api.db.sqlite.prepare(
    "INSERT INTO scans (user_id, id, period, status, started_at, result) VALUES (?, ?, ?, 'done', ?, '{}')",
  );
  for (let i = 1; i <= count; i++) {
    stmt.run(userId, idOf(i), period, now);
  }
};

beforeEach(async () => {
  vi.stubGlobal("fetch", gpunet);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gpunet.mockReset();
  gpunet.mockImplementation(async () => says(KNOWN_DRAFT));
  api = createApi();
  Object.assign(api.env, { GPUNET_API_KEY: "gpunet-test-secret" });
  user = await api.signIn("asha");
  api.db.sqlite.prepare("UPDATE users SET plan = 'pro'").run();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /ai/company-profile", () => {
  it("fetches a structured draft via GPUNET scoring model and never auto-saves or consumes scans", async () => {
    const { status, body } = await lookup("Stripe");
    expect(status).toBe(200);
    expect(body.draft).toEqual(KNOWN_DRAFT);
    expect(body.quota).toMatchObject({ used: 0, limit: 200 });

    // Never auto-saves to company_profiles or inserts into scans.
    expect((await user.send("GET", "/company-profile")).body).toEqual({ profile: null });
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM scans").get()).toMatchObject({ n: 0 });

    expect(gpunet).toHaveBeenCalledTimes(1);
    const [url, init] = gpunet.mock.calls[0]!;
    expect(url).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
    expect(url).not.toContain("gpunet-test-secret");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer gpunet-test-secret");
    expect(new Headers(init.headers).get("User-Agent")).toBe(GPUNET_USER_AGENT);

    const reqBody = JSON.parse(init.body as string);
    expect(reqBody.model).toBe(DEFAULT_GPUNET_SCORING_MODEL);
    expect(reqBody.temperature).toBe(0);
    expect(reqBody).not.toHaveProperty("response_format");
    expect(reqBody.messages[0].content).toContain("Never fabricate or guess specific facts");
    expect(reqBody.messages[1].content).toContain(JSON.stringify({ company: "Stripe" }));
  });

  it("parses a company profile draft wrapped in markdown code fences", async () => {
    gpunet.mockResolvedValueOnce(says(`\`\`\`json\n${JSON.stringify(KNOWN_DRAFT)}\n\`\`\``));
    const { status, body } = await lookup("Stripe");
    expect(status).toBe(200);
    expect(body.draft).toEqual(KNOWN_DRAFT);
  });

  it("supports env-configured GPUNET base URL and scoring model", async () => {
    Object.assign(api.env, {
      GPUNET_BASE_URL: "https://proxy.example.com/v1///",
      GPUNET_SCORING_MODEL: "custom/score-model",
    });
    const { status } = await lookup("Acme");
    expect(status).toBe(200);
    expect(gpunet.mock.calls[0]![0]).toBe("https://proxy.example.com/v1/chat/completions");
    expect(JSON.parse(gpunet.mock.calls[0]![1].body as string).model).toBe("custom/score-model");
  });

  it("handles an unknown company honestly with low confidence and empty fields", async () => {
    gpunet.mockResolvedValueOnce(says(UNKNOWN_DRAFT));
    const { status, body } = await lookup("Zyrblx Holdings 99123");
    expect(status).toBe(200);
    expect(body.draft).toEqual(UNKNOWN_DRAFT);
    expect(body.draft.confidence).toBe("low");
    expect(body.draft.what_they_sell).toBe("");
    expect(body.draft.ideal_customer).toBe("");
    expect(body.draft.industries).toEqual([]);
    expect(body.draft.notes.toLowerCase()).toContain("do not have reliable information");
  });

  it("adds an honest fallback note if the model returns low confidence with empty notes", async () => {
    gpunet.mockResolvedValueOnce(says({ ...UNKNOWN_DRAFT, notes: "" }));
    const { status, body } = await lookup("Zyrblx Holdings 99123");
    expect(status).toBe(200);
    expect(body.draft.confidence).toBe("low");
    expect(body.draft.notes).toContain("Limited reliable information");
  });

  it("requires authentication before calling GPUNET", async () => {
    const res = await api.send("POST", "/ai/company-profile", { body: { company: "Stripe" } });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("not_signed_in");
    expect(gpunet).not.toHaveBeenCalled();
  });

  it("enforces paid-plan gate consistent with quota logic", async () => {
    // Free user gets 402 plan_required.
    api.db.sqlite.prepare("UPDATE users SET plan = 'free'").run();
    const freeRes = await lookup("Stripe");
    expect(freeRes.status).toBe(402);
    expect(freeRes.body.error.code).toBe("plan_required");
    expect(freeRes.body.quota).toMatchObject({ used: 0, limit: 0 });
    expect(gpunet).not.toHaveBeenCalled();

    // Paid subscription overrides users.plan='free'.
    const future = new Date(Date.now() + 86_400_000).toISOString();
    api.db.sqlite
      .prepare(
        "INSERT INTO subscriptions (user_id, plan, period_end, cancel_at_end, version, updated_at) VALUES (?, 'pro', ?, 0, 1, ?)",
      )
      .run(user.id, future, new Date().toISOString());
    expect((await lookup("Stripe")).status).toBe(200);

    // Expired subscription falls back to free again.
    const past = new Date(Date.now() - 86_400_000).toISOString();
    api.db.sqlite
      .prepare("UPDATE subscriptions SET period_end = ? WHERE user_id = ?")
      .run(past, user.id);
    const expiredRes = await lookup("Stripe");
    expect(expiredRes.status).toBe(402);
    expect(expiredRes.body.error.code).toBe("plan_required");
  });

  it("returns 402 scan_limit_reached when the user's monthly AI quota is exhausted", async () => {
    api.db.sqlite.prepare("UPDATE plans SET scans_per_month = 2 WHERE id = 'pro'").run();
    insertDoneScans(user.id, 2);
    const res = await lookup("Stripe");
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("scan_limit_reached");
    expect(res.body.quota).toMatchObject({ used: 2, limit: 2 });
    expect(gpunet).not.toHaveBeenCalled();
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["overlong company name", "A".repeat(201)],
    ["non-string", 123],
  ])("rejects invalid company input (%s) without calling GPUNET or consuming rate limit", async (_name, company) => {
    const res = await lookup(company);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_request");
    expect(gpunet).not.toHaveBeenCalled();
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 0 });
  });

  it("rejects unknown fields and invalid JSON bodies", async () => {
    const extra = await user.send("POST", "/ai/company-profile", { company: "Stripe", autoSave: true });
    expect(extra.status).toBe(400);
    const badJson = await user.sendRaw("POST", "/ai/company-profile", "{broken", {
      "Content-Type": "application/json",
    });
    expect(badJson.status).toBe(400);
    expect(gpunet).not.toHaveBeenCalled();
  });

  it("enforces atomic per-user rate limit across parallel requests and resets after an hour", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T10:00:00.000Z"), toFake: ["Date"] });
    const replies = await Promise.all(
      Array.from({ length: MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR + 4 }, () => lookup("Stripe")),
    );
    expect(replies.filter((r) => r.status === 200)).toHaveLength(MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR);
    const limited = replies.filter((r) => r.status === 429);
    expect(limited).toHaveLength(4);
    for (const r of limited) {
      expect(r.body.error.code).toBe("rate_limited");
      expect(Number(r.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
    expect(gpunet).toHaveBeenCalledTimes(MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR);

    // Another paid user has their own independent rate limit.
    const other = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'pro' WHERE id = ?").run(other.id);
    expect((await lookup("Stripe", other)).status).toBe(200);

    // After 1 hour, window resets for the first user.
    vi.setSystemTime(new Date("2026-12-31T11:00:01.000Z"));
    expect((await lookup("Stripe")).status).toBe(200);
  });

  it("enforces provider selection rules for GPUNET company profiler", () => {
    expect(companyProfileFetcher({ ...api.env, GPUNET_API_KEY: "" })).toBeNull();
    expect(companyProfileFetcher({ ...api.env, AI_PROVIDER: "gemini", GPUNET_API_KEY: "gk" })).toBeNull();
    expect(companyProfileFetcher({ ...api.env, AI_PROVIDER: "gpunet", GPUNET_API_KEY: "gk" })).not.toBeNull();
    expect(companyProfileFetcher({ ...api.env, AI_PROVIDER: "unknown", GPUNET_API_KEY: "gk" })).toBeNull();
  });
});

describe("POST /ai/company-profile failure paths", () => {
  it("returns 503 when GPUNET_API_KEY is unset without recording a lookup", async () => {
    api.env.GPUNET_API_KEY = "";
    const res = await lookup("Stripe");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("ai_unavailable");
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 0 });
  });

  it.each([
    ["timeout", async () => { throw new DOMException("", "TimeoutError"); }, 503, "ai_timeout", "30"],
    ["401 unauthorized", async () => new Response("bad key gpunet-test-secret", { status: 401 }), 503, "ai_unavailable", null],
    ["403 forbidden", async () => new Response("forbidden", { status: 403 }), 503, "ai_unavailable", null],
    ["429 rate limited", async () => new Response("rate limited", { status: 429 }), 503, "ai_unavailable", "30"],
    ["503 upstream down", async () => new Response("overloaded", { status: 503 }), 503, "ai_unavailable", "30"],
    ["network error", async () => { throw new TypeError("fetch failed"); }, 503, "ai_unavailable", "30"],
    ["non-JSON envelope", async () => new Response("<html>502</html>"), 503, "ai_unavailable", "30"],
    ["content_filter refusal", async () => says("", "content_filter"), 422, "profile_refused", null],
  ])("handles provider %s cleanly without leaking secrets and recovers next call", async (_name, reply, status, code, retryAfter) => {
    gpunet.mockImplementationOnce(reply as never);
    const failed = await lookup("Stripe");
    expect(failed.status).toBe(status);
    expect(failed.body.error.code).toBe(code);
    expect(failed.headers.get("Retry-After")).toBe(retryAfter);
    expect(JSON.stringify(failed.body)).not.toContain("gpunet-test-secret");
    const logs = (console.error as ReturnType<typeof vi.fn>).mock.calls.flat().map(String).join(" ");
    expect(logs).not.toContain("gpunet-test-secret");

    // Recovers once GPUNET is back.
    expect((await lookup("Stripe")).status).toBe(200);
  });

  it.each([
    ["not JSON", "Sure! Stripe is a payments company."],
    ["unclosed code fence", `\`\`\`json\n${JSON.stringify(KNOWN_DRAFT)}`],
    ["truncated JSON", '{"company":"Stripe","what_they_sell":"Pay'],
    ["empty string", ""],
    ["null JSON", "null"],
    ["array JSON", "[]"],
    ["missing required fields", JSON.stringify({ company: "Stripe" })],
    ["empty company", JSON.stringify({ ...KNOWN_DRAFT, company: "   " })],
    ["invalid confidence enum", JSON.stringify({ ...KNOWN_DRAFT, confidence: "maybe" })],
    ["numeric confidence", JSON.stringify({ ...KNOWN_DRAFT, confidence: 0.9 })],
    ["empty industry item", JSON.stringify({ ...KNOWN_DRAFT, industries: ["Fintech", ""] })],
    ["too many industries", JSON.stringify({ ...KNOWN_DRAFT, industries: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] })],
    ["overlong what_they_sell", JSON.stringify({ ...KNOWN_DRAFT, what_they_sell: "x".repeat(2001) })],
    ["overlong ideal_customer", JSON.stringify({ ...KNOWN_DRAFT, ideal_customer: "x".repeat(2001) })],
  ])("rejects malformed model output (%s) with 502 ai_bad_answer", async (_name, payload) => {
    gpunet.mockResolvedValueOnce(says(payload));
    const res = await lookup("Stripe");
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("ai_bad_answer");
  });

  it("takes an answer without any choice for an outage", async () => {
    gpunet.mockResolvedValueOnce(Response.json({ choices: [] }));
    expect(await lookup("Stripe")).toMatchObject({ status: 503, body: { error: { code: "ai_unavailable" } } });
  });

  it("answers 503 before calling GPUNET when database is unavailable", async () => {
    api.db.outage = new Error("D1_ERROR: Network connection lost.");
    expect((await lookup("Stripe")).status).toBe(503);
    expect(gpunet).not.toHaveBeenCalled();
    api.db.outage = null;
    expect((await lookup("Stripe")).status).toBe(200);
  });
});

describe("gpunetCompanyProfiler over a real HTTP connection", () => {
  let server: Server;
  async function profilerFor(listener: RequestListener, timeoutMs = 150) {
    vi.unstubAllGlobals();
    server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return gpunetCompanyProfiler({
      apiKey: "k",
      baseUrl: `http://127.0.0.1:${port}/api/v1`,
      timeoutMs,
    });
  }
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  it("times out when no answer arrives", async () => {
    const fetchDraft = await profilerFor(() => {});
    await expect(fetchDraft("Stripe")).rejects.toMatchObject({ kind: "timeout" });
  });

  it("times out when the response body stalls halfway", async () => {
    const fetchDraft = await profilerFor((_req, res) => void res.write('{"choices":['));
    await expect(fetchDraft("Stripe")).rejects.toMatchObject({ kind: "timeout" });
  });

  it("reports a broken connection and recovers on the next request", async () => {
    let isDown = true;
    const fetchDraft = await profilerFor((req, res) => {
      if (isDown) {
        req.socket.destroy();
      } else {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(KNOWN_DRAFT) }, finish_reason: "stop" }],
          }),
        );
      }
    });
    await expect(fetchDraft("Stripe")).rejects.toMatchObject({ kind: "unavailable" });
    isDown = false;
    await expect(fetchDraft("Stripe")).resolves.toEqual(KNOWN_DRAFT);
  });

  it("sends the browser User-Agent header", async () => {
    let seenUa: string | undefined;
    const fetchDraft = await profilerFor((req, res) => {
      seenUa = req.headers["user-agent"];
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(KNOWN_DRAFT) }, finish_reason: "stop" }],
        }),
      );
    });
    await expect(fetchDraft("Stripe")).resolves.toEqual(KNOWN_DRAFT);
    expect(seenUa).toBe(GPUNET_USER_AGENT);
  });
});

describe("POST /ai/company-profile website grounding & SSRF protection", () => {
  const GPUNET_DRAFT = {
    company: "GPU.net",
    what_they_sell: "Decentralized GPU compute cloud for training and running AI workloads.",
    ideal_customer: "AI startups, ML engineers, and enterprises needing on-demand GPU clusters.",
    industries: ["Cloud Computing", "AI Infrastructure"],
    confidence: "high",
    notes: "Grounded in fetched homepage. Review before saving.",
  };

  function routeWebsiteFetch(options: {
    doh?: (url: URL) => Response;
    site?: (url: URL, init?: RequestInit) => Response | Promise<Response>;
    ai?: (url: string, init: RequestInit) => Response | Promise<Response>;
  }) {
    gpunet.mockImplementation(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        if (options.doh) return options.doh(url);
        const type = url.searchParams.get("type");
        return Response.json({
          Status: 0,
          Answer: type === "A" ? [{ type: 1, data: "104.21.10.20" }] : [],
        });
      }
      if (url.origin === new URL(DEFAULT_GPUNET_BASE_URL).origin) {
        return options.ai ? options.ai(input, init) : says(GPUNET_DRAFT);
      }
      if (options.site) return options.site(url, init);
      return new Response(
        `<html><head><title>GPU.net</title><style>body{margin:0}</style></head><body><h1>GPU.net</h1><p>Decentralized GPU cloud for AI.</p><script>console.log(1)</script></body></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    });
  }

  it("fetches public homepage, strips HTML, and grounds GPUNET prompt strictly on website text", async () => {
    routeWebsiteFetch({});
    const { status, body } = await lookup("GPU.net", user, "https://www.gpu.net/");
    expect(status).toBe(200);
    expect(body.draft).toEqual(GPUNET_DRAFT);

    const aiCall = gpunet.mock.calls.find(([u]) => u.startsWith(DEFAULT_GPUNET_BASE_URL));
    expect(aiCall).toBeDefined();
    const reqBody = JSON.parse(aiCall![1].body as string);
    expect(reqBody.messages[0].content).toContain("Base every field strictly on the provided website text");
    expect(reqBody.messages[1].content).toContain("https://www.gpu.net/");
    expect(reqBody.messages[1].content).toContain("Decentralized GPU cloud for AI.");
    expect(reqBody.messages[1].content).not.toContain("console.log");
    expect(reqBody.messages[1].content).not.toContain("margin:0");
  });

  it("treats empty website string as omitted without DNS or homepage fetch", async () => {
    const { status } = await lookup("Stripe", user, "   ");
    expect(status).toBe(200);
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(gpunet.mock.calls[0]![0]).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
  });

  it.each([
    ["http URL", "http://www.gpu.net/"],
    ["ftp URL", "ftp://www.gpu.net/"],
    ["javascript URL", "javascript:alert(1)"],
    ["plain text", "not-a-url"],
    ["missing scheme", "www.gpu.net"],
    ["credentials in URL", "https://user:pass@www.gpu.net/"],
    ["custom port", "https://www.gpu.net:8443/"],
    ["non-string", 42],
  ])("rejects invalid website URL (%s) with 400 invalid_request without outbound calls", async (_name, website) => {
    const res = await lookup("GPU.net", user, website);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_request");
    expect(gpunet).not.toHaveBeenCalled();
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 0 });
  });

  it.each([
    ["localhost", "https://localhost/"],
    ["loopback IPv4", "https://127.0.0.1/"],
    ["private 10.x", "https://10.0.0.1/"],
    ["private 192.168.x", "https://192.168.1.1/"],
    ["metadata IP", "https://169.254.169.254/latest/meta-data/"],
    ["loopback IPv6", "https://[::1]/"],
    ["metadata hostname", "https://metadata.google.internal/"],
  ])("rejects blocked host (%s) with 400 blocked_website without outbound calls or rate-limit hit", async (_name, website) => {
    const res = await lookup("Acme", user, website);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("blocked_website");
    expect(gpunet).not.toHaveBeenCalled();
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 0 });
  });

  it("blocks a redirect to cloud metadata IP with 400 blocked_website and never calls GPUNET", async () => {
    const visited: string[] = [];
    routeWebsiteFetch({
      site: (url) => {
        visited.push(url.toString());
        return new Response(null, {
          status: 302,
          headers: { Location: "https://169.254.169.254/latest/meta-data/" },
        });
      },
    });
    const res = await lookup("Evil", user, "https://public.example/");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("blocked_website");
    expect(visited).toEqual(["https://public.example/"]);
    expect(gpunet.mock.calls.some(([u]) => u.startsWith(DEFAULT_GPUNET_BASE_URL))).toBe(false);
  });

  it("falls back to name-only profile with explanatory note when website is unreachable", async () => {
    routeWebsiteFetch({
      site: () => {
        throw new TypeError("fetch failed");
      },
      ai: () => says({ ...KNOWN_DRAFT, company: "Stripe" }),
    });
    const { status, body } = await lookup("Stripe", user, "https://down.example/");
    expect(status).toBe(200);
    expect(body.draft.notes).toContain("Could not fetch down.example");
    expect(body.draft.notes).toContain("Drafted from company name instead.");

    const aiCall = gpunet.mock.calls.find(([u]) => u.startsWith(DEFAULT_GPUNET_BASE_URL));
    const reqBody = JSON.parse(aiCall![1].body as string);
    expect(reqBody.messages[0].content).toContain("from a company name");
    expect(reqBody.messages[1].content).toBe(`Draft a company profile for:\n${JSON.stringify({ company: "Stripe" })}`);
  });

  it("falls back to name-only when website returns non-HTML or exceeds 500KB and keeps notes <= 1000 chars", async () => {
    routeWebsiteFetch({
      site: () => new Response('{"hello":"world"}', { headers: { "Content-Type": "application/json" } }),
      ai: () => says({ ...KNOWN_DRAFT, notes: "n".repeat(995) }),
    });
    const res = await lookup("Stripe", user, "https://api.example/");
    expect(res.status).toBe(200);
    expect(res.body.draft.notes).toContain("Could not fetch api.example");
    expect(res.body.draft.notes.length).toBeLessThanOrEqual(1000);
  });
});

describe("POST /ai/company-profile KV caching", () => {
  const MEDIUM_DRAFT = {
    ...KNOWN_DRAFT,
    company: "Acme Corp",
    confidence: "medium" as const,
  };

  function setupWebsiteMock(siteDraft = { ...KNOWN_DRAFT, company: "GPU.net" }) {
    gpunet.mockImplementation(async (input: string) => {
      const url = new URL(input);
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return Response.json({
          Status: 0,
          Answer: url.searchParams.get("type") === "A" ? [{ type: 1, data: "104.21.10.20" }] : [],
        });
      }
      if (url.origin === new URL(DEFAULT_GPUNET_BASE_URL).origin) {
        return says(siteDraft);
      }
      return new Response(
        `<html><head><title>GPU.net</title></head><body><p>Decentralized GPU cloud.</p></body></html>`,
        { headers: { "Content-Type": "text/html" } },
      );
    });
  }

  it("caches high and medium name-only drafts for 30 days, normalizes keys, skips GPUNET and rate limit", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;

    const first = await lookup("  Stripe  ");
    expect(first.status).toBe(200);
    expect(first.body.draft).toEqual(KNOWN_DRAFT);
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 1 });
    expect(kv.entries.get(await profileCacheKey("stripe"))?.expirationTtl).toBe(PROFILE_CACHE_TTL_SECONDS);
    expect(PROFILE_CACHE_TTL_SECONDS).toBe(30 * 24 * 60 * 60);

    // Medium confidence is also cached.
    gpunet.mockResolvedValueOnce(says(MEDIUM_DRAFT));
    expect((await lookup("Acme Corp")).status).toBe(200);
    expect(kv.entries.get(await profileCacheKey("acme   corp"))?.expirationTtl).toBe(PROFILE_CACHE_TTL_SECONDS);

    // Cache hit with differently cased/spaced name skips GPUNET and does not add a lookup row.
    const second = await lookup("STRIPE");
    expect(second.status).toBe(200);
    expect(second.body.draft).toEqual(KNOWN_DRAFT);
    expect(gpunet).toHaveBeenCalledTimes(2);
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 2 });

    // Even when a user has already hit the hourly rate limit, a cache hit still succeeds.
    const nowIso = new Date().toISOString();
    const stmt = api.db.sqlite.prepare(
      "INSERT INTO company_profile_lookups (id, user_id, created_at) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < MAX_COMPANY_PROFILE_LOOKUPS_PER_HOUR; i++) {
      stmt.run(crypto.randomUUID(), user.id, nowIso);
    }
    expect((await lookup("stripe")).status).toBe(200);
    expect((await lookup("Never Seen Co")).status).toBe(429);
    expect(gpunet).toHaveBeenCalledTimes(2);
  });

  it("caches grounded drafts (30d) and website text (7d) separately from name-only keys", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;
    const groundedDraft = { ...KNOWN_DRAFT, company: "GPU.net", notes: "Grounded draft." };
    setupWebsiteMock(groundedDraft);

    const first = await lookup("GPU.net", user, "https://www.gpu.net/");
    expect(first.status).toBe(200);
    expect(first.body.draft).toEqual(groundedDraft);
    expect(kv.entries.get(await profileCacheKey("gpu.net", "https://www.gpu.net/"))?.expirationTtl).toBe(
      PROFILE_CACHE_TTL_SECONDS,
    );
    expect(kv.entries.get(await websiteCacheKey("https://www.gpu.net/"))?.expirationTtl).toBe(
      WEBSITE_CACHE_TTL_SECONDS,
    );

    const callsAfterFirst = gpunet.mock.calls.length;
    const second = await lookup("  gpu.net ", user, "https://WWW.GPU.NET/#about");
    expect(second.status).toBe(200);
    expect(second.body.draft).toEqual(groundedDraft);
    expect(gpunet.mock.calls.length).toBe(callsAfterFirst);
    expect(api.db.sqlite.prepare("SELECT COUNT(*) AS n FROM company_profile_lookups").get()).toMatchObject({ n: 1 });

    // Name-only lookup uses a distinct key (does not hit the website-grounded cache entry).
    const nameOnly = await lookup("GPU.net");
    expect(nameOnly.status).toBe(200);
    expect(gpunet.mock.calls.length).toBe(callsAfterFirst + 1);
  });

  it("reuses cached website text when a previous grounded lookup returned low confidence", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;
    setupWebsiteMock({ ...UNKNOWN_DRAFT, company: "Sparse Co" });

    const first = await lookup("Sparse Co", user, "https://sparse.example/");
    expect(first.status).toBe(200);
    expect(first.body.draft.confidence).toBe("low");
    // Low-confidence draft is NOT cached, but fetched website text IS cached.
    expect(kv.entries.has(await profileCacheKey("sparse co", "https://sparse.example/"))).toBe(false);
    expect(kv.entries.has(await websiteCacheKey("https://sparse.example/"))).toBe(true);

    gpunet.mockClear();
    setupWebsiteMock({ ...KNOWN_DRAFT, company: "Sparse Co" });
    const second = await lookup("Sparse Co", user, "https://sparse.example/");
    expect(second.status).toBe(200);
    // Only GPUNET was called on retry — no DoH or website fetch!
    expect(gpunet).toHaveBeenCalledTimes(1);
    expect(gpunet.mock.calls[0]![0]).toBe(`${DEFAULT_GPUNET_BASE_URL}/chat/completions`);
  });

  it("never caches low-confidence unknown drafts or transient website-fetch fallbacks", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;

    gpunet.mockResolvedValueOnce(says(UNKNOWN_DRAFT));
    expect((await lookup("Zyrblx Holdings 99123")).status).toBe(200);
    expect(kv.entries.size).toBe(0);

    // Website fetch fails -> fallback name-only draft is NOT cached under (company, website).
    gpunet.mockImplementation(async (input: string) => {
      const url = new URL(input);
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return Response.json({ Status: 0, Answer: [{ type: 1, data: "93.184.216.34" }] });
      }
      if (url.origin === new URL(DEFAULT_GPUNET_BASE_URL).origin) {
        return says(KNOWN_DRAFT);
      }
      throw new TypeError("fetch failed");
    });
    const fallback = await lookup("Stripe", user, "https://down.example/");
    expect(fallback.status).toBe(200);
    expect(fallback.body.draft.notes).toContain("Could not fetch down.example");
    expect(kv.entries.has(await profileCacheKey("stripe", "https://down.example/"))).toBe(false);
    expect(kv.entries.has(await websiteCacheKey("https://down.example/"))).toBe(false);
  });

  it("enforces paid plan, quota, and SSRF checks before reading cache; returns requesting user's quota on hit", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;
    expect((await lookup("Stripe")).status).toBe(200);

    // Another paid user gets cached draft with their own quota.
    const teamUser = await api.signIn("ravi");
    api.db.sqlite.prepare("UPDATE users SET plan = 'team' WHERE id = ?").run(teamUser.id);
    const hit = await lookup("Stripe", teamUser);
    expect(hit.status).toBe(200);
    expect(hit.body.draft).toEqual(KNOWN_DRAFT);
    expect(hit.body.quota).toMatchObject({ used: 0, limit: 1000 });
    expect(gpunet).toHaveBeenCalledTimes(1);

    // Free user still gets 402 plan_required even though Stripe is cached.
    const freeUser = await api.signIn("maya");
    expect((await lookup("Stripe", freeUser)).status).toBe(402);

    // Exhausted quota user still gets 402 scan_limit_reached even on cache hit.
    api.db.sqlite.prepare("UPDATE plans SET scans_per_month = 1 WHERE id = 'pro'").run();
    insertDoneScans(user.id, 1);
    const exhausted = await lookup("Stripe", user);
    expect(exhausted.status).toBe(402);
    expect(exhausted.body.error.code).toBe("scan_limit_reached");

    // SSRF-blocked URL still fails 400 before KV read.
    const getsBefore = kv.getCount;
    const blocked = await lookup("Stripe", teamUser, "https://169.254.169.254/");
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe("blocked_website");
    expect(kv.getCount).toBe(getsBefore);

    // Cache hit still succeeds when GPUNET_API_KEY is unset.
    api.env.GPUNET_API_KEY = "";
    const offlineHit = await lookup("Stripe", teamUser);
    expect(offlineHit.status).toBe(200);
    expect(offlineHit.body.draft).toEqual(KNOWN_DRAFT);
  });

  it("degrades gracefully on KV outages, corrupt JSON, and injected low-confidence cache entries", async () => {
    const kv = new FakeKV();
    api.env.CACHE = kv.binding;

    // Outage on both read and write still serves 200 via GPUNET.
    kv.getOutage = new Error("KV unavailable");
    kv.putOutage = new Error("KV quota exceeded");
    expect((await lookup("Stripe")).status).toBe(200);
    expect(gpunet).toHaveBeenCalledTimes(1);

    kv.getOutage = null;
    kv.putOutage = null;
    const key = await profileCacheKey("stripe");

    // Corrupt JSON is ignored and replaced by a fresh GPUNET lookup.
    kv.entries.set(key, { value: "{corrupt" });
    expect((await lookup("Stripe")).status).toBe(200);
    expect(gpunet).toHaveBeenCalledTimes(2);

    // Injected low-confidence draft is never served from cache.
    kv.entries.set(key, { value: JSON.stringify(UNKNOWN_DRAFT) });
    const refreshed = await lookup("Stripe");
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.draft).toEqual(KNOWN_DRAFT);
    expect(gpunet).toHaveBeenCalledTimes(3);
  });
});
