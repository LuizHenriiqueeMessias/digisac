// src/lib/inbox/store.ts
// Zustand store for inbox client-side state.
// Only UI state lives here — server data (conversations, messages) lives in React Query cache.
// Use Zustand v5 pattern: create<T>()() (double-call).
import { create } from 'zustand'
import type { MessageRow } from '@/types/inbox'
import {
  getStoredSupportAccountId,
  persistSupportAccountPreference,
} from '@/lib/support-accounts'
import { ASSIGNEE_FILTER_ALL } from '@/lib/inbox/assignee-filter'
import {
  isLikelyEditedMessageEcho,
  pickPreferredRenderableMessage,
} from '@/lib/inbox/message-format'

export type InboxScope = 'ALL' | 'OWN'
export type InboxQuickFilter = 'all' | 'mine' | 'waiting' | 'late' | 'groups'
export type InboxRealtimeStatus = 'idle' | 'connecting' | 'connected' | 'degraded'

export type InboxStats = {
  totalOpen: number
  waiting: number
  averageWaitMinutes: number | null
  busiestSquadName: string | null
  nextWaitingConversationId: string | null
}

const EMPTY_INBOX_STATS: InboxStats = {
  totalOpen: 0,
  waiting: 0,
  averageWaitMinutes: null,
  busiestSquadName: null,
  nextWaitingConversationId: null,
}

