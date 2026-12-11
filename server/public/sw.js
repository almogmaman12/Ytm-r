// Keeps the phone page openable while the relay is asleep.
// Pages are always fetched fresh when the relay answers within a few seconds; if it doesn't
// (free hosting wakes up slowly) or is unreachable, the last copy is shown instead, and the page
// itself shows a "waking up" screen and keeps trying. Nothing else is cached.
const CACHE = 'shell-v1';
self.addEventListener('install', (e) => {
  // Keep a copy from the very first visit, so even the second open can work while the relay sleeps.
  e.waitUntil(caches.open(CACHE).then((c) => c.add('/')).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.mode !== 'navigate') return;
  const url = new URL(req.url);
  if (url.pathname !== '/' && url.pathname !== '/index.html') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(req, {cache:'no-store'}).then(async (res) => { if (res.ok) { try { await cache.put('/', res.clone()); } catch {} } return res; }).catch(() => null);
    // A user-requested update must not time out into the old cached shell.
    if(url.searchParams.has('app_update'))return (await net)||(await cache.match('/'))||Response.error();
    const timeout = new Promise((r) => setTimeout(() => r(null), 3500));
    const first = await Promise.race([net, timeout]);
    if (first) return first;
    const cached = await cache.match('/');
    if (cached) return cached;
    return (await net) || Response.error();
  })());
});

// Keep unread push arrivals together without including private event details.
let notificationTail = Promise.resolve();
self.addEventListener('push', (e) => {
  const task = notificationTail.catch(() => {}).then(async () => {
    let count = 1;
    try {
      const existing = await self.registration.getNotifications({tag:'ytmr-notification'});
      for (const item of existing) {
        const n = item.data?.count;
        count += Number.isSafeInteger(n) && n > 0 ? Math.min(n, 99) : 1;
      }
    } catch {}
    count = Math.min(count, 100);
    await self.registration.showNotification('YTM Remote', {
      body: count === 1 ? 'New calendar, document or system alert. Open YTM Remote to check.' :
        (count === 100 ? '99+' : String(count)) + ' alerts received. Open YTM Remote to check.',
      icon: '/icon-192.png', badge: '/icon-192.png', tag: 'ytmr-notification',
      timestamp: Date.now(), renotify: true, data: { url: '/', count }
    });
  });
  notificationTail = task;
  e.waitUntil(task);
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const client = windows.find(c => new URL(c.url).origin === self.location.origin);
    if (client) return client.focus();
    return self.clients.openWindow('/');
  })());
});
