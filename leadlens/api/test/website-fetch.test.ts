import { afterEach, describe, expect, it, vi } from "vitest";
import { WEBSITE_CACHE_TTL_SECONDS, websiteCacheKey } from "../src/ai/cache";
import {
  DOH_ENDPOINT,
  fetchCompanyWebsite,
  isPublicIpv4,
  isPublicIpv6,
  MAX_WEBSITE_BYTES,
  MAX_WEBSITE_TEXT_CHARS,
  parseAndCheckWebsiteUrl,
  parseIpv4,
  parseIpv6,
  stripHtmlToText,
} from "../src/ai/website-fetch";
import { FakeKV } from "./fake-kv";

function dohJson(answers: Array<{ type: number; data: string }>, status = 0): Response {
  return Response.json({ Status: status, Answer: answers });
}

function htmlResponse(html: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(html, { ...init, headers });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("IP classification", () => {
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.254",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "169.254.170.2",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.0.1",
    "192.168.255.255",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
  ])("blocks non-public IPv4 %s", (ip) => {
    const parsed = parseIpv4(ip);
    expect(parsed).not.toBeNull();
    expect(isPublicIpv4(parsed!)).toBe(false);
  });

  it.each(["1.1.1.1", "8.8.8.8", "93.184.216.34", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1"])(
    "allows public IPv4 %s",
    (ip) => {
      const parsed = parseIpv4(ip);
      expect(parsed).not.toBeNull();
      expect(isPublicIpv4(parsed!)).toBe(true);
    },
  );

  it.each([
    "::",
    "::1",
    "::127.0.0.1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "::ffff:93.184.216.34",
    "64:ff9b::1",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fec0::1",
    "ff02::1",
  ])("blocks non-public IPv6 %s", (ip) => {
    const parsed = parseIpv6(ip);
    expect(parsed).not.toBeNull();
    expect(isPublicIpv6(parsed!)).toBe(false);
  });

  it.each(["2606:2800:220:1:248:1893:25c8:1946", "2001:4860:4860::8888", "2400:cb00:2048:1::c629:d7a2"])(
    "allows public IPv6 %s",
    (ip) => {
      const parsed = parseIpv6(ip);
      expect(parsed).not.toBeNull();
      expect(isPublicIpv6(parsed!)).toBe(true);
    },
  );

  it("rejects malformed IPs and zone IDs", () => {
    expect(parseIpv4("0177.0.0.1")).toBeNull();
    expect(parseIpv4("256.0.0.1")).toBeNull();
    expect(parseIpv6("fe80::1%eth0")).toBeNull();
    expect(parseIpv6("1::2::3")).toBeNull();
  });
});

describe("parseAndCheckWebsiteUrl", () => {
  it.each([
    "http://www.gpu.net/",
    "ftp://www.gpu.net/",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:pass@www.gpu.net/",
    "https://www.gpu.net:8443/",
    "https://localhost/",
    "https://localhost./",
    "https://sub.localhost/",
    "https://printer.local/",
    "https://metadata.google.internal/",
    "https://api.internal/",
    "https://router.home.arpa/",
    "https://metadata/",
    "https://127.0.0.1/",
    "https://127.0.0.1./",
    "https://127.1/",
    "https://2130706433/",
    "https://0x7f.0.0.1/",
    "https://0177.0.0.1/",
    "https://10.0.0.1/",
    "https://172.16.5.4/",
    "https://192.168.1.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://[fe80::1]/",
    "https://[fc00::1]/",
  ])("blocks disallowed URL %s with 400 blocked_website", (url) => {
    expect(() => parseAndCheckWebsiteUrl(url)).toThrowError(
      expect.objectContaining({ status: 400, code: "blocked_website" }),
    );
  });

  it("allows public https URLs and strips fragments", () => {
    expect(parseAndCheckWebsiteUrl("https://www.gpu.net/").toString()).toBe("https://www.gpu.net/");
    expect(parseAndCheckWebsiteUrl("https://www.gpu.net:443/about#team").toString()).toBe(
      "https://www.gpu.net/about",
    );
  });
});

