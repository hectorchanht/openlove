// OpenLove: shows the daily reminder on this device. Registered by reminder.js, and only once the visitor turns it on.
// It is apart from sw.js, which Dawn Offline writes, and controls no page.
self.addEventListener('push', function (event) {
  var m = {};
  try { m = event.data.json(); } catch (e) { /* shown with the default words */ }
  event.waitUntil(self.registration.showNotification(m.title || 'OpenLove', {
    body: m.body || '', lang: m.lang || 'en', tag: 'daily', icon: '/icon-192.png', badge: '/icon-192.png',
    actions: m.stop ? [{ action: 'stop', title: m.stop }] : []
  }));
});

// Stops on this device first: after that nothing can arrive, even if the server cannot be told now.
function stop() {
  return self.registration.pushManager.getSubscription().then(function (sub) {
    return sub && sub.unsubscribe().then(function () {
      return fetch('/api/reminder/off', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    });
  }).catch(function () {});
}
function open() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (pages) {
    var home = pages.filter(function (p) { return new URL(p.url).pathname === '/'; })[0];
    return home ? home.focus() : self.clients.openWindow('/#daily');
  });
}
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(event.action === 'stop' ? stop() : open());
});
