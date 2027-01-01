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

// Web Push groundwork: displays incoming notifications safely once server VAPID sending is enabled.
self.addEventListener("push", (event) => {
  let payload = { title: "LeadLens reminder", body: "You have a follow-up due.", url: "/#/reminders" };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : payload.title,
          body: typeof parsed.body === "string" ? parsed.body : payload.body,
          url: safeNotificationUrl(parsed.url),
        };
      }
    } catch {
      const text = event.data.text?.();
      if (typeof text === "string" && text.trim()) {
        payload.body = text.trim();
      }
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeNotificationUrl(event.notification?.data?.url);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          client.navigate?.(target);
          return client.focus();
        }
      }
      return self.clients.openWindow?.(target);
    }),
  );
});

function safeNotificationUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "/#/reminders";
  try {
    const resolved = new URL(raw, self.location.origin);
    if (resolved.origin !== self.location.origin) return "/#/reminders";
    return resolved.pathname + resolved.search + resolved.hash;
  } catch {
    return "/#/reminders";
  }
}
