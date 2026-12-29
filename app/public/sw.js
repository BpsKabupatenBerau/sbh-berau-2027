// SPKRT 2027 service worker: caches the app shell only (HTML/JS/CSS/icons).
// API calls, photos and login always go to the network.
// The cache name is re-stamped with the build id on every deploy (see vite.config.js),
// so a new deploy always installs a fresh worker and drops the previous version's files.
const CACHE = 'spkrt-shell-v6';
const READ = 'spkrt-notif-read';   // notifications tapped/swiped on the phone, synced by the app

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('spkrt-shell-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // Supabase etc: network only

  // Page loads: network first (so new versions arrive), cached copy only when offline.
  // Never store an error page (e.g. a 404) as the app.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); }
      return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }

  // Hashed build assets & icons: cache first. Only successful responses are stored, so a file
  // missing after a deploy is never cached as an error page (the app then reloads itself).
  if (/\/assets\/|\/icons\//.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    })));
  }
});

// Remember that the user has dealt with a notification, so the app marks it read and the
// in-app banner does not show it again.
const markRead = (id) => (id ? caches.open(READ).then((c) => c.put(`./__notif-read/${id}`, new Response('1'))).catch(() => {}) : Promise.resolve());

// Web Push from /api/push: show it even when the app is closed.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const opts = { body: d.body || '', icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: d.url || './', id: d.id || null } };
  if (d.tag) { opts.tag = d.tag; opts.renotify = !!d.renotify; }   // same tag = update in place
  e.waitUntil(self.registration.showNotification(d.title || 'SPKRT 2027', opts));
});

// Swiped away / cleared: counts as read.
self.addEventListener('notificationclose', (e) => {
  e.waitUntil(markRead(e.notification.data && e.notification.data.id));
});

// Tapped: mark read, then focus the open app and switch page, or open the app.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const url = new URL(data.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    await markRead(data.id);
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      win.postMessage({ type: 'spkrt-open', url, id: data.id || null });   // the app switches page without reloading
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
