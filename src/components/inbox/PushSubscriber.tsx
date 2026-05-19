'use client'

import { useCallback } from 'react'
import { subscribeToPush, unsubscribeFromPush } from '@/actions/push'

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!

/**
 * Utility to convert VAPID key to Uint8Array for PushManager.subscribe
 */
function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray.buffer as ArrayBuffer
}

/**
 * Hook that provides push notification subscription management.
 * Registers /sw.js service worker, subscribes via PushManager, persists to Supabase.
 */
export function usePushSubscription() {
  const subscribe = useCallback(async () => {
    try {
      // 1. Request notification permission
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        return { success: false, permission }
      }

      // 2. Register service worker
      const registration = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready

      // 3. Subscribe to push via PushManager
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      })

      // 4. Send subscription to server (upserts for all user's squads)
      const result = await subscribeToPush(JSON.stringify(subscription))
      return result
    } catch (err) {
      console.error('Push subscription failed:', err)
      return { error: String(err) }
    }
  }, [])

  const unsubscribe = useCallback(async () => {
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      if (registration) {
        const subscription = await registration.pushManager.getSubscription()
        if (subscription) {
          await subscription.unsubscribe()
        }
      }
      const result = await unsubscribeFromPush()
      return result
    } catch (err) {
      console.error('Push unsubscription failed:', err)
      return { error: String(err) }
    }
  }, [])

  return { subscribe, unsubscribe }
}
