import { isGroupPhone, isOpaqueGroupIdentifier } from '@/lib/group-utils'
import type { ConversationWithContact } from '@/types/inbox'

export function hasConversationMessagePreview(conversation: ConversationWithContact): boolean {
  const preview = conversation.last_message?.[0] ?? null

  return Boolean(
    preview?.body?.trim() ||
    preview?.media_type ||
    preview?.media_url ||
    conversation.last_inbound_at ||
    conversation.last_outbound_at
  )
}

export function isPlaceholderGroupConversation(conversation: ConversationWithContact): boolean {
  const phone = conversation.contact?.phone
  const name = conversation.contact?.name?.trim() ?? ''

  if (!isGroupPhone(phone)) {
    return false
  }

  const isGenericName = !name || name.toLowerCase() === 'grupo' || isOpaqueGroupIdentifier(name, phone)
  return isGenericName && !hasConversationMessagePreview(conversation)
}

export function filterPlaceholderGroupConversations(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  return conversations.filter((conversation) => !isPlaceholderGroupConversation(conversation))
}

function canDisplayConversationWithoutMessagePreview(
  conversation: ConversationWithContact
): boolean {
  return isGroupPhone(conversation.contact?.phone) && !isPlaceholderGroupConversation(conversation)
}

export function filterEmptyConversations(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  return conversations.filter((conversation) =>
    hasConversationMessagePreview(conversation) ||
    canDisplayConversationWithoutMessagePreview(conversation)
  )
}

export function filterVisibleInboxConversations(
  conversations: ConversationWithContact[],
  options: {
    includeEmptyPrivateConversations?: boolean
    includeEmptySearchResults?: boolean
  } = {}
): ConversationWithContact[] {
  const withoutPlaceholderGroups = filterPlaceholderGroupConversations(conversations)

  if (options.includeEmptySearchResults) {
    return withoutPlaceholderGroups
  }

  if (options.includeEmptyPrivateConversations) {
    return withoutPlaceholderGroups
  }

  return filterEmptyConversations(withoutPlaceholderGroups)
}
