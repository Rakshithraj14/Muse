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
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
  });
});
