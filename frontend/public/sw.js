// Service worker do CafeGest: deixa a aplicação abrir sem ligação.
//  - /api nunca é guardado (os dados vêm sempre do servidor; a checklist guarda a sua própria cópia);
//  - páginas: tenta a rede e, sem rede, usa a cópia guardada;
//  - ficheiros com hash (/assets): cópia guardada primeiro (nunca mudam).
const CACHE = 'cafegest-v2';
const NAV_TIMEOUT_MS = 4000; // sem resposta em 4 s (ex.: Tailscale ligado mas sem Internet): abre a cópia guardada
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    const net = fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); return res; });
    const slow = new Promise((resolve) => { setTimeout(() => caches.match('/').then((hit) => hit && resolve(hit)), NAV_TIMEOUT_MS); });
    e.respondWith(Promise.race([net.catch(() => caches.match('/')), slow]));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
