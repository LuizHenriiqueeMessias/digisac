import { supabaseAdmin } from '../lib/supabase.js'
import { sendRealtimeBroadcast } from '../lib/realtimeBroadcast.js'
import type { ZApiStatusPayload } from '../types/zapi.js'
import { getConfiguredZapiAccounts, getSupportAccountId } from '../lib/zapiAccounts.js'

const STATUS_MAP: Record<string, string> = {
  SENT: 'sent',
  RECEIVED: 'delivered',
  READ: 'read',
  READ_BY_ME: 'read',
  PLAYED: 'read',
  FAILED: 'failed',
  FAILURE: 'failed',
  ERROR: 'failed',
  CANCELED: 'failed',
  CANCELLED: 'failed',
  REJECTED: 'failed',
}

export async function processStatusUpdate(
  payload: ZApiStatusPayload,
  account = getConfiguredZapiAccounts()[0]
): Promise<void> {
  const dbStatus = STATUS_MAP[payload.status]
  if (!dbStatus) return // unknown status - skip

  const supportAccountId = account ? await getSupportAccountId(account.slug) : null

  for (const externalId of payload.ids) {
    let query = supabaseAdmin
      .from('messages')
      .select('id, conversation_id, conversations(squad_id)')
      .eq('external_id', externalId)

    if (supportAccountId) {
      query = query.eq('support_account_id', supportAccountId)
    }

    const { data: msg } = await query.maybeSingle()

    if (!msg) continue // status for a message not in our DB (e.g. sent from phone directly)

    await supabaseAdmin
      .from('messages')
      .update({ status: dbStatus })
      .eq('id', msg.id)

    const squadId = (msg.conversations as unknown as { squad_id: string }).squad_id
    const channel = supabaseAdmin.channel(`squad:${squadId}`)
    try {
      await sendRealtimeBroadcast(channel, 'message_status', { message_id: msg.id, status: dbStatus })
    } catch {
      // Non-critical: the status is already persisted and the UI can resync from the database.
    } finally {
      await supabaseAdmin.removeChannel(channel)
    }
  }
}
