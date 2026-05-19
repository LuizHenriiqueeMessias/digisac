'use server'

import { createClient } from '@/lib/supabase/server'

/**
 * Subscribe the current user to push notifications for all their squads.
 * Upserts on (user_id, squad_id) constraint — safe to call multiple times.
 *
 * @param subscriptionJson - Serialized PushSubscription from browser
 */
export async function subscribeToPush(subscriptionJson: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  // Get all squads the user belongs to
  const { data: memberships } = await supabase
    .from('squad_members')
    .select('squad_id')
    .eq('user_id', user.id)

  if (!memberships?.length) return { error: 'Not a member of any squad' }

  // Upsert a subscription for each squad membership
  const rows = memberships.map(m => ({
    user_id: user.id,
    squad_id: m.squad_id,
    subscription_json: subscriptionJson,
  }))

  const { error } = await supabase
    .from('push_subscriptions')
    .upsert(rows, { onConflict: 'user_id,squad_id' })

  if (error) return { error: error.message }
  return { success: true, squadCount: rows.length }
}

/**
 * Unsubscribe the current user from all push notifications.
 * Deletes all push_subscriptions rows for the user.
 */
export async function unsubscribeFromPush() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const { error } = await supabase
    .from('push_subscriptions')
    .delete()
    .eq('user_id', user.id)

  if (error) return { error: error.message }
  return { success: true }
}
