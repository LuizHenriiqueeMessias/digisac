import type { ConversationWithContact } from '@/types/inbox'

const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'
const DAY_IN_MS = 24 * 60 * 60 * 1000
const saoPauloDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function parseActivityTimestamp(value: string | null | undefined): number {
  if (!value) {
    return 0
  }

  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function getSaoPauloCalendarDayNumber(timestamp: number): number | null {
  if (!Number.isFinite(timestamp)) {
    return null
  }

  const parts = saoPauloDayFormatter.formatToParts(new Date(timestamp))
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  const day = Number(parts.find((part) => part.type === 'day')?.value)

  if (!year || !month || !day) {
    return null
  }

  return Math.floor(Date.UTC(year, month - 1, day) / DAY_IN_MS)
}

export function getConversationActivityTime(conversation: ConversationWithContact): number {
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

export function getWaitingElapsedMinutes(
  conversation: ConversationWithContact,
  now = Date.now()
): number | null {
  if (!conversation.last_inbound_at) {
    return null
  }

  const inboundAt = new Date(conversation.last_inbound_at).getTime()
  const outboundAt = conversation.last_outbound_at
    ? new Date(conversation.last_outbound_at).getTime()
    : 0

  if (Number.isNaN(inboundAt) || outboundAt >= inboundAt) {
    return null
  }

  return Math.max(1, Math.floor((now - inboundAt) / 60000))
}

export function getWaitingElapsedCalendarDays(
  conversation: ConversationWithContact,
  now = Date.now()
): number | null {
  if (!conversation.last_inbound_at) {
    return null
  }

  const inboundAt = new Date(conversation.last_inbound_at).getTime()
  const outboundAt = conversation.last_outbound_at
    ? new Date(conversation.last_outbound_at).getTime()
    : 0

  if (Number.isNaN(inboundAt) || outboundAt >= inboundAt) {
    return null
  }

  const inboundDay = getSaoPauloCalendarDayNumber(inboundAt)
  const currentDay = getSaoPauloCalendarDayNumber(now)

  if (inboundDay === null || currentDay === null) {
    return null
  }

  return Math.max(0, currentDay - inboundDay)
}

export function isWaitingForTeamResponse(
  conversation: ConversationWithContact,
  now = Date.now()
): boolean {
  return conversation.unread_count > 0 || getWaitingElapsedMinutes(conversation, now) !== null
}

export function isLateForTeamResponse(
  conversation: ConversationWithContact,
  now = Date.now(),
  thresholdMinutes = 30
): boolean {
  const elapsedMinutes = getWaitingElapsedMinutes(conversation, now)
  return elapsedMinutes !== null && elapsedMinutes >= thresholdMinutes
}

export function compareInboxPriority(
  left: ConversationWithContact,
  right: ConversationWithContact,
  now = Date.now()
): number {
  if (left.is_pinned === true || right.is_pinned === true) {
    if (left.is_pinned !== right.is_pinned) {
      return left.is_pinned ? -1 : 1
    }
  }

  const leftWaitMinutes = getWaitingElapsedMinutes(left, now)
  const rightWaitMinutes = getWaitingElapsedMinutes(right, now)
  const leftIsWaiting = leftWaitMinutes !== null || left.unread_count > 0
  const rightIsWaiting = rightWaitMinutes !== null || right.unread_count > 0

  if (leftIsWaiting !== rightIsWaiting) {
    return leftIsWaiting ? -1 : 1
  }

  if (leftIsWaiting && rightIsWaiting) {
    const waitDelta = (rightWaitMinutes ?? 1) - (leftWaitMinutes ?? 1)
    if (waitDelta !== 0) {
      return waitDelta
    }

    const unreadDelta = right.unread_count - left.unread_count
    if (unreadDelta !== 0) {
      return unreadDelta
    }
  }

  const activityDelta = getConversationActivityTime(right) - getConversationActivityTime(left)
  if (activityDelta !== 0) {
    return activityDelta
  }

  return left.id.localeCompare(right.id)
}

export function sortInboxConversations(
  conversations: ConversationWithContact[],
  now = Date.now()
): ConversationWithContact[] {
  return [...conversations].sort((left, right) => compareInboxPriority(left, right, now))
}
