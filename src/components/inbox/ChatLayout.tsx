'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { canUseAgentInboxApi, type AppRole } from '@/lib/auth/roles'
import { useInboxStore, type InboxQuickFilter } from '@/lib/inbox/store'
import { ASSIGNEE_FILTER_ALL } from '@/lib/inbox/assignee-filter'
import { createClient } from '@/lib/supabase/client'
import { fetchAgentConversationById, fetchConversationById } from '@/lib/inbox/queries'
import { ConversationList } from './ConversationList'
import { ChatWindow } from './ChatWindow'
import type { ConversationWithContact } from '@/types/inbox'

interface ChatLayoutProps {
  userId: string
  userEmail?: string | null
  userRole: AppRole
  currentUserDisplayName?: string | null
  initialSquadFilter?: string
  initialQuickFilter?: InboxQuickFilter
  initialConversationId?: string
  initialSupportAccountId?: string
}

export function ChatLayout({
  userId,
  userEmail = null,
  userRole,
  currentUserDisplayName = null,
  initialSquadFilter,
  initialQuickFilter,
  initialConversationId,
  initialSupportAccountId,
}: ChatLayoutProps) {
  const activeConversationId = useInboxStore((state) => state.activeConversationId)
  const inboxScope = useInboxStore((state) => state.inboxScope)
  const supportAccountId = useInboxStore((state) => state.supportAccountId)
  const setActiveConversation = useInboxStore((state) => state.setActiveConversation)
  const setSupportAccountId = useInboxStore((state) => state.setSupportAccountId)
  const setSquadFilter = useInboxStore((state) => state.setSquadFilter)
  const setInboxScope = useInboxStore((state) => state.setInboxScope)
  const setQuickFilter = useInboxStore((state) => state.setQuickFilter)
  const setAssigneeFilter = useInboxStore((state) => state.setAssigneeFilter)
  const appliedDeepLinkRef = useRef<string | null>(null)
  const queryClient = useQueryClient()
  const supabase = useMemo(() => createClient(), [])
  const isSupervisor = userRole === 'supervisor'
  const usesAgentInboxApi = canUseAgentInboxApi(userRole)
  const conversationCacheStaleMs = 20 * 1000

  useEffect(() => {
    if (!initialSupportAccountId) {
      return
    }

    setSupportAccountId(initialSupportAccountId)
  }, [initialSupportAccountId, setSupportAccountId])

  useEffect(() => {
    const deepLinkKey = [
      userId,
      initialSquadFilter ?? '',
      initialQuickFilter ?? '',
      initialConversationId ?? '',
      initialSupportAccountId ?? '',
    ].join('::')

    if (appliedDeepLinkRef.current === deepLinkKey) {
      return
    }

    appliedDeepLinkRef.current = deepLinkKey

    if (initialSquadFilter) {
      setSquadFilter(initialSquadFilter)
    }

    if (initialQuickFilter) {
      setQuickFilter(initialQuickFilter)
      setAssigneeFilter(initialQuickFilter === 'mine' ? userId : ASSIGNEE_FILTER_ALL)

      if (isSupervisor && (initialQuickFilter === 'all' || initialQuickFilter === 'groups' || initialQuickFilter === 'mine')) {
        setInboxScope('ALL')
      }
    }

    if (initialConversationId) {
      setActiveConversation(initialConversationId)
    }
  }, [
    initialConversationId,
    initialQuickFilter,
    initialSquadFilter,
    initialSupportAccountId,
    setActiveConversation,
    setAssigneeFilter,
    setInboxScope,
    setQuickFilter,
    setSquadFilter,
    setSupportAccountId,
    isSupervisor,
    userId,
  ])

  const {
    data: activeConversation = null,
    isFetchedAfterMount,
    isFetching,
  } = useQuery({
    queryKey: ['conversation', userId, supportAccountId, inboxScope, activeConversationId],
    queryFn: () =>
      usesAgentInboxApi
        ? fetchAgentConversationById(activeConversationId!, isSupervisor ? inboxScope : 'ALL', supportAccountId)
        : fetchConversationById(supabase, activeConversationId!, supportAccountId),
    enabled: Boolean(activeConversationId),
    initialData: () => {
      if (!activeConversationId) {
        return null
      }

      const cachedLists = queryClient.getQueriesData<ConversationWithContact[]>({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
          query.queryKey[1] === userId,
      })

      for (const [, conversations] of cachedLists) {
        const match = conversations?.find((conversation) => conversation.id === activeConversationId)
        if (match) {
          return match
        }
      }

      return null
    },
    staleTime: conversationCacheStaleMs,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (!activeConversationId || isFetching || !isFetchedAfterMount || activeConversation) {
      return
    }

    setActiveConversation(null)
  }, [activeConversation, activeConversationId, isFetchedAfterMount, isFetching, setActiveConversation])

  return (
    <div
      className={`inbox-layout ${activeConversation ? 'chat-layout--has-active' : 'chat-layout--no-active'}`}
    >
      <section className="conv-panel">
        <ConversationList userId={userId} userEmail={userEmail} userRole={userRole} />
      </section>

      <section className="chat-panel">
        <ChatWindow
          userId={userId}
          conversation={activeConversation}
          userRole={userRole}
          currentUserDisplayName={currentUserDisplayName}
        />
      </section>
    </div>
  )
}