describe("stripHtmlToText", () => {
  it("keeps title, meta description, and visible body while stripping scripts, styles, svg, and comments", () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>GPU.net - Decentralized GPU Cloud</title>
          <meta content="Rent and deploy GPU clusters &amp; AI compute." name="description" />
          <style>.hero { color: red; }</style>
          <script type="application/ld+json">{"@type":"Organization"}</script>
        </head>
        <body>
          <!-- internal comment -->
          <svg><path d="M0 0h10v10z" /><text>ICON_NOISE</text></svg>
          <noscript>Enable JavaScript</noscript>
          <iframe src="https://ads.example/">IFRAME_NOISE</iframe>
          <main>
            <h1>GPU.net</h1>
            <p>On-demand GPU cloud for AI teams &amp; researchers.</p>
            <p>Entities: &amp;lt;tag&amp;gt; &#39;quoted&#39; &#x26; done.&nbsp;</p>
          </main>
          <script>window.__SECRET__ = "ignore";
    `;
    const text = stripHtmlToText(html);
    expect(text).toContain("GPU.net - Decentralized GPU Cloud");
    expect(text).toContain("Rent and deploy GPU clusters & AI compute.");
    expect(text).toContain("GPU.net\nOn-demand GPU cloud for AI teams & researchers.");
    expect(text).toContain("&lt;tag&gt; 'quoted' & done.");
    expect(text).not.toContain("color: red");
    expect(text).not.toContain("ICON_NOISE");
    expect(text).not.toContain("IFRAME_NOISE");
    expect(text).not.toContain("Enable JavaScript");
    expect(text).not.toContain("internal comment");
    expect(text).not.toContain("__SECRET__");
    expect(text).not.toContain("application/ld+json");
  });

  it("caps extracted text at 6000 characters", () => {
    const html = `<html><body><p>${"Compute".repeat(1500)}</p></body></html>`;
    const text = stripHtmlToText(html);
    expect(text.length).toBe(MAX_WEBSITE_TEXT_CHARS);
  });

  it.each(["<", "<!--", "<meta ", "<title ", "<title>", "<head>", "<br ", "</p ", "<script>", "<meta name="])(
    "takes a hostile page of 500KB that repeats %j in its stride",
    (piece) => {
      const started = performance.now();
      stripHtmlToText(piece.repeat(MAX_WEBSITE_BYTES / piece.length));
      expect(performance.now() - started).toBeLessThan(1500);
    },
    400_000,
  );

  it("searches only once for an end that is far away", () => {
    const started = performance.now();
    expect(stripHtmlToText(`${"<head>".repeat(80_000)}</head>text`)).toBe("text");
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("copes with broken and unusual markup", () => {
    expect(stripHtmlToText("<HEAD><TITLE>Rao &amp; Co</TITLE></HEAD><header>Top</header><P>One<BR/>Two</P>")).toBe(
      "Rao & Co\nTop\nOne\nTwo",
    );
    expect(stripHtmlToText("<head><p>No end of head</p>text")).toBe("No end of head\ntext");
    expect(stripHtmlToText("<title>No end <p>text</p>")).toBe("No end text");
    expect(stripHtmlToText("seen <!-- <p>never")).toBe("seen");
    expect(stripHtmlToText("seen <p class=")).toBe("seen");
    expect(stripHtmlToText("a<script>if (a < b) x()</script >b")).toBe("a b");
    expect(stripHtmlToText("İİİİ<script>no</script>yes")).toBe("İİİİ yes");
  });

  it("returns empty string for a JS-only shell", () => {
    expect(stripHtmlToText('<html><head></head><body><div id="root"></div><script src="/app.js"></script></body></html>')).toBe("");
  });
});

describe("fetchCompanyWebsite with mocked fetch", () => {
  function mockFetch(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
    const spy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      return handler(url, init);
    });
    vi.stubGlobal("fetch", spy);
    return spy;
  }

  function handlePublicDoh(url: URL, ipv4 = "93.184.216.34", ipv6?: string): Response | null {
    if (`${url.origin}${url.pathname}` !== DOH_ENDPOINT) return null;
    const type = url.searchParams.get("type");
    if (type === "A") return dohJson(ipv4 ? [{ type: 1, data: ipv4 }] : []);
    if (type === "AAAA") return dohJson(ipv6 ? [{ type: 28, data: ipv6 }] : []);
    return dohJson([]);
  }

  it("fetches a public HTML page with manual redirects and strips scripts/styles/tags", async () => {
    const spy = mockFetch((url, init) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      expect(init?.redirect).toBe("manual");
      return htmlResponse(
        `<html><head><title>GPU.net</title><script>bad()</script></head><body><p>Decentralized GPUs for AI.</p></body></html>`,
      );
    });

    const result = await fetchCompanyWebsite("https://www.gpu.net/");
    expect(result).toEqual({
      ok: true,
      url: "https://www.gpu.net/",
      text: "GPU.net\nDecentralized GPUs for AI.",
    });
    expect(spy).toHaveBeenCalledTimes(3); // A, AAAA, GET
  });

  it("follows up to 3 valid https redirects including relative locations", async () => {
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      if (url.pathname === "/") return new Response(null, { status: 301, headers: { Location: "/step-1" } });
      if (url.pathname === "/step-1") return new Response(null, { status: 302, headers: { Location: "https://www.gpu.net/step-2" } });
      if (url.pathname === "/step-2") return new Response(null, { status: 308, headers: { Location: "/final" } });
      return htmlResponse("<html><body><h1>GPU.net</h1><p>Final destination.</p></body></html>");
    });

    const result = await fetchCompanyWebsite("https://gpu.net/");
    expect(result).toEqual({
      ok: true,
      url: "https://www.gpu.net/final",
      text: "GPU.net\nFinal destination.",
    });
  });

  it("stops after 3 redirects and returns unreachable fallback", async () => {
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      const step = Number(url.pathname.slice(1) || 0);
      return new Response(null, { status: 302, headers: { Location: `/${step + 1}` } });
    });

    const result = await fetchCompanyWebsite("https://loop.example/");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("too many redirects");
  });

  it.each([
    ["private IPv4 10.x", [{ type: 1, data: "10.0.0.5" }], []],
    ["loopback IPv4", [{ type: 1, data: "127.0.0.1" }], []],
    ["metadata IPv4", [{ type: 1, data: "169.254.169.254" }], []],
    ["mixed public + private A records", [{ type: 1, data: "93.184.216.34" }, { type: 1, data: "192.168.1.10" }], []],
    ["CNAME ending in private IP", [{ type: 5, data: "internal.corp." }, { type: 1, data: "172.16.0.9" }], []],
    ["public A with loopback AAAA", [{ type: 1, data: "93.184.216.34" }], [{ type: 28, data: "::1" }]],
    ["link-local AAAA", [], [{ type: 28, data: "fe80::1" }]],
    ["unique-local AAAA", [], [{ type: 28, data: "fd00::1234" }]],
    ["IPv4-mapped loopback AAAA", [], [{ type: 28, data: "::ffff:127.0.0.1" }]],
  ])("blocks domain when DNS returns %s without fetching target", async (_label, aRecords, aaaaRecords) => {
    const seenTargets: string[] = [];
    mockFetch((url) => {
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return dohJson(url.searchParams.get("type") === "A" ? aRecords : aaaaRecords);
      }
      seenTargets.push(url.toString());
      return htmlResponse("<html><body>secret</body></html>");
    });

    await expect(fetchCompanyWebsite("https://evil.example/")).rejects.toMatchObject({
      status: 400,
      code: "blocked_website",
    });
    expect(seenTargets).toEqual([]);
  });

  it.each([
    ["http downgrade", "http://www.gpu.net/"],
    ["metadata IPv4", "https://169.254.169.254/latest/meta-data/"],
    ["loopback IPv4", "https://127.0.0.1/admin"],
    ["loopback IPv6", "https://[::1]/"],
    ["localhost", "https://localhost/secret"],
    ["private hostname via DNS", "https://internal-rebind.example/"],
    ["credentials in redirect", "https://user:pass@www.gpu.net/"],
    ["non-443 port", "https://www.gpu.net:8443/"],
  ])("blocks redirect to %s without fetching redirect target", async (_label, location) => {
    const seenTargets: string[] = [];
    mockFetch((url) => {
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        const name = url.searchParams.get("name");
        const type = url.searchParams.get("type");
        if (name === "internal-rebind.example") {
          return dohJson(type === "A" ? [{ type: 1, data: "192.168.0.10" }] : []);
        }
        return dohJson(type === "A" ? [{ type: 1, data: "93.184.216.34" }] : []);
      }
      seenTargets.push(url.toString());
      if (url.hostname === "public.example") {
        return new Response(null, { status: 302, headers: { Location: location } });
      }
      return htmlResponse("<html><body>SHOULD NOT FETCH</body></html>");
    });

    await expect(fetchCompanyWebsite("https://public.example/")).rejects.toMatchObject({
      status: 400,
      code: "blocked_website",
    });
    expect(seenTargets).toEqual(["https://public.example/"]);
  });

  it("fails closed when DoH lookup errors or returns NXDOMAIN", async () => {
    const seenTargets: string[] = [];
    mockFetch((url) => {
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return new Response("boom", { status: 503 });
      }
      seenTargets.push(url.toString());
      return htmlResponse("<html><body>secret</body></html>");
    });

    const failed = await fetchCompanyWebsite("https://unknown.example/");
    expect(failed.ok).toBe(false);
    expect(seenTargets).toEqual([]);

    mockFetch((url) => {
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return dohJson([], 3);
      }
      seenTargets.push(url.toString());
      return htmlResponse("<html><body>secret</body></html>");
    });

    const nx = await fetchCompanyWebsite("https://missing.example/");
    expect(nx.ok).toBe(false);
    expect(seenTargets).toEqual([]);
  });

  it.each([
    ["application/json", '{"ok":true}'],
    ["application/pdf", "%PDF-1.7"],
    ["text/plain", "hello"],
    ["", "<html><body>no content type</body></html>"],
  ])("rejects non-HTML Content-Type (%s)", async (contentType, body) => {
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      return new Response(body, { headers: contentType ? { "Content-Type": contentType } : {} });
    });

    const result = await fetchCompanyWebsite("https://assets.example/file");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("not HTML");
  });

  it("rejects responses declaring Content-Length above 500KB", async () => {
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      return htmlResponse("<html><body>ok</body></html>", {
        headers: { "Content-Length": String(MAX_WEBSITE_BYTES + 1) },
      });
    });

    const result = await fetchCompanyWebsite("https://huge.example/");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("500KB");
  });

  it("cancels and rejects streaming bodies that exceed 500KB without Content-Length", async () => {
    let cancelled = false;
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      let sent = 0;
      const chunk = new Uint8Array(150_000).fill(65); // 'A'
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 6) {
            controller.close();
            return;
          }
          sent++;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { headers: { "Content-Type": "text/html" } });
    });

    const result = await fetchCompanyWebsite("https://stream.example/");
    expect(result.ok).toBe(false);
    expect(cancelled).toBe(true);
    if (!result.ok) expect(result.reason).toContain("500KB");
  });

  it("handles HTTP errors, timeouts, and network failures gracefully", async () => {
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      return new Response("Not Found", { status: 404 });
    });
    expect(await fetchCompanyWebsite("https://missing-page.example/")).toMatchObject({
      ok: false,
      reason: "HTTP 404",
    });

    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      throw new DOMException("Timed out", "TimeoutError");
    });
    expect(await fetchCompanyWebsite("https://slow.example/")).toMatchObject({
      ok: false,
      reason: "request timed out",
    });

    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      throw new TypeError("fetch failed");
    });
    expect(await fetchCompanyWebsite("https://down.example/")).toMatchObject({
      ok: false,
      reason: "site could not be reached",
    });
  });

  it("enforces the 10s deadline across redirect hops", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-01T00:00:00.000Z"), toFake: ["Date"] });
    mockFetch((url) => {
      const doh = handlePublicDoh(url);
      if (doh) return doh;
      vi.advanceTimersByTime(11_000);
      return new Response(null, { status: 302, headers: { Location: "/next" } });
    });

    const result = await fetchCompanyWebsite("https://slow-redirect.example/");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("timed out");
    vi.useRealTimers();
  });
});

describe("fetchCompanyWebsite KV caching", () => {
  function stubSite() {
    const spy = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
        return dohJson(url.searchParams.get("type") === "A" ? [{ type: 1, data: "93.184.216.34" }] : []);
      }
      if (url.hostname === "gpu.net") {
        return new Response(null, { status: 301, headers: { Location: "https://www.gpu.net/" } });
      }
      return htmlResponse("<html><head><title>GPU.net</title></head><body><p>GPU cloud.</p></body></html>");
    });
    vi.stubGlobal("fetch", spy);
    return spy;
  }

  it("caches fetched website text for 7 days, normalizes URL keys, and serves redirect final URL on hit", async () => {
    const spy = stubSite();
    const kv = new FakeKV();

    const first = await fetchCompanyWebsite("https://gpu.net/", kv.binding);
    expect(first).toEqual({
      ok: true,
      url: "https://www.gpu.net/",
      text: "GPU.net\nGPU cloud.",
    });
    const key = await websiteCacheKey("https://gpu.net/");
    expect(kv.entries.get(key)?.expirationTtl).toBe(WEBSITE_CACHE_TTL_SECONDS);
    expect(WEBSITE_CACHE_TTL_SECONDS).toBe(7 * 24 * 60 * 60);

    const callsAfterMiss = spy.mock.calls.length;
    const second = await fetchCompanyWebsite("https://GPU.NET/#hero", kv.binding);
    expect(second).toEqual(first);
    expect(spy.mock.calls.length).toBe(callsAfterMiss);
  });

  it("never caches failed fetches or SSRF-blocked URLs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
        if (`${url.origin}${url.pathname}` === DOH_ENDPOINT) {
          return dohJson(url.searchParams.get("type") === "A" ? [{ type: 1, data: "93.184.216.34" }] : []);
        }
        return new Response("down", { status: 503 });
      }),
    );
    const kv = new FakeKV();

    expect((await fetchCompanyWebsite("https://down.example/", kv.binding)).ok).toBe(false);
    await expect(fetchCompanyWebsite("https://169.254.169.254/", kv.binding)).rejects.toMatchObject({
      status: 400,
      code: "blocked_website",
    });
    expect(kv.entries.size).toBe(0);
    expect(kv.putCount).toBe(0);
  });

  it("works gracefully when CACHE binding is absent", async () => {
    stubSite();
    const result = await fetchCompanyWebsite("https://www.gpu.net/", undefined);
    expect(result).toEqual({
      ok: true,
      url: "https://www.gpu.net/",
      text: "GPU.net\nGPU cloud.",
    });
  });

  it("degrades gracefully on KV read/write outages and ignores malformed cache entries", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const spy = stubSite();
    const kv = new FakeKV();

    kv.getOutage = new Error("KV read down");
    kv.putOutage = new Error("KV write down");
    const duringOutage = await fetchCompanyWebsite("https://www.gpu.net/", kv.binding);
    expect(duringOutage).toEqual({ ok: true, url: "https://www.gpu.net/", text: "GPU.net\nGPU cloud." });

    kv.getOutage = null;
    kv.putOutage = null;
    const key = await websiteCacheKey("https://www.gpu.net/");
    for (const bad of [
      "{not-json",
      JSON.stringify({ url: "http://insecure.example/", text: "hi" }),
      JSON.stringify({ url: "https://www.gpu.net/", text: "" }),
      JSON.stringify({ url: "https://www.gpu.net/", text: "x".repeat(MAX_WEBSITE_TEXT_CHARS + 1) }),
    ]) {
      kv.entries.set(key, { value: bad });
      const callsBefore = spy.mock.calls.length;
      const recovered = await fetchCompanyWebsite("https://www.gpu.net/", kv.binding);
      expect(recovered).toEqual({ ok: true, url: "https://www.gpu.net/", text: "GPU.net\nGPU cloud." });
      expect(spy.mock.calls.length).toBeGreaterThan(callsBefore);
    }
  });
});
