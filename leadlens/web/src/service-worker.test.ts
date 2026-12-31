import { beforeEach, describe, expect, it, vi } from "vitest";
import source from "../public/sw.js?raw";

const ORIGIN = "https://app.example.com";
const PAGE = `<script src="/assets/app-1.js"></script><link href="/assets/app-1.css"><link href="/assets/a-1.woff2">`;
const CSS = `@font-face{src:url(/assets/a-1.woff2)}@font-face{src:url("/assets/b-1.woff2")}`;

const pathOf = (request: Request | string) =>
  new URL(typeof request === "string" ? request : request.url, ORIGIN).pathname;

/** Runs the real service worker file with a cache and network made for the test. */
function startWorker() {
  const stored = new Map<string, Response>();
  const network = vi.fn(async (request: Request | string): Promise<Response> => {
    const path = pathOf(request);
    return new Response(path === "/" ? PAGE : path.endsWith(".css") ? CSS : `file ${path}`);
  });
  const cache = {
    match: async (request: Request | string) => stored.get(pathOf(request))?.clone(),
    put: async (request: Request | string, response: Response) => void stored.set(pathOf(request), response),
    addAll: async (paths: string[]) => {
      for (const path of paths) stored.set(path, await network(path));
    },
  };
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    location: { origin: ORIGIN },
  };
  new Function("self", "caches", "fetch", source)(self, { open: async () => cache, keys: async () => [] }, network);

  async function install() {
    let done: Promise<unknown> = Promise.resolve();
    handlers.install!({ waitUntil: (work: Promise<unknown>) => (done = work) });
    await done;
  }
  async function open(path: string, mode = "navigate"): Promise<string> {
    let answer: Promise<Response> | undefined;
    const request = { url: `${ORIGIN}${path}`, method: "GET", mode };
    handlers.fetch!({ request, respondWith: (response: Promise<Response>) => (answer = response) });
    return (await answer!).text();
  }
  return { stored, network, install, open };
}

describe("service worker", () => {
  let worker: ReturnType<typeof startWorker>;
  beforeEach(async () => {
    worker = startWorker();
    await worker.install();
  });

  it("keeps the page, its files and the fonts of its stylesheets, each once", () => {
    expect([...worker.stored.keys()].sort()).toEqual([
      "/",
      "/assets/a-1.woff2",
      "/assets/app-1.css",
      "/assets/app-1.js",
      "/assets/b-1.woff2",
    ]);
    expect(worker.network).toHaveBeenCalledTimes(5);
  });

  it("still opens the app offline after an icon was opened in a tab", async () => {
    expect(await worker.open("/icon-512.png")).toBe("file /icon-512.png");
    worker.network.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await worker.open("/")).toBe(PAGE);
    expect(await worker.open("/assets/b-1.woff2", "cors")).toBe("file /assets/b-1.woff2");
  });

  it("keeps the newest page", async () => {
    worker.network.mockResolvedValueOnce(new Response("newer page"));
    await worker.open("/");
    worker.network.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await worker.open("/")).toBe("newer page");
  });
});
