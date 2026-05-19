import type { ConversationWithContact } from '@/types/inbox'

export function isSupervisorOwnConversation(phone: string | null | undefined): boolean {
  return typeof phone === 'string' && phone.trim().length > 0
}

export function filterSupervisorOwnConversations(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  return conversations.filter((conversation) =>
    isSupervisorOwnConversation(conversation.contact?.phone)
  )
}
