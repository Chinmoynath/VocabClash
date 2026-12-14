// VocabClash Canonical Service Worker (PWA Offline Caching + FCM Web Push)
const CACHE_NAME = 'vocabclash-v2.18';
const OFFLINE_FALLBACK_URL = '/';
const IS_DEV_PREVIEW_HOST =
  self.location.hostname === 'localhost' ||
  self.location.hostname === '127.0.0.1' ||
  self.location.hostname.startsWith('ais-dev-') ||
  self.location.hostname.startsWith('ais-pre-');

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/screenshot-mobile.png',
  '/screenshot-wide.png',
];

const ALLOWED_DEST_PREFIXES = [
  '/',
  '/1v1',
  '/pyq-drill',
  '/practice',
  '/top-100',
  '/mistake-vault',
  '/leaderboard',
  '/ai-coach',
  '/articles',
];

function sanitizeTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '/';
  let candidate = rawUrl.trim();
  if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin !== self.location.origin) {
        return '/';
      }
      candidate = parsed.pathname + parsed.search + parsed.hash;
    } catch {
      return '/';
    }
  }
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return '/';
  }
  const pathOnly = candidate.split('?')[0].split('#')[0];
  const isAllowed =
    pathOnly === '/' ||
    ALLOWED_DEST_PREFIXES.some((prefix) => prefix !== '/' && (pathOnly === prefix || pathOnly.startsWith(prefix + '/')));
  return isAllowed ? candidate : '/';
}

// 1. INSTALL EVENT - Pre-cache critical core shell (skipped on dev/preview hosts)
self.addEventListener('install', (event) => {
  self.skipWaiting();
  if (IS_DEV_PREVIEW_HOST) {
    return;
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('[SW] Non-critical precache asset warning:', err);
      });
    })
  );
});

// 2. ACTIVATE EVENT - Clean old cache versions & claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (IS_DEV_PREVIEW_HOST || cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// 3. FETCH EVENT - Stale-While-Revalidate with full offline fallback
// Preserves API, Firebase Auth, service worker scripts, dev/preview hosts, and verification crawlers as network-only
self.addEventListener('fetch', (event) => {
  if (IS_DEV_PREVIEW_HOST) return;
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/auth/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.endsWith('.tsx') ||
    url.pathname.endsWith('.ts') ||
    url.pathname.endsWith('.jsx') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/service-worker.js' ||
    url.pathname === '/ads.txt' ||
    url.pathname === '/app-ads.txt' ||
    url.pathname === '/robots.txt' ||
    url.pathname === '/sitemap.xml' ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return;
  }

  // Network-first for HTML document navigations so new deployments immediately serve fresh JS bundles
  if (
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html'
  ) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(event.request).then((cached) => cached || caches.match(OFFLINE_FALLBACK_URL))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => {
          if (cachedResponse) {
            return cachedResponse;
          }
          return undefined;
        });

      return cachedResponse || fetchPromise;
    })
  );
});

// 4. REAL FCM WEB PUSH HANDLER
// Strictly honors userVisibleOnly: true by always calling showNotification()
// (prevents Safari WebKit silent-push subscription revocation and guarantees
// real OS notifications arrive on Mac/Mobile even when a tab is open), while
// also notifying active windows to live-refresh the persistent inbox.
self.addEventListener('push', (event) => {
  if (!event.data) {
    return;
  }

  let payload = null;
  try {
    payload = event.data.json();
  } catch {
    try {
      const text = event.data.text();
      if (text) {
        payload = { notification: { title: 'VocabClash', body: text } };
      }
    } catch {
      return;
    }
  }

  if (!payload || typeof payload !== 'object') {
    return;
  }

  const notificationObj =
    payload.notification ||
    (payload.webpush && payload.webpush.notification) ||
    {};
  const dataObj = payload.data || {};
  const title = String(notificationObj.title || dataObj.title || '').trim();
  const body = String(notificationObj.body || dataObj.body || '').trim();

  if (!title || !body) {
    return;
  }

  const targetUrl = sanitizeTargetUrl(
    dataObj.url ||
      (payload.fcmOptions && payload.fcmOptions.link) ||
      (payload.webpush && payload.webpush.fcm_options && payload.webpush.fcm_options.link) ||
      '/'
  );
  const notificationId = String(dataObj.notificationId || dataObj.testSendId || `vc-${Date.now()}`);
  const testSendId = dataObj.testSendId ? String(dataObj.testSendId) : '';
  const destination = String(dataObj.destination || 'arena');
  const category = String(dataObj.category || 'important_updates');

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        icon: notificationObj.icon || '/icon-192.png',
        badge: notificationObj.badge || '/icon-192.png',
        tag: notificationId,
        renotify: false,
        data: {
          url: targetUrl,
          notificationId,
          testSendId,
          destination,
          category,
        },
      }),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            if (client.url && client.url.startsWith(self.location.origin)) {
              client.postMessage({
                type: 'VOCABCLASH_PUSH_FOREGROUND',
                payload: {
                  notificationId,
                  testSendId,
                  title,
                  body,
                  category,
                  destination,
                  url: targetUrl,
                },
              });
            }
          }
        })
        .catch(() => {}),
    ])
  );
});

// 5. NOTIFICATION CLICK HANDLER (Navigates accurately in both open tabs and cold starts)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData = event.notification.data || {};
  const baseUrl = sanitizeTargetUrl(notifData.url || '/');
  const notificationId = notifData.notificationId ? String(notifData.notificationId) : '';
  const testSendId = notifData.testSendId ? String(notifData.testSendId) : '';
  const destination = notifData.destination ? String(notifData.destination) : 'arena';

  const navUrlObj = new URL(baseUrl, self.location.origin);
  if (notificationId) navUrlObj.searchParams.set('vc_nid', notificationId);
  if (testSendId) navUrlObj.searchParams.set('vc_tid', testSendId);
  if (destination) navUrlObj.searchParams.set('vc_dest', destination);
  navUrlObj.searchParams.set('vc_src', 'web_push');
  const finalUrl = navUrlObj.pathname + navUrlObj.search + navUrlObj.hash;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        const sameOriginClients = clientList.filter(
          (client) => client.url && client.url.startsWith(self.location.origin)
        );

        if (sameOriginClients.length > 0) {
          const client = sameOriginClients[0];
          client.postMessage({
            type: 'VOCABCLASH_NOTIFICATION_CLICK',
            payload: {
              url: finalUrl,
              notificationId,
              testSendId,
              destination,
              launchMode: 'warm_tab',
            },
          });
          if ('focus' in client) {
            await client.focus();
          }
          if ('navigate' in client && typeof client.navigate === 'function') {
            try {
              await client.navigate(finalUrl);
            } catch {
              // postMessage already routes SPA views safely
            }
          }
          return;
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(finalUrl);
        }
      })
  );
});

// 6. SKIP WAITING MESSAGE DISPATCH
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