function getMessageTimestamp(message: MessageRow): number {
  const timestamp = new Date(message.created_at).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function normalizeThreadMessageBody(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/@todos\b/gi, 'Todos')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSamePendingOutboundMessage(existing: MessageRow, nextMessage: MessageRow): boolean {
  if (existing.direction !== 'outbound' || nextMessage.direction !== 'outbound') {
    return false
  }

  if (existing.status !== 'pending') {
    return false
  }

  if (existing.conversation_id !== nextMessage.conversation_id) {
    return false
  }

  const existingBody = normalizeThreadMessageBody(existing.body)
  const nextBody = normalizeThreadMessageBody(nextMessage.body)
  const sameBody = existingBody === nextBody
  const sameMediaType = existing.media_type === nextMessage.media_type
  const sameMediaUrl =
    !existing.media_url ||
    !nextMessage.media_url ||
    existing.media_url === nextMessage.media_url
  const closeInTime =
    Math.abs(getMessageTimestamp(existing) - getMessageTimestamp(nextMessage)) <= 2 * 60 * 1000

  if (!closeInTime) {
    return false
  }

  if (sameBody && sameMediaUrl && (sameMediaType || !existing.media_type || !nextMessage.media_type)) {
    return true
  }

  return !existingBody && !nextBody && sameMediaType && sameMediaUrl
}

function isSameThreadMessage(existing: MessageRow, nextMessage: MessageRow): boolean {
  if (existing.id === nextMessage.id) {
    return true
  }

  if (
    existing.external_id &&
    nextMessage.external_id &&
    existing.external_id === nextMessage.external_id
  ) {
    return true
  }

  if (isLikelyEditedMessageEcho(existing, nextMessage)) {
    return true
  }

  return isSamePendingOutboundMessage(existing, nextMessage)
}

function mergeThreadMessage(existing: MessageRow, nextMessage: MessageRow): MessageRow {
  if (isLikelyEditedMessageEcho(existing, nextMessage)) {
    return pickPreferredRenderableMessage(existing, nextMessage)
  }

  return {
    ...existing,
    ...nextMessage,
    body: nextMessage.body || existing.body,
    sender_name: nextMessage.sender_name ?? existing.sender_name,
    external_id: nextMessage.external_id ?? existing.external_id,
    media_type: nextMessage.media_type ?? existing.media_type,
    media_url: nextMessage.media_url ?? existing.media_url,
    edited_at: nextMessage.edited_at ?? existing.edited_at,
    edited_by: nextMessage.edited_by ?? existing.edited_by,
    original_body: nextMessage.original_body ?? existing.original_body,
    edit_count: nextMessage.edit_count ?? existing.edit_count,
    deleted_at: nextMessage.deleted_at ?? existing.deleted_at,
    deleted_by: nextMessage.deleted_by ?? existing.deleted_by,
    deleted_scope: nextMessage.deleted_scope ?? existing.deleted_scope,
  }
}

function areThreadMessagesEqual(left: MessageRow, right: MessageRow): boolean {
  return (
    left.id === right.id &&
    left.conversation_id === right.conversation_id &&
    left.body === right.body &&
    left.direction === right.direction &&
    left.status === right.status &&
    left.sender_name === right.sender_name &&
    left.external_id === right.external_id &&
    left.created_at === right.created_at &&
    left.media_type === right.media_type &&
    left.media_url === right.media_url &&
    left.edited_at === right.edited_at &&
    left.edited_by === right.edited_by &&
    left.original_body === right.original_body &&
    left.edit_count === right.edit_count &&
    left.deleted_at === right.deleted_at &&
    left.deleted_by === right.deleted_by &&
    left.deleted_scope === right.deleted_scope
  )
}

function upsertThreadMessages(current: MessageRow[], message: MessageRow): MessageRow[] {
  const matchIndex = current.findIndex((existing) => isSameThreadMessage(existing, message))

  if (matchIndex === -1) {
    return [...current, message]
  }

  const merged = mergeThreadMessage(current[matchIndex], message)
  if (areThreadMessagesEqual(current[matchIndex], merged)) {
    return current
  }

  return current.map((existing, index) => (index === matchIndex ? merged : existing))
}

function areInboxStatsEqual(left: InboxStats, right: InboxStats): boolean {
  return (
    left.totalOpen === right.totalOpen &&
    left.waiting === right.waiting &&
    left.averageWaitMinutes === right.averageWaitMinutes &&
    left.busiestSquadName === right.busiestSquadName &&
    left.nextWaitingConversationId === right.nextWaitingConversationId
  )
}

interface InboxState {
  // The conversation currently shown in the right panel. null = empty state.
  activeConversationId: string | null
  // 'ALL' means no squad filter; otherwise a squad UUID restricts the list.
  squadFilter: string | 'ALL'
  // Supervisors can switch between the full inbox and their own client portfolio.
  inboxScope: InboxScope
  // Client-side quick filter used by the conversation list and empty-state shortcuts.
  quickFilter: InboxQuickFilter
  // Active support number/account. Keeps named operations separate in the inbox.
  supportAccountId: string
  // Filters the inbox by the attendant responsible for the client.
  assigneeFilter: string
  // Map of conversation_id -> unread message count.
  // Populated by Broadcast events; cleared when agent opens that conversation.
  unreadMap: Record<string, number>
  conversationStats: InboxStats
  realtimeStatus: InboxRealtimeStatus
  realtimeLastIssueAt: number | null

  setActiveConversation: (id: string | null) => void
  setSquadFilter: (squadId: string | 'ALL') => void
  setInboxScope: (scope: InboxScope) => void
  setQuickFilter: (filter: InboxQuickFilter) => void
  setSupportAccountId: (supportAccountId: string) => void
  setAssigneeFilter: (filter: string) => void
  setConversationStats: (stats: InboxStats) => void
  setRealtimeStatus: (status: InboxRealtimeStatus, issueAt?: number | null) => void
  setUnreadCount: (convId: string, count: number) => void
  // Increment unread count for a conversation by delta (default 1).
  incrementUnread: (convId: string, delta?: number) => void
  // Clear unread count when agent opens a conversation.
  clearUnread: (convId: string) => void
  threadLocalMessages: Record<string, MessageRow[]>
  addThreadLocalMessage: (conversationId: string, message: MessageRow) => void
  upsertThreadLocalMessage: (conversationId: string, message: MessageRow) => void
  replaceThreadLocalMessage: (
    conversationId: string,
    optimisticId: string,
    message: MessageRow
  ) => void
  removeThreadLocalMessage: (conversationId: string, messageId: string) => void
  pruneThreadLocalMessages: (conversationId: string, messageIds: string[]) => void
  clearThreadLocalMessages: (conversationId: string) => void
  resetSessionState: () => void
}

export const useInboxStore = create<InboxState>()((set) => ({
  activeConversationId: null,
  squadFilter: 'ALL',
  inboxScope: 'ALL',
  quickFilter: 'all',
  supportAccountId: getStoredSupportAccountId(),
  assigneeFilter: ASSIGNEE_FILTER_ALL,
  unreadMap: {},
  conversationStats: EMPTY_INBOX_STATS,
  realtimeStatus: 'idle',
  realtimeLastIssueAt: null,
  threadLocalMessages: {},

  setActiveConversation: (id) =>
    set((state) => (state.activeConversationId === id ? state : { activeConversationId: id })),
  setSquadFilter: (squadId) =>
    set((state) => (state.squadFilter === squadId ? state : { squadFilter: squadId })),
  setInboxScope: (scope) =>
    set((state) => (state.inboxScope === scope ? state : { inboxScope: scope })),
  setQuickFilter: (filter) =>
    set((state) => (state.quickFilter === filter ? state : { quickFilter: filter })),
  setAssigneeFilter: (filter) =>
    set((state) => (state.assigneeFilter === filter ? state : { assigneeFilter: filter })),
  setSupportAccountId: (supportAccountId) => {
    const normalizedSupportAccountId = persistSupportAccountPreference(supportAccountId)

    return set((state) =>
      state.supportAccountId === normalizedSupportAccountId
        ? state
        : {
            supportAccountId: normalizedSupportAccountId,
            activeConversationId: null,
            squadFilter: 'ALL',
            quickFilter: 'all',
            assigneeFilter: ASSIGNEE_FILTER_ALL,
          }
    )
  },
  setConversationStats: (stats) =>
    set((state) => (areInboxStatsEqual(state.conversationStats, stats) ? state : { conversationStats: stats })),
  setRealtimeStatus: (status, issueAt = null) =>
    set((state) => {
      const nextIssueAt = status === 'degraded' ? issueAt ?? Date.now() : null

      return state.realtimeStatus === status && state.realtimeLastIssueAt === nextIssueAt
        ? state
        : {
            realtimeStatus: status,
            realtimeLastIssueAt: nextIssueAt,
          }
    }),
  setUnreadCount: (convId, count) =>
    set((s) => {
      const nextCount = Math.max(0, count)
      return s.unreadMap[convId] === nextCount
        ? s
        : {
            unreadMap: {
              ...s.unreadMap,
              [convId]: nextCount,
            },
          }
    }),

  incrementUnread: (convId, delta = 1) =>
    set((s) => {
      if (delta === 0) {
        return s
      }

      return {
        unreadMap: {
          ...s.unreadMap,
          [convId]: (s.unreadMap[convId] ?? 0) + delta,
        },
      }
    }),

  clearUnread: (convId) =>
    set((s) =>
      (s.unreadMap[convId] ?? 0) === 0
        ? s
        : {
            unreadMap: {
              ...s.unreadMap,
              [convId]: 0,
            },
          }
    ),

  addThreadLocalMessage: (conversationId, message) =>
    set((state) => ({
      threadLocalMessages: {
        ...state.threadLocalMessages,
        [conversationId]: [...(state.threadLocalMessages[conversationId] ?? []), message],
      },
    })),

  upsertThreadLocalMessage: (conversationId, message) =>
    set((state) => {
      const current = state.threadLocalMessages[conversationId] ?? []
      const next = upsertThreadMessages(current, message)

      if (next === current) {
        return state
      }

      return {
        threadLocalMessages: {
          ...state.threadLocalMessages,
          [conversationId]: next,
        },
      }
    }),

  replaceThreadLocalMessage: (conversationId, optimisticId, message) =>
    set((state) => {
      const current = state.threadLocalMessages[conversationId] ?? []
      const withoutOptimistic = current.filter((existing) => existing.id !== optimisticId)
      const next = upsertThreadMessages(withoutOptimistic, message)

      return {
        threadLocalMessages: {
          ...state.threadLocalMessages,
          [conversationId]: next,
        },
      }
    }),

  removeThreadLocalMessage: (conversationId, messageId) =>
    set((state) => {
      const current = state.threadLocalMessages[conversationId] ?? []
      const next = current.filter((message) => message.id !== messageId)

      return next.length === current.length
        ? state
        : {
            threadLocalMessages: {
              ...state.threadLocalMessages,
              [conversationId]: next,
            },
          }
    }),

  pruneThreadLocalMessages: (conversationId, messageIds) =>
    set((state) => {
      const messageIdSet = new Set(messageIds)
      const current = state.threadLocalMessages[conversationId] ?? []
      const next = current.filter((message) => !messageIdSet.has(message.id))

      return next.length === current.length
        ? state
        : {
            threadLocalMessages: {
              ...state.threadLocalMessages,
              [conversationId]: next,
            },
          }
    }),

  clearThreadLocalMessages: (conversationId) =>
    set((state) => ({
      threadLocalMessages: {
        ...state.threadLocalMessages,
        [conversationId]: [],
      },
    })),

  resetSessionState: () =>
    set({
      activeConversationId: null,
      squadFilter: 'ALL',
      inboxScope: 'ALL',
      quickFilter: 'all',
      supportAccountId: getStoredSupportAccountId(),
      assigneeFilter: ASSIGNEE_FILTER_ALL,
      unreadMap: {},
      conversationStats: EMPTY_INBOX_STATS,
      realtimeStatus: 'idle',
      realtimeLastIssueAt: null,
      threadLocalMessages: {},
    }),
}))
