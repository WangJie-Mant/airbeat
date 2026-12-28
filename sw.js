const CACHE = "airbeat-v1.1.2";
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./src/styles.css",
  "./src/app.js",
  "./src/core/acceptance-metrics.js",
  "./src/core/audio-engine.js",
  "./src/core/ble-midi.js",
  "./src/core/config.js",
  "./src/core/device-prefs.js",
  "./src/core/drums.js",
  "./src/core/drum-synthesis.js",
  "./src/core/hit-gate.js",
  "./src/core/hit-log.js",
  "./src/core/hit-pipeline.js",
  "./src/core/stick-colors.js",
  "./src/core/voice-allocator.js",
  "./assets/favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-512-maskable.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// 网络优先，离线回落缓存：新版本在同源请求下即时生效，同时保留无网可打开的能力。
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          const shell = await caches.match("./index.html");
          if (shell) return shell;
        }
        throw new Error("offline and not cached");
      }),
  );
});
