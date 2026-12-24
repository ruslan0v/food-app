const CACHE_NAME = "food-pwa-shell-v4";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./model.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./assets/hero_cover.webp",
  "./assets/breakfast.webp",
  "./assets/lunch.webp",
  "./assets/dinner.webp",
  "./assets/shake.webp",
  "./assets/snack.webp"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.hostname === "api.github.com" || url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
