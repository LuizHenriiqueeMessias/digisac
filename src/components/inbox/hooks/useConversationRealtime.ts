'use client'

import { useEffect, useMemo } from 'react'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { isGroupPhone, normalizeGroupPhone } from '@/lib/group-utils'
import { useInboxStore } from '@/lib/inbox/store'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/types/database'
import {
  getIncomingMessageSoundKey,
  shouldPlayIncomingMessageSound,
  useIncomingMessageSound,
} from './useNotificationSound'
import type {
  ConversationTransferredPayload,
  ConversationWithContact,
  InboxBroadcastPayload,
  MessageDeletedPayload,
  MessageUpdatedPayload,
} from '@/types/inbox'

type ConversationRealtimeRow = Database['public']['Tables']['conversations']['Row']
const INVALIDATE_DEBOUNCE_MS = 420
const MESSAGE_INVALIDATE_DEBOUNCE_MS = 520

function getConversationActivityTime(conversation: ConversationWithContact): number {
  return Math.max(
    conversation.last_inbound_at ? new Date(conversation.last_inbound_at).getTime() : 0,
    conversation.last_outbound_at ? new Date(conversation.last_outbound_at).getTime() : 0,
    conversation.last_message?.[0]?.created_at
      ? new Date(conversation.last_message[0].created_at).getTime()
      : 0
  )
}

function sortConversationList(conversations: ConversationWithContact[]): ConversationWithContact[] {
  return [...conversations].sort((left, right) => {
    if (left.is_pinned === true || right.is_pinned === true) {
      if (left.is_pinned !== right.is_pinned) {
        return left.is_pinned ? -1 : 1
      }
    }

    return getConversationActivityTime(right) - getConversationActivityTime(left)
  })
}

function moveConversationToFront(
  conversations: ConversationWithContact[],
  matchesConversation: (conversation: ConversationWithContact) => boolean,
  updater: (conversation: ConversationWithContact) => ConversationWithContact | null
): ConversationWithContact[] {
  const next: ConversationWithContact[] = []
  let updatedConversation: ConversationWithContact | null = null
  let didChange = false

  for (const conversation of conversations) {
    if (!matchesConversation(conversation)) {
      next.push(conversation)
      continue
    }

    updatedConversation = updater(conversation)
    didChange = true
  }

  if (!didChange) {
    return conversations
  }

  return updatedConversation ? [updatedConversation, ...next] : next
}

function isBroadcastPayloadForConversation(
  conversation: ConversationWithContact,
  payload: InboxBroadcastPayload
): boolean {
  if (
    payload.support_account_id &&
    conversation.support_account_id &&
    payload.support_account_id !== conversation.support_account_id
  ) {
    return false
  }

  if (conversation.id === payload.conversation_id) {
    return true
  }

  // Shared group conversations can be broadcast to multiple squad channels using the
  // sender's conversation id. Match by canonical group phone so every squad list updates.
  const payloadContactPhone = payload.contact_phone ?? payload.contact_name
  if (!isGroupPhone(conversation.contact?.phone) || !isGroupPhone(payloadContactPhone)) {
    return false
  }

  return (
    normalizeGroupPhone(conversation.contact?.phone).toLowerCase() ===
    normalizeGroupPhone(payloadContactPhone).toLowerCase()
  )
}

function isBroadcastConversationCachedForUser(
  queryClient: ReturnType<typeof useQueryClient>,
  userId: string,
  supportAccountId: string,
  payload: InboxBroadcastPayload
): boolean {
  const cachedLists = queryClient.getQueriesData<ConversationWithContact[]>({
    predicate: (query) =>
      Array.isArray(query.queryKey) &&
      ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
      query.queryKey[1] === userId &&
      query.queryKey[2] === supportAccountId,
  })

  return cachedLists.some(([, conversations]) =>
    Boolean(conversations?.some((conversation) => isBroadcastPayloadForConversation(conversation, payload)))
  )
}

function getCachedConversationForUser(
  queryClient: ReturnType<typeof useQueryClient>,
  userId: string,
  supportAccountId: string,
  conversationId: string
): ConversationWithContact | null {
  const cachedConversations = queryClient.getQueriesData<ConversationWithContact | null>({
    predicate: (query) =>
      Array.isArray(query.queryKey) &&
      query.queryKey[0] === 'conversation' &&
      query.queryKey[1] === userId &&
      query.queryKey[2] === supportAccountId &&
      query.queryKey[query.queryKey.length - 1] === conversationId,
  })

  for (const [, conversation] of cachedConversations) {
    if (conversation?.id === conversationId) {
      return conversation
    }
  }

  return null
}

