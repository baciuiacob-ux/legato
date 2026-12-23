/* LEGATO — service worker: aplicația, melodiile și mostrele folosite rămân disponibile offline. */
const V = 'legato-v1';
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(['./', './index.html', './manifest.webmanifest', './pitch-worklet.js', './songs/index.json']).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const immutable = /\/(samples|assets|icons)\//.test(u.pathname);
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit && immutable) return hit;
    try { const r = await fetch(e.request); if (r.ok && r.status === 200) c.put(e.request, r.clone()); return r; } catch (err) { if (hit) return hit; if (e.request.mode === 'navigate') return (await c.match('./index.html')) || Response.error(); throw err; }
  }));
});
