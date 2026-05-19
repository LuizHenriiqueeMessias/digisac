import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { sendRealtimeBroadcast } from '@/lib/supabase/realtime-broadcast'
import type { ConversationTransferredPayload } from '@/types/inbox'

export async function broadcastConversationTransferred(
  squadId: string,
  payload: ConversationTransferredPayload
) {
  const admin = createAdminClient()
  const channel = admin.channel(`squad:${squadId}`)

  await sendRealtimeBroadcast(channel, 'conversation_transferred', payload).catch(() => {})

  await admin.removeChannel(channel)
}

export async function broadcastConversationTransferredToSquads(
  squadIds: Array<string | null | undefined>,
  payload: ConversationTransferredPayload
) {
  const uniqueSquadIds = Array.from(
    new Set(
      squadIds
        .map((squadId) => squadId?.trim())
        .filter((squadId): squadId is string => Boolean(squadId))
    )
  )

  await Promise.all(uniqueSquadIds.map((squadId) => broadcastConversationTransferred(squadId, payload)))
}
