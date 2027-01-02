import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, NetworkError } from "./api-client";

const record = { id: "a", version: 1 };
const answer = (body: unknown, status = 200, headers = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

function clientFor(reply: () => Promise<Response> | Response) {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply());
  return { fetcher, client: new ApiClient("https://api.example.com", fetcher as unknown as typeof fetch) };
}

afterEach(() => void vi.useRealTimers());

describe("ApiClient", () => {
  it("sends the token and the body", async () => {
    const { client, fetcher } = clientFor(() => answer(record));
    await client.update("secret", "leads", "a", { notes: "x" });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://api.example.com/leads/a");
    expect(init).toMatchObject({
      method: "PATCH",
      body: '{"notes":"x"}',
      headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
    });
  });

  it("asks for pages by cursor", async () => {
    const { client, fetcher } = clientFor(() => answer({ items: [record], cursor: "1.a", hasMore: false }));
    await client.list("secret", "leads", null, 200);
    await client.list("secret", "leads", "1.a", 200);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.example.com/leads?limit=200",
      "https://api.example.com/leads?limit=200&after=1.a",
    ]);
  });

  it("passes on what the API says is wrong, with the saved copy", async () => {
    const { client } = clientFor(() =>
      answer({ error: { code: "conflict", message: "Changed." }, current: record }, 409, { "Retry-After": "2" }),
    );
    await expect(client.create("secret", "leads", {})).rejects.toMatchObject({
      status: 409,
      code: "conflict",
      message: "Changed.",
      current: record,
      retryAfterMs: 2000,
    });
  });

  it("passes on the AI quota of a failure, unless it is malformed", async () => {
    const quota = { used: 3, limit: 5, resetsAt: "2027-02-01T00:00:00.000Z" };
    const error = { code: "card_refused", message: "No." };
    const image = { mimeType: "image/jpeg", data: "/9j/" } as const;
    const withQuota = clientFor(() => answer({ error, quota }, 422));
    await expect(withQuota.client.aiScan("secret", "1", image)).rejects.toMatchObject({ quota });
    const malformed = clientFor(() => answer({ error, quota: { used: "3" } }, 422));
    await expect(malformed.client.aiScan("secret", "1", image)).rejects.toMatchObject({ quota: null });
  });

  it("copes with an error page that is not JSON", async () => {
    const { client } = clientFor(() => answer("<h1>Bad gateway</h1>", 502));
    await expect(client.create("secret", "leads", {})).rejects.toBeInstanceOf(ApiError);
  });

  it.each([
    ["a Wi-Fi sign-in page", "<html>Welcome to the hotel</html>"],
    ["an empty answer", ""],
    ["null", null],
    ["JSON of something else", { hello: "world" }],
  ])("does not take %s for an answer of the API", async (_, body) => {
    const { client } = clientFor(() => answer(body));
    await expect(client.list("secret", "leads", null, 1)).rejects.toBeInstanceOf(NetworkError);
    await expect(client.remove("secret", "leads", "a", 1)).rejects.toBeInstanceOf(NetworkError);
    await expect(client.signIn("credential")).rejects.toBeInstanceOf(NetworkError);
  });

  it("gives up on a request that never ends", async () => {
    vi.useFakeTimers();
    const client = new ApiClient(
      "https://api.example.com",
      ((_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))) as typeof fetch,
    );
    const result = expect(client.create("secret", "leads", {})).rejects.toBeInstanceOf(NetworkError);
    await vi.advanceTimersByTimeAsync(90_000);
    await result;
  });

  it("uploads raw lead photos with Content-Type and surfaces API errors", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
    const { client, fetcher } = clientFor(() =>
      answer({ lead: { ...record, photoKey: "leads/u/a" }, photoKey: "leads/u/a" }),
    );
    const saved = await client.uploadLeadPhoto("secret", "a", bytes, "image/jpeg");
    expect(saved.photoKey).toBe("leads/u/a");
    expect(fetcher.mock.calls[0]![0]).toBe("https://api.example.com/leads/a/photo");
    expect(fetcher.mock.calls[0]![1]).toMatchObject({
      method: "PUT",
      headers: { Authorization: "Bearer secret", "Content-Type": "image/jpeg" },
    });

    const failing = clientFor(() =>
      answer({ error: { code: "plan_required", message: "Paid only." } }, 402),
    );
    await expect(failing.client.uploadLeadPhoto("secret", "a", bytes, "image/jpeg")).rejects.toMatchObject({
      status: 402,
      code: "plan_required",
    });
  });

  it("fetches plans, quota, analytics and posts CRM push requests", async () => {
    const { client, fetcher } = clientFor(() =>
      answer({
        plans: [{ id: "free", name: "Free", scansPerMonth: 0, pricePaise: null }],
        quota: { used: 1, limit: 200, resetsAt: "2027-01-01T00:00:00.000Z" },
        analytics: { totalLeads: 2 },
        result: { provider: "hubspot", pushed: 1, skipped: 0, mode: "mock", records: [] },
      }),
    );
    expect((await client.getPlans())[0]?.id).toBe("free");
    expect((await client.getScanQuota("t")).used).toBe(1);
    expect((await client.getAnalytics("t")).totalLeads).toBe(2);
    expect((await client.pushToCrm("t", "hubspot", ["a"])).mode).toBe("mock");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.example.com/plans",
      "https://api.example.com/ai/quota",
      "https://api.example.com/analytics",
      "https://api.example.com/integrations/crm/push",
    ]);
  });

  it("handles company profile, card CRUD, AI scan, and subscription downgrade/cancel/resume", async () => {
    const profile = { company: "Northline", offering: "Fabrics", idealCustomer: "" };
    const card = {
      slug: "asha-rao",
      visibility: "public" as const,
      hiddenFields: [],
      leadForm: true,
      name: "Asha Rao",
      title: "",
      company: "",
      phone: "",
      email: "",
      website: "",
      location: "",
      bio: "",
    };
    const sub = { plan: "team" as const, status: "active" as const, periodEnd: "2027-01-31T00:00:00.000Z", nextPlan: "pro" as const, nextPeriodEnd: null };
    const { client, fetcher } = clientFor(() => answer({ profile, card, ...sub }));

    expect(await client.getCompanyProfile("t")).toEqual(profile);
    expect(await client.saveCompanyProfile("t", profile)).toEqual(profile);
    expect(await client.getMyCard("t")).toEqual(card);
    expect(await client.saveMyCard("t", card)).toEqual(card);
    await client.deleteMyCard("t");
    expect((await client.downgradeSubscription("t", "pro")).nextPlan).toBe("pro");
    expect((await client.cancelSubscription("t")).plan).toBe("team");
    expect((await client.resumeSubscription("t")).plan).toBe("team");
    await client.aiScan("t", "0".repeat(32), { mimeType: "image/jpeg", data: "/9j/abc" });

    expect(fetcher.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      "GET https://api.example.com/company-profile",
      "PUT https://api.example.com/company-profile",
      "GET https://api.example.com/card",
      "PUT https://api.example.com/card",
      "DELETE https://api.example.com/card",
      "POST https://api.example.com/subscription/downgrade",
      "POST https://api.example.com/subscription/cancel",
      "POST https://api.example.com/subscription/resume",
      "POST https://api.example.com/ai/scan",
    ]);
  });

  it("calls POST /ai/score-lead and validates the returned score shape", async () => {
    const score = { rating: "hot" as const, points: 82, why: "Strong fit.", pitch: "Book a demo." };
    const quota = { used: 1, limit: 200, resetsAt: "2027-02-01T00:00:00.000Z" };
    const contact = { name: "Meera", phone: "", email: "m@x.com", company: "Northline", website: "" };
    const id = "0".repeat(32);

    const ok = clientFor(() => answer({ id, score, profileHash: "0123456789abcdef", quota }));
    expect(await ok.client.scoreLead("t", id, contact)).toEqual({
      id,
      score,
      profileHash: "0123456789abcdef",
      quota,
    });
    expect(ok.fetcher.mock.calls[0]?.[0]).toBe("https://api.example.com/ai/score-lead");
    expect(JSON.parse(ok.fetcher.mock.calls[0]?.[1]?.body as string)).toEqual({ id, ...contact });

    const bad = clientFor(() => answer({ id, score: { points: 999 }, profileHash: "abc", quota }));
    await expect(bad.client.scoreLead("t", id, contact)).rejects.toBeInstanceOf(NetworkError);
  });

  it("fetches GET /billing/history and rejects malformed or unauthorized answers", async () => {
    const history = { orders: [] };
    const ok = clientFor(() => answer(history));
    expect(await ok.client.getBillingHistory("secret")).toEqual(history);
    expect(ok.fetcher.mock.calls[0]?.[0]).toBe("https://api.example.com/billing/history");
    expect(ok.fetcher.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      headers: { Authorization: "Bearer secret" },
    });

    const bad = clientFor(() => answer({ hello: "world" }));
    await expect(bad.client.getBillingHistory("secret")).rejects.toBeInstanceOf(NetworkError);

    const unauthorized = clientFor(() => answer({ error: { code: "unauthorized", message: "Sign in." } }, 401));
    await expect(unauthorized.client.getBillingHistory("secret")).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
  });
});
