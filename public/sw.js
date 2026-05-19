// Service worker for SLA push notifications
// Phase 7: SLA Alert System
// Must be at /public/sw.js to be served at origin root /sw.js

self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {}
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Alerta de SLA', {
      body: data.body ?? 'Conversa aguardando resposta',
      icon: '/icon.png',
      data: data.data,
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const conversationId = event.notification.data?.conversationId
  const url = conversationId
    ? `/inbox?conversation=${conversationId}`
    : '/inbox'
  event.waitUntil(
    clients.openWindow(url)
  )
})
