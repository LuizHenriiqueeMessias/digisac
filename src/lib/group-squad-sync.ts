import type { ConversationTransferredPayload } from '@/types/inbox'
import { normalizeGroupPhone } from '@/lib/group-utils'

type TransferableConversation = {
  id: string
  squad_id: string
}

export function getGroupPhoneVariants(phone: string | null | undefined): string[] {
  const normalizedPhone = normalizeGroupPhone(phone)

  if (!normalizedPhone) {
    return []
  }

  const legacyPhone = normalizedPhone.replace(/-group$/i, '@g.us')
  return Array.from(new Set([normalizedPhone, legacyPhone]))
}

export function buildConversationTransferPayloads(
  conversations: TransferableConversation[],
  targetSquadId: string
): ConversationTransferredPayload[] {
  return conversations
    .filter((conversation) => conversation.squad_id && conversation.squad_id !== targetSquadId)
    .map((conversation) => ({
      conversation_id: conversation.id,
      from_squad_id: conversation.squad_id,
      to_squad_id: targetSquadId,
    }))
}
