'use client'

import { useEffect, useEffectEvent } from 'react'
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { useInboxStore } from '@/lib/inbox/store'
import { createClient } from '@/lib/supabase/client'
import type {
  InboxBroadcastPayload,
  MessageDeletedPayload,
  MessageRow,
  MessageUpdatedPayload,
} from '@/types/inbox'
import {
  getIncomingMessageSoundKey,
  useIncomingMessageSound,
} from './useNotificationSound'

const RESYNC_THROTTLE_MS = 2500
const ACTIVE_THREAD_REFRESH_CONNECTED_MS = 30000
const ACTIVE_THREAD_REFRESH_FALLBACK_MS = 6000

export function useMessageRealtime(
  conversationId: string | null,
  squadId: string | null,
  onMessage?: () => void,
  onResync?: () => void,
  resyncOnSiblingGroupMessage = false
) {
  const notifyMessage = useEffectEvent(() => {
    onMessage?.()
  })
  const requestResync = useEffectEvent(() => {
    onResync?.()
  })
  const playIncomingMessageSound = useIncomingMessageSound()

  const mergeIntoStore = useEffectEvent((message: MessageRow, shouldNotifyParent = false) => {
    if (!conversationId) {
      return
    }

    const state = useInboxStore.getState()
    state.upsertThreadLocalMessage(conversationId, message)

    if (shouldNotifyParent) {
      notifyMessage()
    }
  })

  useEffect(() => {
    if (!conversationId || !squadId) return

    const supabase = createClient()
    let hasSubscribedOnce = false
    let isDisposed = false
    let activeThreadRefreshTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let resyncTimer: ReturnType<typeof globalThis.setTimeout> | null = null
    let lastResyncAt = 0

    const scheduleResync = () => {
      if (isDisposed) {
        return
      }

      const now = Date.now()
      const remaining = RESYNC_THROTTLE_MS - (now - lastResyncAt)

      if (remaining <= 0) {
        lastResyncAt = now
        requestResync()
        return
      }

      if (resyncTimer) {
        return
      }

      resyncTimer = globalThis.setTimeout(() => {
        resyncTimer = null
        lastResyncAt = Date.now()
        requestResync()
      }, remaining)
    }

    const getActiveThreadRefreshDelay = () =>
      useInboxStore.getState().realtimeStatus === 'connected'
        ? ACTIVE_THREAD_REFRESH_CONNECTED_MS
        : ACTIVE_THREAD_REFRESH_FALLBACK_MS

    const clearActiveThreadRefresh = () => {
      if (!activeThreadRefreshTimer) {
        return
      }

      globalThis.clearTimeout(activeThreadRefreshTimer)
      activeThreadRefreshTimer = null
    }

    const scheduleActiveThreadRefresh = () => {
      if (isDisposed || activeThreadRefreshTimer) {
        return
      }

      activeThreadRefreshTimer = globalThis.setTimeout(() => {
        activeThreadRefreshTimer = null

        if (document.visibilityState === 'visible' && navigator.onLine) {
          scheduleResync()
        }

        scheduleActiveThreadRefresh()
      }, getActiveThreadRefreshDelay())
    }

    const channel = supabase
      .channel(`squad:${squadId}`)
      .on<InboxBroadcastPayload>(
        'broadcast',
        { event: 'new_message' },
        ({ payload }) => {
          if (payload.conversation_id !== conversationId) {
            if (resyncOnSiblingGroupMessage) {
              scheduleResync()
            }
            return
          }

          if (payload.direction === 'inbound') {
            playIncomingMessageSound(getIncomingMessageSoundKey(payload))
          }

          mergeIntoStore(
            {
              id: payload.message_id,
              conversation_id: payload.conversation_id,
              body: payload.body,
              direction: payload.direction,
              status: payload.status,
              sender_name: payload.sender_name,
              external_id: payload.external_id,
              created_at: payload.created_at,
              body_tsv: null,
              media_type: payload.media_type,
              media_url: payload.media_url,
              edited_at: payload.edited_at ?? null,
              edited_by: payload.edited_by ?? null,
              original_body: payload.original_body ?? null,
              edit_count: payload.edit_count ?? 0,
              deleted_at: payload.deleted_at ?? null,
              deleted_by: payload.deleted_by ?? null,
              deleted_scope: payload.deleted_scope ?? null,
            },
            true
          )
        }
      )
      .on<MessageUpdatedPayload>(
        'broadcast',
        { event: 'message_updated' },
        ({ payload }) => {
          if (payload.conversation_id !== conversationId) return

          mergeIntoStore({
            id: payload.message_id,
            conversation_id: payload.conversation_id,
            body: payload.body,
            direction: payload.direction,
            status: payload.status,
            sender_name: payload.sender_name,
            external_id: payload.external_id,
            created_at: payload.created_at,
            body_tsv: null,
            media_type: payload.media_type,
            media_url: payload.media_url,
            support_account_id: payload.support_account_id ?? undefined,
            edited_at: payload.edited_at,
            edited_by: payload.edited_by,
            original_body: payload.original_body,
            edit_count: payload.edit_count,
            deleted_at: payload.deleted_at,
            deleted_by: payload.deleted_by,
            deleted_scope: payload.deleted_scope,
          })
        }
      )
      .on<MessageDeletedPayload>(
        'broadcast',
        { event: 'message_deleted' },
        ({ payload }) => {
          if (payload.conversation_id !== conversationId) return

          useInboxStore.getState().removeThreadLocalMessage(conversationId, payload.message_id)
          scheduleResync()
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload: RealtimePostgresChangesPayload<MessageRow>) => {
          const nextMessage = payload.new as MessageRow
          if (!nextMessage?.id) return
          if (nextMessage.direction === 'inbound') {
            playIncomingMessageSound(getIncomingMessageSoundKey(nextMessage))
          }
          mergeIntoStore(nextMessage, true)
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload: RealtimePostgresChangesPayload<MessageRow>) => {
          const nextMessage = payload.new as MessageRow
          if (!nextMessage?.id) return
          mergeIntoStore(nextMessage)
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribedOnce) {
            scheduleResync()
          } else {
            hasSubscribedOnce = true
            scheduleResync()
          }
        }

        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleResync()
        }
      })

    const unsubscribeRealtimeStatus = useInboxStore.subscribe((state, previousState) => {
      if (state.realtimeStatus === previousState.realtimeStatus) {
        return
      }

      clearActiveThreadRefresh()

      if (state.realtimeStatus !== 'connected') {
        scheduleResync()
      }

      scheduleActiveThreadRefresh()
    })

    scheduleActiveThreadRefresh()

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleResync()
      }
    }

    const handleOnline = () => {
      scheduleResync()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)

    return () => {
      isDisposed = true
      unsubscribeRealtimeStatus()
      if (resyncTimer) {
        globalThis.clearTimeout(resyncTimer)
      }
      clearActiveThreadRefresh()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
      supabase.removeChannel(channel)
    }
  }, [conversationId, playIncomingMessageSound, resyncOnSiblingGroupMessage, squadId])
}
