/* Firebase Cloud Messaging (FCM) Web Push Background Service Worker
 * Registered under dedicated scope `/firebase-cloud-messaging-push-scope`
 * so it works seamlessly alongside the primary VitePWA Workbox worker (`/sw.js`).
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    try {
      payload = { notification: { title: 'জনসেবা রেশন', body: event.data.text() } };
    } catch {
      payload = {};
    }
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const fcmOptions = payload.fcmOptions || {};

  const title = String(notif.title || data.title || 'জনসেবা রেশন').slice(0, 140);
  const body = String(notif.body || data.body || data.message || 'নতুন নোটিফিকেশন এসেছে।').slice(0, 320);
  const icon = notif.icon || data.icon || '/pwa-192x192.png';
  const badge = '/pwa-192x192.png';
  const targetUrl = String(fcmOptions.link || data.url || data.link || '/');

  const options = {
    body,
    icon,
    badge,
    image: notif.image || data.image || undefined,
    tag: String(data.tag || data.scheduleId || data.notificationId || 'jonosheba-fcm'),
    renotify: true,
    vibrate: [180, 90, 180],
    data: {
      url: targetUrl,
      ...data,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/';

  // Only allow same-origin paths or https URLs matching this origin
  let safePath = '/';
  try {
    const resolved = new URL(rawUrl, self.location.origin);
    if (resolved.origin === self.location.origin) {
      safePath = resolved.pathname + resolved.search + resolved.hash;
    }
  } catch {
    safePath = '/';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client && client.url.startsWith(self.location.origin)) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(safePath);
      }
      return undefined;
    })
  );
});
