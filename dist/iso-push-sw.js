// Desktop pop-up notifications for ISO Forms (Web Push).
//
// The server sends an empty push (nothing to decrypt); this worker then asks the
// API which ISO notices this browser has not shown yet, and shows each one as a
// Windows / macOS notification. Registered by src/utils/isoPush.js with its own
// scope (/iso-push/), so it never controls or caches the app's pages.

const API = new URL(self.location.href).searchParams.get('api') || '';
const ICON = '/ptisLogo.png';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function showPending() {
  let items = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (sub && API) {
      const res = await fetch(`${API}/api/push/pending`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      if (res.ok) items = (await res.json()).notifications || [];
    }
  } catch (e) { /* fall through to the generic notice */ }

  // The browser requires a visible notification for every push. Two notices sent
  // close together are both picked up by the first push, so the second finds
  // nothing new — that is fine while the first one's notification is still on
  // screen; only otherwise is a generic one shown.
  if (!items.length) {
    const visible = await self.registration.getNotifications();
    if (visible.length) return;
    items = [{ id: 'iso', title: 'PTIS ISO Forms', body: 'You have a new ISO Forms update.', url: null }];
  }
  await Promise.all(items.map((n) => self.registration.showNotification(n.title || 'PTIS ISO Forms', {
    body: n.body || '',
    icon: ICON,
    badge: ICON,
    tag: `iso-${n.id}`,
    data: { url: n.url },
  })));
}

self.addEventListener('push', (event) => event.waitUntil(showPending()));

// Clicking the notification opens its form: an open ERP tab is focused and told
// where to go (App.jsx listens for 'notification-click'), otherwise a new tab opens.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.url || '/dashboard';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const tab of tabs) {
      if (new URL(tab.url).origin === self.location.origin && 'focus' in tab) {
        tab.postMessage({ type: 'notification-click', url: path });
        return tab.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
