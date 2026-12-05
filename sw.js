// GroupKaki service worker: app shell cached as a network-first fallback
// so updates still arrive immediately, and offline falls back to the last good copy.
// /api calls and Firebase (gstatic / googleapis / firebaseio) are never intercepted.

const SHELL = [
  "index.html",
  "style.css",
  "app.js",
  "config.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
];

const NEVER = [
  "/api/",
  "gstatic.com",
  "googleapis.com",
  "firebaseio.com",
  "firebaseinstallations",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open("gk-shell-v1")
      .then((c) => Promise.allSettled(SHELL.map((f) => c.add(f)))) // one 404 must not fail the whole install
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== "gk-shell-v1").map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // never touch Firebase / CDNs
  if (NEVER.some((n) => url.href.includes(n))) return;                       // never touch /api
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open("gk-shell-v1").then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html"))
      )
  );
});