function mergeBroadcastIntoConversation(
  conversation: ConversationWithContact,
  payload: InboxBroadcastPayload,
  activeConversationId: string | null
): ConversationWithContact {
  if (!isBroadcastPayloadForConversation(conversation, payload)) {
    return conversation
  }

  const nextUnreadCount =
    conversation.id === activeConversationId || payload.conversation_id === activeConversationId
      ? 0
      : payload.direction === 'inbound'
        ? Math.max(conversation.unread_count, 0) + 1
        : conversation.unread_count

  return {
    ...conversation,
    unread_count: nextUnreadCount,
    last_inbound_at:
      payload.direction === 'inbound' ? payload.created_at : conversation.last_inbound_at,
    last_outbound_at:
      payload.direction === 'outbound' ? payload.created_at : conversation.last_outbound_at,
    last_message: [
      {
        body: payload.body,
        created_at: payload.created_at,
        direction: payload.direction,
        sender_name: payload.sender_name,
        external_id: payload.external_id,
        media_type: payload.media_type,
        media_url: payload.media_url,
      },
    ],
  }
}

function mergeUpdatedMessageIntoConversation(
  conversation: ConversationWithContact,
  payload: MessageUpdatedPayload
): ConversationWithContact {
  if (conversation.id !== payload.conversation_id) {
    return conversation
  }

  const lastMessage = conversation.last_message?.[0]
  if (!lastMessage) {
    return conversation
  }

  const matchesLastMessage =
    (lastMessage.external_id &&
      payload.external_id &&
      lastMessage.external_id === payload.external_id) ||
    lastMessage.created_at === payload.created_at

  if (!matchesLastMessage) {
    return conversation
  }

  return {
    ...conversation,
    last_message: [
      {
        ...lastMessage,
        body: payload.body,
        direction: payload.direction,
        sender_name: payload.sender_name,
        external_id: payload.external_id,
        media_type: payload.media_type,
        media_url: payload.media_url,
        edited_at: payload.edited_at,
        edited_by: payload.edited_by,
        edit_count: payload.edit_count,
        deleted_at: payload.deleted_at,
        deleted_by: payload.deleted_by,
        deleted_scope: payload.deleted_scope,
      },
    ],
  }
}

function mergeConversationRowUpdate(
  conversation: ConversationWithContact,
  update: ConversationRealtimeRow,
  activeConversationId: string | null
): ConversationWithContact | null {
  if (conversation.id !== update.id) {
    return conversation
  }

  if (update.status !== 'open') {
    return null
  }

  return {
    ...conversation,
    status: update.status,
    squad_id: update.squad_id,
    assigned_user_id: update.assigned_user_id,
    assigned_profile:
      conversation.assigned_user_id === update.assigned_user_id
        ? conversation.assigned_profile
        : null,
    last_inbound_at: update.last_inbound_at,
    last_outbound_at: update.last_outbound_at,
    unread_count: update.id === activeConversationId ? 0 : update.unread_count,
  }
}

function applyConversationRowUpdate(
  conversations: ConversationWithContact[],
  update: ConversationRealtimeRow,
  activeConversationId: string | null
): ConversationWithContact[] {
  let shouldResort = false

  const next = conversations
    .map((conversation) => {
      if (conversation.id !== update.id) {
        return conversation
      }

      shouldResort =
        conversation.last_inbound_at !== update.last_inbound_at ||
        conversation.last_outbound_at !== update.last_outbound_at

      return mergeConversationRowUpdate(conversation, update, activeConversationId)
    })
    .filter((conversation): conversation is ConversationWithContact => Boolean(conversation))

  return shouldResort ? sortConversationList(next) : next
}

