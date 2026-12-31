// Keeps the app shell available offline. Lead data lives in localStorage, not here.
const CACHE = "leadlens-shell-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
  } else if (url.pathname.startsWith("/assets/")) {
    // Vite puts a content hash in these names, so a cached copy is never stale.
    event.respondWith(cacheFirst(request));
  }
});

/** Caches the page and the built files it references, whose names change per build. */
async function precache() {
  const cache = await caches.open(CACHE);
  const response = await fetch("/", { cache: "no-cache" });
  if (!response.ok) throw new Error(`App shell request failed: ${response.status}`);
  const html = await response.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await cache.addAll(assets);
  await cache.addAll(await fontsOf(cache, assets.filter((path) => path.endsWith(".css")), assets));
  await cache.put("/", response);
}

/** The fonts that only the stylesheets mention. */
async function fontsOf(cache, stylesheets, known) {
  const texts = await Promise.all(stylesheets.map(async (path) => (await cache.match(path)).text()));
  const urls = texts.flatMap((css) => [...css.matchAll(/url\(["']?(\/assets\/[^"')]+)/g)]);
  return [...new Set(urls.map((match) => match[1]))].filter((path) => !known.includes(path));
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    // Any other address, such as an icon opened in a tab, must not replace the app.
    const isApp = new URL(request.url).pathname === "/";
    if (isApp && response.ok) await cache.put("/", response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match("/");
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
