import {
  INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES,
  INTERNAL_LATE_ALERT_THRESHOLD_MINUTES,
  getInternalAlertBusinessWaitMinutes,
  isInternalLateAlertWindowActive,
} from '@/lib/inbox/internal-late-alert'
import type { ConversationWithContact } from '@/types/inbox'

export type TeamPendingConversation = {
  conversationId: string
  squadId: string
  squadName: string
  contactName: string
  contactPhone: string
  unreadCount: number
  waitingMinutes: number
  businessWaitMinutes: number | null
  isCurrentLate: boolean
  isBacklog: boolean
  lastInboundAt: string
}

export type WaitingConversationInput = {
  last_inbound_at?: string | null
  last_outbound_at?: string | null
  unread_count?: number | null
}

function parseTimestamp(value: string | null | undefined): number {
  if (!value) {
    return 0
  }

  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

export function getTeamWaitingMinutes(
  row: WaitingConversationInput,
  now = Date.now()
): number | null {
  const inboundAt = parseTimestamp(row.last_inbound_at)
  if (inboundAt <= 0) {
    return (row.unread_count ?? 0) > 0 ? 1 : null
  }

  const outboundAt = parseTimestamp(row.last_outbound_at)
  if (outboundAt >= inboundAt && (row.unread_count ?? 0) <= 0) {
    return null
  }

  return Math.max(1, Math.floor((now - inboundAt) / 60000))
}

export function isTeamWaitingForResponse(row: WaitingConversationInput): boolean {
  return getTeamWaitingMinutes(row) !== null
}

export function getTeamBusinessWaitState(
  row: WaitingConversationInput & { id?: string; squad_id?: string | null },
  now = Date.now()
): {
  businessWaitMinutes: number | null
  isCurrentLate: boolean
  isBacklog: boolean
} {
  const businessWaitMinutes = getInternalAlertBusinessWaitMinutes({
    id: row.id ?? 'conversation',
    status: 'open',
    squad_id: row.squad_id ?? 'squad',
    last_inbound_at: row.last_inbound_at ?? null,
    last_outbound_at: row.last_outbound_at ?? null,
    unread_count: row.unread_count ?? 0,
    contact: null,
    squad: null,
    last_message: [],
  } as ConversationWithContact, now)
  const isBacklog =
    businessWaitMinutes !== null &&
    businessWaitMinutes >= INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES
  const isCurrentLate =
    isInternalLateAlertWindowActive(now) &&
    businessWaitMinutes !== null &&
    businessWaitMinutes >= INTERNAL_LATE_ALERT_THRESHOLD_MINUTES &&
    !isBacklog

  return {
    businessWaitMinutes,
    isCurrentLate,
    isBacklog,
  }
}

export function sortTeamPendingConversations(
  rows: TeamPendingConversation[]
): TeamPendingConversation[] {
  return [...rows].sort((left, right) => {
    if (left.isCurrentLate !== right.isCurrentLate) {
      return left.isCurrentLate ? -1 : 1
    }

    if (left.isBacklog !== right.isBacklog) {
      return left.isBacklog ? 1 : -1
    }

    const businessWaitDelta = (right.businessWaitMinutes ?? 0) - (left.businessWaitMinutes ?? 0)
    if (businessWaitDelta !== 0) return businessWaitDelta

    const waitDelta = right.waitingMinutes - left.waitingMinutes
    if (waitDelta !== 0) return waitDelta

    const unreadDelta = right.unreadCount - left.unreadCount
    if (unreadDelta !== 0) return unreadDelta

    return left.contactName.localeCompare(right.contactName)
  })
}
