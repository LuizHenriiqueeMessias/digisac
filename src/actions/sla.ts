'use server'

import { createAdminClient } from '@/lib/supabase/admin'

type SupabaseRuntimeError = {
  code?: string
  message?: string
  details?: string
}

function isMissingSlaGroupFollowupSchemaError(error: SupabaseRuntimeError | null): boolean {
  if (!error) {
    return false
  }

  const searchable = `${error.code ?? ''} ${error.message ?? ''} ${error.details ?? ''}`.toLowerCase()
  return (
    (error.code === 'PGRST205' || error.code === '42P01') &&
    searchable.includes('sla_group_followups')
  )
}

/**
 * Resolve active SLA alert for a conversation after agent sends a message.
 * Called from the outbound message API route.
 */
export async function resolveSlaAlertAction(
  conversationIds: string | string[],
  _squadId?: string
): Promise<void> {
  void _squadId
  const supabase = createAdminClient()
  const normalizedConversationIds = Array.from(
    new Set((Array.isArray(conversationIds) ? conversationIds : [conversationIds]).filter(Boolean))
  )

  if (normalizedConversationIds.length === 0) {
    return
  }

  const { error } = await supabase
    .from('sla_alerts')
    .update({ resolved_at: new Date().toISOString() })
    .in('conversation_id', normalizedConversationIds)
    .is('resolved_at', null)

  if (error) {
    console.error('Failed to resolve SLA alert:', error)
  }

  const { error: followupError } = await supabase
    .from('sla_group_followups')
    .update({ resolved_at: new Date().toISOString() })
    .in('conversation_id', normalizedConversationIds)
    .is('resolved_at', null)

  if (followupError) {
    if (isMissingSlaGroupFollowupSchemaError(followupError)) {
      return
    }

    console.error('Failed to resolve SLA group follow-up:', followupError)
  }
}
