/* 水博館水族：網頁推播背景程式（只處理推播，不做離線快取） */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch {
		data = { title: '水博館水族', body: event.data ? event.data.text() : '' };
	}
	const title = data.title || '水博館水族';
	const track = (type) => (data.deliveryId ? fetch('/api/push/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: data.deliveryId, event: type }), keepalive: true }).catch(() => {}) : Promise.resolve());
	event.waitUntil(Promise.all([track('shown'), self.registration.showNotification(title, {
			body: data.body || '',
			icon: data.icon || '/web-app-manifest-192x192.png',
			badge: data.badge || '/favicon-96x96.png',
			tag: data.tag || undefined,
			renotify: Boolean(data.tag),
			data: { url: data.url || '/account/orders', deliveryId: data.deliveryId || null },
		})]),
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
	const deliveryId = event.notification.data?.deliveryId;
	if (deliveryId) event.waitUntil(fetch('/api/push/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: deliveryId, event: 'click' }), keepalive: true }).catch(() => {}));
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
			for (const client of windows) {
				if (client.url === target && 'focus' in client) return client.focus();
			}
			return self.clients.openWindow(target);
		}),
	);
});