export function useConversationRealtime(
  userId: string,
  squadIds: string[],
  supportAccountId: string
) {
  const queryClient = useQueryClient()
  const playIncomingMessageSound = useIncomingMessageSound()
  const squadIdsKey = useMemo(
    () => Array.from(new Set(squadIds)).sort().join(','),
    [squadIds]
  )
  const stableSquadIds = useMemo(
    () => (squadIdsKey ? squadIdsKey.split(',') : []),
    [squadIdsKey]
  )

  useEffect(() => {
    if (stableSquadIds.length === 0) {
      useInboxStore.getState().setRealtimeStatus('idle')
      return
    }

    const supabase = createClient()
    let isDisposed = false
    let invalidateTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    const messageInvalidateTimers = new Map<string, ReturnType<typeof globalThis.setTimeout>>()
    const subscribedChannels = new Set<string>()
    const degradedChannels = new Set<string>()

    const publishRealtimeStatus = () => {
      if (isDisposed) {
        return
      }

      const { setRealtimeStatus } = useInboxStore.getState()

      if (degradedChannels.size > 0) {
        setRealtimeStatus('degraded')
        return
      }

      if (subscribedChannels.size >= stableSquadIds.length) {
        setRealtimeStatus('connected')
        return
      }

      setRealtimeStatus('connecting')
    }

    useInboxStore.getState().setRealtimeStatus('connecting')

    const scheduleConversationInvalidation = () => {
      if (invalidateTimer) {
        globalThis.clearTimeout(invalidateTimer)
      }

      invalidateTimer = globalThis.setTimeout(() => {
        invalidateTimer = null
        void queryClient.invalidateQueries({
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
            query.queryKey[1] === userId &&
            query.queryKey[2] === supportAccountId,
        })
      }, INVALIDATE_DEBOUNCE_MS)
    }

    const scheduleMessageInvalidation = (conversationId: string) => {
      const currentTimer = messageInvalidateTimers.get(conversationId)
      if (currentTimer) {
        globalThis.clearTimeout(currentTimer)
      }

      const nextTimer = globalThis.setTimeout(() => {
        messageInvalidateTimers.delete(conversationId)
        void queryClient.invalidateQueries({
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            query.queryKey[0] === 'messages' &&
            query.queryKey[1] === userId &&
            query.queryKey[query.queryKey.length - 1] === conversationId,
        })
      }, MESSAGE_INVALIDATE_DEBOUNCE_MS)

      messageInvalidateTimers.set(conversationId, nextTimer)
    }

    const updateConversationLists = (
      updater: (conversations: ConversationWithContact[]) => ConversationWithContact[]
    ) => {
      queryClient.setQueriesData<ConversationWithContact[]>(
        {
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
            query.queryKey[1] === userId &&
            query.queryKey[2] === supportAccountId,
        },
        (current) => (current ? updater(current) : current)
      )
    }

    const updateSingleConversation = (
      conversationId: string,
      updater: (conversation: ConversationWithContact | null) => ConversationWithContact | null
    ) => {
      queryClient.setQueriesData<ConversationWithContact | null>(
        {
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            query.queryKey[0] === 'conversation' &&
            query.queryKey[1] === userId &&
            query.queryKey[2] === supportAccountId &&
            query.queryKey[query.queryKey.length - 1] === conversationId,
        },
        (current) => updater(current ?? null)
      )
    }

    const syncUnreadFromConversation = (conversation: ConversationRealtimeRow) => {
      const { activeConversationId, setUnreadCount } = useInboxStore.getState()

      if (conversation.id === activeConversationId) {
        setUnreadCount(conversation.id, 0)
        return
      }

      setUnreadCount(conversation.id, conversation.unread_count)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleConversationInvalidation()
      }
    }

    const handleOnline = () => {
      scheduleConversationInvalidation()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)

    const channels = stableSquadIds.map((squadId) =>
      supabase
        .channel(`squad:${squadId}`)
        .on<InboxBroadcastPayload>(
          'broadcast',
          { event: 'new_message' },
          ({ payload }) => {
            const {
              activeConversationId,
              incrementUnread,
            } = useInboxStore.getState()

            if (shouldPlayIncomingMessageSound(payload, supportAccountId)) {
              const cachedLists = queryClient.getQueriesData<ConversationWithContact[]>({
                predicate: (query) =>
                  Array.isArray(query.queryKey) &&
                  ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
                  query.queryKey[1] === userId &&
                  query.queryKey[2] === supportAccountId,
              })
              const mutedConversation = cachedLists.some(([, conversations]) =>
                Boolean(
                  conversations?.some(
                    (conversation) =>
                      conversation.is_muted === true &&
                      isBroadcastPayloadForConversation(conversation, payload)
                  )
                )
              )

              if (!mutedConversation) {
                playIncomingMessageSound(getIncomingMessageSoundKey(payload))
              }
            }

            const isCachedConversation = isBroadcastConversationCachedForUser(
              queryClient,
              userId,
              supportAccountId,
              payload
            )

            if (!isCachedConversation) {
              scheduleConversationInvalidation()
            }

            if (activeConversationId) {
              const activeConversation = getCachedConversationForUser(
                queryClient,
                userId,
                supportAccountId,
                activeConversationId
              )
              const payloadMatchesActiveConversation =
                payload.conversation_id === activeConversationId ||
                Boolean(
                  activeConversation &&
                    isBroadcastPayloadForConversation(activeConversation, payload)
                )

              if (payloadMatchesActiveConversation) {
                scheduleMessageInvalidation(activeConversationId)
              }
            }

            updateConversationLists((conversations) =>
              sortConversationList(
                moveConversationToFront(
                  conversations,
                  (conversation) => isBroadcastPayloadForConversation(conversation, payload),
                  (conversation) =>
                    mergeBroadcastIntoConversation(conversation, payload, activeConversationId)
                )
              )
            )
            queryClient.setQueriesData<ConversationWithContact | null>(
              {
                predicate: (query) =>
                  Array.isArray(query.queryKey) &&
                  query.queryKey[0] === 'conversation' &&
                  query.queryKey[1] === userId &&
                  query.queryKey[2] === supportAccountId,
              },
              (conversation) =>
                conversation && isBroadcastPayloadForConversation(conversation, payload)
                  ? mergeBroadcastIntoConversation(conversation, payload, activeConversationId)
                  : conversation
            )

            if (
              payload.direction === 'inbound' &&
              payload.conversation_id !== activeConversationId
            ) {
              incrementUnread(payload.conversation_id)
            }
          }
        )
        .on<ConversationTransferredPayload>(
          'broadcast',
          { event: 'conversation_transferred' },
          ({ payload }) => {
            scheduleConversationInvalidation()
            void queryClient.invalidateQueries({
              predicate: (query) =>
                Array.isArray(query.queryKey) &&
                query.queryKey[0] === 'conversation' &&
                query.queryKey[1] === userId &&
                query.queryKey[2] === supportAccountId &&
                query.queryKey[query.queryKey.length - 1] === payload.conversation_id,
            })
          }
        )
        .on<MessageDeletedPayload>(
          'broadcast',
          { event: 'message_deleted' },
          ({ payload }) => {
            useInboxStore
              .getState()
              .removeThreadLocalMessage(payload.conversation_id, payload.message_id)
            scheduleConversationInvalidation()
            scheduleMessageInvalidation(payload.conversation_id)
          }
        )
        .on<MessageUpdatedPayload>(
          'broadcast',
          { event: 'message_updated' },
          ({ payload }) => {
            updateConversationLists((conversations) =>
              conversations.map((conversation) =>
                mergeUpdatedMessageIntoConversation(conversation, payload)
              )
            )
            updateSingleConversation(payload.conversation_id, (conversation) =>
              conversation ? mergeUpdatedMessageIntoConversation(conversation, payload) : conversation
            )
            scheduleMessageInvalidation(payload.conversation_id)
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
          table: 'conversations',
          filter: `squad_id=eq.${squadId}`,
        },
        () => {
            scheduleConversationInvalidation()
        }
        )
        .on(
          'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `squad_id=eq.${squadId}`,
        },
        (payload: RealtimePostgresChangesPayload<ConversationRealtimeRow>) => {
          const { activeConversationId } = useInboxStore.getState()
          const nextConversation = payload.new as ConversationRealtimeRow
          if (!nextConversation?.id) return

          const previousConversation = payload.old as Partial<ConversationRealtimeRow> | null
          if (
            previousConversation &&
            'assigned_user_id' in previousConversation &&
            previousConversation.assigned_user_id !== nextConversation.assigned_user_id
          ) {
            scheduleConversationInvalidation()
          }

          updateConversationLists((conversations) =>
            applyConversationRowUpdate(conversations, nextConversation, activeConversationId)
          )
            updateSingleConversation(nextConversation.id, (conversation) =>
              conversation
                ? mergeConversationRowUpdate(conversation, nextConversation, activeConversationId)
                : conversation
            )

          syncUnreadFromConversation(nextConversation)

          if (nextConversation.id === activeConversationId) {
            scheduleMessageInvalidation(nextConversation.id)
          }
        }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            const wasDegraded = degradedChannels.delete(squadId)
            subscribedChannels.add(squadId)
            publishRealtimeStatus()
            if (wasDegraded) {
              scheduleConversationInvalidation()
            }
          }

          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (!isDisposed) {
              degradedChannels.add(squadId)
              subscribedChannels.delete(squadId)
              publishRealtimeStatus()
            }
            scheduleConversationInvalidation()
            const { activeConversationId } = useInboxStore.getState()
            if (activeConversationId) {
              scheduleMessageInvalidation(activeConversationId)
            }
          }
        })
    )

    return () => {
      isDisposed = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
      if (invalidateTimer) {
        globalThis.clearTimeout(invalidateTimer)
      }
      messageInvalidateTimers.forEach((timer) => globalThis.clearTimeout(timer))
      channels.forEach((channel) => supabase.removeChannel(channel))
      useInboxStore.getState().setRealtimeStatus('idle')
    }
  }, [playIncomingMessageSound, queryClient, stableSquadIds, supportAccountId, userId])
}
