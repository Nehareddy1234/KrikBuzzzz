// Krikbuzz service worker: makes the app shell and the last scorecard available offline.
// Live data comes over the WebSocket; match state itself is persisted by the app in localStorage.
const VERSION = 'kb-v2';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    // The page's own script and styles, so it opens offline even after a single visit.
    const html = await (await cache.match('/')).text();
    await cache.addAll(html.match(/\/assets\/[^"]+\.(?:js|css)/g) ?? []);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/ws')) return;

  // Hashed build assets never change: cache-first.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      // Never keep an error reply: cache-first would serve it forever.
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  // Pages and read-only API calls: network-first, fall back to the last good copy when offline.
  if (req.mode === 'navigate' || url.pathname.startsWith('/api/matches')) {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/index.html') : Response.error()))));
  }
});
