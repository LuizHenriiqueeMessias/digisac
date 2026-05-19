import webpush from 'web-push'
import { supabaseAdmin } from '../lib/supabase.js'

const vapidSubject = process.env.VAPID_SUBJECT ?? 'mailto:admin@digisac.local'
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY
const pushEnabled = Boolean(vapidPublicKey && vapidPrivateKey)

if (pushEnabled) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey!, vapidPrivateKey!)
} else {
  console.warn('[push] VAPID keys missing; push notifications disabled for this environment.')
}

/**
 * Send push notifications to all squad members with active push subscriptions.
 * Uses Promise.allSettled — one failed delivery does not block others.
 * Stale subscriptions (410 Gone) are automatically deleted.
 */
export async function sendSlaAlertPush(
  squadId: string,
  conversationId: string,
  contactName: string
): Promise<void> {
  if (!pushEnabled) return

  const { data: subscriptions } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, subscription_json')
    .eq('squad_id', squadId)

  if (!subscriptions?.length) return

  const payload = JSON.stringify({
    title: 'Alerta de SLA',
    body: `${contactName} aguardando resposta ha mais de 1h`,
    data: { conversationId },
  })

  const results = await Promise.allSettled(
    subscriptions.map((row) =>
      webpush.sendNotification(
        JSON.parse(row.subscription_json as string),
        payload
      )
    )
  )

  const staleIds: string[] = []
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const statusCode = (result.reason as { statusCode?: number })?.statusCode
      if (statusCode === 410) {
        staleIds.push(subscriptions[index].id)
      } else {
        console.error(`Push delivery failed for subscription ${subscriptions[index].id}:`, result.reason)
      }
    }
  })

  if (staleIds.length > 0) {
    await supabaseAdmin
      .from('push_subscriptions')
      .delete()
      .in('id', staleIds)
    console.log(`Deleted ${staleIds.length} stale push subscriptions`)
  }
}
