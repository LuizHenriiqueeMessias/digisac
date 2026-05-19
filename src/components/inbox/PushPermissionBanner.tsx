'use client'

import { useState } from 'react'
import { Bell, Loader2 } from 'lucide-react'
import { usePushSubscription } from './PushSubscriber'

const DISMISSED_KEY = 'sla-push-banner-dismissed'

export function PushPermissionBanner() {
  const [permission, setPermission] = useState<NotificationPermission | null>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return null
    }

    return Notification.permission
  })
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return window.sessionStorage.getItem(DISMISSED_KEY) === 'true'
  })
  const [loading, setLoading] = useState(false)
  const { subscribe } = usePushSubscription()

  if (permission === null) return null
  if (permission === 'granted') return null
  if (permission === 'default' && dismissed) return null

  if (permission === 'denied') {
    return (
      <div className="push-banner push-banner--muted" role="status">
        <Bell className="push-banner-icon" />
        <span className="push-banner-copy">
          Notificacoes bloqueadas. Habilite nas configuracoes do navegador.
        </span>
      </div>
    )
  }

  const handleEnable = async () => {
    setLoading(true)
    const result = await subscribe()
    setLoading(false)
    if (result && 'success' in result && result.success) {
      setPermission('granted')
    } else {
      setPermission(Notification.permission)
    }
  }

  const handleDismiss = () => {
    window.sessionStorage.setItem(DISMISSED_KEY, 'true')
    setDismissed(true)
  }

  return (
    <div className="push-banner" role="status">
      <Bell className="push-banner-icon push-banner-icon--alert" />
      <div className="push-banner-body">
        <div className="push-banner-title">Ativar notificacoes de SLA</div>
        <div className="push-banner-copy">
          Receba alertas quando uma conversa ultrapassar 1 hora sem resposta.
        </div>
      </div>
      <div className="push-banner-actions">
        <button className="btn btn-primary push-banner-btn" onClick={handleEnable} disabled={loading}>
          {loading && <Loader2 style={{ width: 12, height: 12, animation: 'spin 1s linear infinite' }} />}
          Ativar
        </button>
        <button className="btn btn-ghost push-banner-btn" onClick={handleDismiss}>
          Depois
        </button>
      </div>
    </div>
  )
}
