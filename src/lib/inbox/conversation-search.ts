import { getContactDisplayName, isGroupPhone, normalizeGroupPhone } from '@/lib/group-utils'
import {
  buildDirectContactPhoneVariants,
  normalizeDirectContactPhone,
} from '@/lib/inbox/private-contact'
import type { ConversationWithContact } from '@/types/inbox'

export function normalizeSearchValue(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function compactSearchValue(value: string | null | undefined): string {
  return normalizeSearchValue(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

function getConversationSearchName(conversation: ConversationWithContact): string {
  return getContactDisplayName(conversation.contact?.name, conversation.contact?.phone)
}

function getPrimaryConversationSearchName(displayName: string): string {
  const normalizedDisplayName = normalizeSearchValue(displayName)
  const [firstSegment] = normalizedDisplayName.split(/\s[-–—|/]+\s/gu)
  const baseSegment = firstSegment?.trim() || normalizedDisplayName

  const cleanedSegment = baseSegment
    .replace(
      /\b(elevate|shopee|tiktok|shop|mercado livre|mercado|livre|amz|amazon)\b.*$/giu,
      ''
    )
    .trim()

  if (cleanedSegment) {
    return cleanedSegment
  }

  const tokens = baseSegment.split(/\s+/).filter(Boolean)
  while (tokens.length > 1) {
    const lastToken = tokens[tokens.length - 1]
    if (!/^(elevate|shopee|tiktok|shop|mercado|livre|amz|amazon)$/i.test(lastToken)) {
      break
    }
    tokens.pop()
  }

  return tokens.join(' ').trim() || baseSegment
}

function parseActivityTimestamp(value: string | null | undefined): number {
  if (!value) {
    return 0
  }

  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function getConversationActivityTime(conversation: ConversationWithContact): number {
  const messageActivityTime = Math.max(
    parseActivityTimestamp(conversation.last_message?.[0]?.created_at),
    parseActivityTimestamp(conversation.last_inbound_at),
    parseActivityTimestamp(conversation.last_outbound_at)
  )

  return messageActivityTime || Math.max(
    parseActivityTimestamp(conversation.updated_at),
    parseActivityTimestamp(conversation.created_at)
  )
}

type SearchRank = {
  bucket: number
  tokenIndex: number
  matchIndex: number
  matchedTail: string
  displayName: string
  primaryDisplayName: string
  activityTime: number
}

function getTokenIndex(tokens: string[], normalizedSearch: string, compactSearch: string): number {
  const exactIndex = tokens.findIndex((token) => token === normalizedSearch)
  if (exactIndex >= 0) return exactIndex

  const prefixIndex = tokens.findIndex(
    (token) => token.startsWith(normalizedSearch) || compactSearchValue(token).startsWith(compactSearch)
  )

  return prefixIndex >= 0 ? prefixIndex : Number.POSITIVE_INFINITY
}

function getConversationSearchRank(
  conversation: ConversationWithContact,
  normalizedSearch: string
): SearchRank | null {
  if (!normalizedSearch) {
    return null
  }

  const compactSearch = compactSearchValue(normalizedSearch)
  const displayName = normalizeSearchValue(getConversationSearchName(conversation))
  const compactDisplayName = compactSearchValue(displayName)
  const primaryDisplayName = getPrimaryConversationSearchName(displayName)
  const phone = normalizeSearchValue(conversation.contact?.phone)
  const compactPhone = compactSearchValue(phone)
  const tokens = displayName.split(/[^\p{L}\p{N}]+/gu).filter(Boolean)
  const tokenIndex = getTokenIndex(tokens, normalizedSearch, compactSearch)
  const activityTime = getConversationActivityTime(conversation)

  if (
    displayName === normalizedSearch ||
    (compactSearch.length >= 3 && compactDisplayName === compactSearch)
  ) {
    return {
      bucket: 0,
      tokenIndex,
      matchIndex: 0,
      matchedTail: displayName,
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  if (
    displayName.startsWith(normalizedSearch) ||
    (compactSearch.length >= 3 && compactDisplayName.startsWith(compactSearch))
  ) {
    return {
      bucket: 1,
      tokenIndex,
      matchIndex: 0,
      matchedTail: displayName,
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  if (tokenIndex !== Number.POSITIVE_INFINITY) {
    const matchIndex = Math.max(displayName.indexOf(normalizedSearch), 0)
    return {
      bucket: tokens.some((token) => token === normalizedSearch) ? 2 : 3,
      tokenIndex,
      matchIndex,
      matchedTail: displayName.slice(matchIndex),
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  const displayMatchIndex = displayName.indexOf(normalizedSearch)
  if (displayMatchIndex >= 0) {
    return {
      bucket: 4,
      tokenIndex,
      matchIndex: displayMatchIndex,
      matchedTail: displayName.slice(displayMatchIndex),
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  const compactDisplayMatchIndex =
    compactSearch.length >= 3 ? compactDisplayName.indexOf(compactSearch) : -1
  if (compactDisplayMatchIndex >= 0) {
    return {
      bucket: 5,
      tokenIndex,
      matchIndex: compactDisplayMatchIndex,
      matchedTail: compactDisplayName.slice(compactDisplayMatchIndex),
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  const phoneMatchIndex =
    compactSearch.length >= 3
      ? compactPhone.indexOf(compactSearch)
      : phone.indexOf(normalizedSearch)
  if (phoneMatchIndex >= 0 && !isGroupPhone(conversation.contact?.phone)) {
    return {
      bucket: 6,
      tokenIndex,
      matchIndex: phoneMatchIndex,
      matchedTail: compactPhone.slice(Math.max(phoneMatchIndex, 0)),
      displayName,
      primaryDisplayName,
      activityTime,
    }
  }

  return null
}

export function sortConversationsByActivity(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  return [...conversations].sort((a, b) => {
    if (a.is_pinned === true || b.is_pinned === true) {
      if (a.is_pinned !== b.is_pinned) {
        return a.is_pinned ? -1 : 1
      }
    }

    return getConversationActivityTime(b) - getConversationActivityTime(a)
  })
}

function getNormalizedConversationPhoneKey(phone: string | null | undefined): string | null {
  const trimmedPhone = phone?.trim()

  if (!trimmedPhone) {
    return null
  }

  if (isGroupPhone(trimmedPhone)) {
    const normalizedGroupPhone = normalizeGroupPhone(trimmedPhone).toLowerCase()
    return normalizedGroupPhone ? `group:${normalizedGroupPhone}` : null
  }

  const normalizedDirectPhone =
    buildDirectContactPhoneVariants(trimmedPhone)
      .map((variant) => normalizeDirectContactPhone(variant))
      .filter((variant): variant is string => Boolean(variant))
      .sort()[0] ?? normalizeDirectContactPhone(trimmedPhone)

  return normalizedDirectPhone ? `direct:${normalizedDirectPhone}` : null
}

export function getConversationContactSquadDedupeKey(conversation: ConversationWithContact): string {
  const contactId = conversation.contact?.id
  const squadId = conversation.squad_id

  if (!squadId) {
    return `conversation:${conversation.id}`
  }

  const phoneKey = getNormalizedConversationPhoneKey(conversation.contact?.phone)

  if (phoneKey) {
    return `${phoneKey}:${squadId}`
  }

  if (contactId) {
    return `contact:${contactId}:${squadId}`
  }

  return `conversation:${conversation.id}`
}

export function dedupeConversationsByContactSquad(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  const deduped = new Map<string, ConversationWithContact>()

  for (const conversation of conversations) {
    const key = getConversationContactSquadDedupeKey(conversation)
    const existing = deduped.get(key)

    if (!existing || getConversationActivityTime(conversation) > getConversationActivityTime(existing)) {
      deduped.set(key, conversation)
    }
  }

  return Array.from(deduped.values())
}

export function filterConversations(
  conversations: ConversationWithContact[],
  search: string
): ConversationWithContact[] {
  const normalizedSearch = normalizeSearchValue(search)

  if (!normalizedSearch) {
    return conversations
  }

  return conversations
    .map((conversation) => ({
      conversation,
      rank: getConversationSearchRank(conversation, normalizedSearch),
    }))
    .filter(
      (entry): entry is { conversation: ConversationWithContact; rank: SearchRank } =>
        entry.rank !== null
    )
    .sort((a, b) => {
      if (a.rank.bucket !== b.rank.bucket) {
        return a.rank.bucket - b.rank.bucket
      }

      if (a.rank.tokenIndex !== b.rank.tokenIndex) {
        return a.rank.tokenIndex - b.rank.tokenIndex
      }

      if (a.rank.primaryDisplayName !== b.rank.primaryDisplayName) {
        return a.rank.primaryDisplayName.localeCompare(b.rank.primaryDisplayName)
      }

      if (a.rank.matchedTail !== b.rank.matchedTail) {
        return a.rank.matchedTail.localeCompare(b.rank.matchedTail)
      }

      if (a.rank.displayName !== b.rank.displayName) {
        return a.rank.displayName.localeCompare(b.rank.displayName)
      }

      if (a.rank.matchIndex !== b.rank.matchIndex) {
        return a.rank.matchIndex - b.rank.matchIndex
      }

      if (a.rank.activityTime !== b.rank.activityTime) {
        return b.rank.activityTime - a.rank.activityTime
      }

      return a.conversation.id.localeCompare(b.conversation.id)
    })
    .map((entry) => entry.conversation)
}
