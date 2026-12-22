// StudyNoise service worker — keeps a copy of the app's few files so it opens
// without a connection (and can be installed to the home screen).
//
// Network first: while online every request goes to the network and refreshes
// the stored copy, so a newly published version shows up on the next load just
// as it would without a service worker. The stored copy is only served when the
// network fails, answers with an error, or takes too long.

// Cache storage is shared by everything on the same origin — on GitHub Pages
// that is ALL of an account's project sites — so caches are recognised as ours
// by this prefix, and no others are ever touched.
const CACHE_PREFIX = "studynoise-";
const CACHE = CACHE_PREFIX + "v3";
const NETWORK_TIMEOUT_MS = 1500;
// Once a file has taken too long, the others are served from the stored copy
// straight away for a while. Otherwise a page would wait out the timeout again
// at every step (the page, then its scripts), and could end up with a mixture
// of old and new files.
const SLOW_FOR_MS = 10000;
let slowUntil = 0;
const FILES = [
  "./",
  "index.html",
  "style.css",
  "noise-dsp.js",
  "noise-worklet.js",
  "noise.js",
  "stars.js",
  "manifest.webmanifest",
  "icons/icon-v2.svg",
  "icons/icon-v2-192.png",
  "icons/icon-v2-512.png",
  "icons/icon-v2-maskable-512.png",
  "icons/apple-touch-icon-v2.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(answer(event));
});

async function answer(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const stored = await cache.match(request, { ignoreSearch: true });

  const network = fetch(request);
  const refreshed = network.then((response) => {
    if (response.ok) return cache.put(request, response.clone());
  });
  // See the refresh through, even if the stored copy has been served by then.
  event.waitUntil(refreshed.catch(() => {}));
  if (!stored) return network;
  if (Date.now() < slowUntil) return stored;

  const timeout = new Promise((resolve) =>
    setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS)
  );
  const response = await Promise.race([network.catch(() => stored), timeout]);
  if (!response) {
    slowUntil = Date.now() + SLOW_FOR_MS;
    return stored;
  }
  // An error page from the server is no better than no network at all.
  return response.status >= 400 ? stored : response;
}
