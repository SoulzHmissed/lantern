/* Lantern PWA service worker: caches only the app shell. Chat data is never cached. */
const CACHE = 'lantern-shell-v5';
// No '' entry: some static hosts (e.g. object storage) don't serve index.html
// for the bare folder URL. Every start path points at index.html explicitly.
const SHELL = [
  'index.html',
  'styles.css',
  'app.js',
  'core.js',
  'chat.js',
  'sheets.js',
  'auth.js',
  'updates.js',
  'config.js',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((path) => new URL(path, scope).href));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  const inScope = url.origin === scope.origin && url.pathname.startsWith(scope.pathname);

  // Supabase API, Realtime and anything outside the app scope goes straight to the network.
  if (!inScope) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put(new URL('index.html', scope).href, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (err) {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(new URL('index.html', scope).href);
        return cached || new Response(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Lantern</title>' +
          '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#081310;color:#e1ece7;font:16px -apple-system,sans-serif">' +
          '<div style="text-align:center;padding:24px"><h1>Lantern is offline</h1><p>Reconnect to the internet to open your chats.</p></div></body>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8' }, status: 503 }
        );
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh && fresh.ok) cache.put(request, fresh.clone()).catch(() => {});
      return fresh;
    } catch (err) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
