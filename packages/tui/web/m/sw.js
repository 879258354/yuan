/* 元 · 手机端 Service Worker：只缓存外壳，接口一律走网络 */
const CACHE = "yuan-m-v2";
const SHELL = [
  "/m",
  "/m/app.css",
  "/m/app.js",
  "/m/manifest.webmanifest",
  "/m/icons/icon-192.png",
  "/m/icons/icon-512.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname !== "/m" && !url.pathname.startsWith("/m/")) return;
  // 页面走网络优先，断网时回落到缓存的外壳
  if (url.pathname === "/m" || url.pathname === "/m/") {
    e.respondWith(
      fetch(req)
        .then((r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put("/m", copy)).catch(() => {});
          return r;
        })
        .catch(() => caches.match("/m"))
    );
    return;
  }
  // 脚本/样式走网络优先，改完刷新即生效；断网回落缓存
  if (url.pathname.endsWith(".js") || url.pathname.endsWith(".css")) {
    e.respondWith(
      fetch(req)
        .then((r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return r;
        })
        .catch(() => caches.match(req))
    );
    return;
  }
  // 静态资源：缓存优先
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((r) => {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return r;
        })
    )
  );
});
