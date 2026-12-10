// The service worker keeps the app's files on the phone, so the app starts without a connection. The server puts
// version and files above this line; a new version of the app is a new version of this file, which the browser
// installs and which then drops the old files. The household's data is the app's, in IndexedDB.

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(version).then((c) => c.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== version).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Opening the app shows it from the phone; the app asks the server for the rest.
  if (e.request.mode === 'navigate' && url.pathname === '/') {
    e.respondWith(caches.match('/static/app.html').then((r) => r ?? fetch(e.request)));
    return;
  }
  // Without a connection there is no page to sign in on: the app is shown instead, which says that there is none.
  if (e.request.mode === 'navigate' && url.pathname === '/login') {
    e.respondWith(fetch(e.request).catch(() => Response.redirect('/')));
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
  }
});
