// Được service worker chính nạp (importScripts): hiện thông báo đẩy và mở app khi bấm vào.
self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch (_) { /* không phải JSON */ }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Nhắc lịch', {
      body: d.body || '',
      tag: d.tag || undefined, // cùng tag thì thông báo mới thay thông báo cũ (không bị hiện đôi)
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: d.url || '/' },
    }),
  )
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus()
      return self.clients.openWindow(url)
    }),
  )
})
