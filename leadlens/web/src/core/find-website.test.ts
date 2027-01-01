import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findWebsite, PROBE_MS, websiteCandidates, websiteSearchUrl } from "./find-website";

/** Hosts that answer after so many milliseconds. Hosts not listed fail at once, "never" ones hang. */
function mockHosts(hosts: Record<string, number | "never">) {
  const fetchMock = vi.fn((url: string, { signal }: RequestInit) => {
    const delay = hosts[new URL(url).host];
    return new Promise<Response>((resolve, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason));
      if (delay === undefined) reject(new TypeError("Failed to fetch"));
      else if (delay !== "never") setTimeout(() => resolve(new Response()), delay);
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("websiteCandidates", () => {
  it.each([
    ["www.zenith.in", ["https://www.zenith.in/", "https://zenith.in/"]],
    ["zenith.in/team?a=1", ["https://zenith.in/team?a=1", "https://www.zenith.in/team?a=1"]],
    ["www.services.global.ntt", ["https://www.services.global.ntt/", "https://services.global.ntt/"]],
    ["zenith.in:8443", ["https://zenith.in:8443/", "https://www.zenith.in:8443/"]],
    ["http://zenith.in", ["https://zenith.in/", "https://www.zenith.in/"]],
    ["http://zenith.in:8080", []],
    ["www.in", ["https://www.in/"]],
    ["203.0.113.7", ["https://203.0.113.7/"]],
    ["meera@zenith.in", []],
    ["javascript:alert(1)", []],
    ["", []],
  ])("for %j", (website, urls) => {
    expect(websiteCandidates(website)).toEqual(urls);
  });
});

describe("findWebsite", () => {
  it("asks both hosts at once, without cookies or a referrer", async () => {
    const fetchMock = mockHosts({ "www.zenith.in": "never", "zenith.in": "never" });
    const found = findWebsite("www.zenith.in");
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["https://www.zenith.in/", "https://zenith.in/"]);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({
      mode: "no-cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    await vi.advanceTimersByTimeAsync(PROBE_MS);
    await found;
  });

  it("prefers the printed host even when the other is faster", async () => {
    mockHosts({ "www.zenith.in": 900, "zenith.in": 10 });
    const found = findWebsite("www.zenith.in");
    await vi.advanceTimersByTimeAsync(900);
    expect(await found).toBe("https://www.zenith.in/");
  });

  it("does not wait for the other host, and cancels it", async () => {
    const fetchMock = mockHosts({ "zenith.in": 10, "www.zenith.in": "never" });
    const found = findWebsite("zenith.in");
    await vi.advanceTimersByTimeAsync(10);
    expect(await found).toBe("https://zenith.in/");
    expect(fetchMock.mock.calls[1]![1].signal!.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["www.services.global.ntt", "services.global.ntt"],
    ["zenith.in", "www.zenith.in"],
  ])("takes the other host when %s does not exist", async (website, host) => {
    mockHosts({ [host]: 50 });
    const found = findWebsite(website);
    await vi.advanceTimersByTimeAsync(50);
    expect(await found).toBe(`https://${host}/`);
  });

  it("takes the other host when the printed one hangs", async () => {
    mockHosts({ "www.zenith.in": "never", "zenith.in": 50 });
    const found = findWebsite("www.zenith.in");
    await vi.advanceTimersByTimeAsync(PROBE_MS);
    expect(await found).toBe("https://zenith.in/");
  });

  it("gives up in under 4 seconds when both hang", async () => {
    expect(PROBE_MS).toBeLessThan(4000);
    mockHosts({ "www.zenith.in": "never", "zenith.in": "never" });
    const found = findWebsite("www.zenith.in");
    await vi.advanceTimersByTimeAsync(PROBE_MS);
    expect(await found).toBeNull();
  });

  it("is null when neither exists", async () => {
    mockHosts({});
    expect(await findWebsite("www.zenith.in")).toBeNull();
  });

  it("keeps an http link that it cannot check", async () => {
    const fetchMock = mockHosts({});
    expect(await findWebsite("http://zenith.in/a")).toBe("http://zenith.in/a");
    fetchMock.mockClear();
    expect(await findWebsite("http://zenith.in:8080")).toBe("http://zenith.in:8080/");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("websiteSearchUrl", () => {
  it("searches for the company, or else the printed host", () => {
    const query = (...args: [string, string]) => new URL(websiteSearchUrl(...args)).searchParams.get("q");
    expect(query("R&D #1 Looms", "looms.in")).toBe("R&D #1 Looms official website");
    expect(query(" ", " looms.in ")).toBe("looms.in");
  });
});
