// Offline support: the app shell and images are cached, so the gym's poor signal never matters.
// Bump VERSION with every release; the old cache is dropped when the new worker takes over.
const VERSION = "gym-1.12.0-202612201518";
const SHELL = [
  "./",
  "index.html",
  "css/gym.css",
  "css/clean.css",
  "css/session.css",
  "css/journey.css",
  "css/celebrations.css",
  "js/app.js",
  "js/journey.js",
  "js/body3d.js",
  "js/model-viewer.js",
  "js/engine.js",
  "js/load.js",
  "js/rewards.js",
  "js/fx.js",
  "js/sound.js",
  "js/coach-voice.js",
  "js/coach-lines.js",
  "audio/coach/manifest.json",
  "js/store.js",
  "js/cloud.js",
  "js/track.js",
  "js/pics.js",
  "js/charts.js",
  "js/merge.js",
  "js/runner.js",
  "js/ui.js",
  "js/exercises.js",
  "js/program.js",
  "js/rules.js",
  "js/facts.js",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/apple-touch-icon.png",
];

// A response that came through a redirect cannot answer a page load: keep a clean copy instead.
function clean(res) {
  if (!res || !res.redirected) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) =>
        Promise.all(
          SHELL.map(async (u) => {
            // Straight from the network, past the browser's own cache, so a release is never mixed with old files.
            const res = await fetch(new Request(u, { cache: "reload" }));
            if (!res.ok) throw new Error(`${u}: ${res.status}`);
            await c.put(u, clean(res));
          }),
        ),
      )
      .then(async () => {
        const cache = await caches.open(VERSION);
        const manifest = await (await cache.match("audio/coach/manifest.json")).json();
        const files = [...new Set(Object.values(manifest.clips || {}).map(clip => clip.file).filter(file => /^audio\/coach\/[a-z0-9_-]+\.wav$/.test(file)))];
        // Prepare the whole small voice pack for the next offline gym session.
        await Promise.all(files.map(async file => {
          const response = await fetch(new Request(file, { cache: "reload" }));
          if (!response.ok) throw new Error(`${file}: ${response.status}`);
          await cache.put(file, response);
        }));
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("gym-") && k !== VERSION && k !== "gym-img" && k !== "gym-fonts").map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// The cached copy at once, refreshed in the background. With nothing cached, wait for the network,
// at most `ms` when given (fonts: a slow font must not hold up the screen).
async function staleWhileRevalidate(cacheName, req, ms) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req)
    .then((res) => {
      if (res && (res.ok || res.type === "opaque")) cache.put(req, clean(res).clone());
      return clean(res);
    })
    .catch(() => null);
  if (hit) return hit;
  const wait = ms ? Promise.race([net, new Promise((r) => setTimeout(() => r(null), ms))]) : net;
  return (await wait) || new Response("Offline", { status: 503 });
}

async function cacheFirst(cacheName, req) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return new Response("", { status: 504 });
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.includes("/api/")) return; // the log sync always goes to the network
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") return e.respondWith(staleWhileRevalidate("gym-fonts", req, 2500));
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/img/")) return e.respondWith(cacheFirst("gym-img", req));
  if (url.pathname.includes("/audio/coach/") && url.pathname.endsWith(".wav")) return e.respondWith(cacheFirst(VERSION, req));
  if (req.mode === "navigate") return e.respondWith(staleWhileRevalidate(VERSION, new Request(new URL("index.html", self.registration.scope))));
  e.respondWith(staleWhileRevalidate(VERSION, req));
});
