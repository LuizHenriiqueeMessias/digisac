'use client'

import { useState, useCallback, useEffect, useMemo, useRef, useTransition } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, ChevronDown, ChevronUp, MoreVertical, RefreshCw } from 'lucide-react'
import { ElevaxLogo } from '@/components/brand/ElevaxLogo'
import { canUseAgentInboxApi, type AppRole } from '@/lib/auth/roles'
import { useInboxStore, type InboxQuickFilter } from '@/lib/inbox/store'
import {
  ASSIGNEE_FILTER_ALL,
  ASSIGNEE_FILTER_UNASSIGNED,
  filterConversationsByAssignee,
  normalizeAssigneeFilter,
  resolveEffectiveAssigneeFilter,
} from '@/lib/inbox/assignee-filter'
import { resolveConversationQueryInboxScope } from '@/lib/inbox/scope'
import {
  buildInternalLateAlertSnapshot,
} from '@/lib/inbox/internal-late-alert'
import {
  getWaitingElapsedMinutes,
  sortInboxConversations,
} from '@/lib/inbox/conversation-priority'
import { sortConversationsByActivity } from '@/lib/inbox/conversation-search'
import { shouldReuseConversationPlaceholderData } from '@/lib/inbox/conversation-placeholder'
import { createClient } from '@/lib/supabase/client'
import {
  getStoredSupportAccountId,
  getSupportScopedSquads,
} from '@/lib/support-accounts'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'
import {
  fetchAgentConversations,
  fetchConversations,
  fetchInboxAssignees,
  fetchManagedUserSquads,
  fetchUserSquads,
  resetUnreadCount,
  searchConversations,
} from '@/lib/inbox/queries'
import {
  completeAvatarSync,
  markAvatarSyncQueued,
  shouldQueueAvatarSync,
} from '@/lib/inbox/avatar-sync'
import { getSafeAvatarUrl, isGroupPhone, isOpaqueGroupIdentifier } from '@/lib/group-utils'
import { useConversationRealtime } from './hooks/useConversationRealtime'
import { ConversationItem } from './ConversationItem'
import type { ConversationSettingsPatch } from './ConversationActionsMenu'
import { NewPrivateConversationDialog } from './NewPrivateConversationDialog'
import { AssigneeFilter } from './AssigneeFilter'
import { SquadFilter } from './SquadFilter'
import { SearchBar } from './SearchBar'
import type { ConversationWithContact } from '@/types/inbox'

interface ConversationListProps {
  userId: string
  userEmail?: string | null
  userRole: AppRole
}

type SyncedContact = {
  phone: string
  name: string | null
  avatar_url: string | null
  support_account_id?: string | null
}

type ContactSyncRequest = {
  phone: string
  supportAccountId: string | null
}

type IdleHandle = number
const INITIAL_FETCH_COUNT = 80
const FETCH_CHUNK_SIZE = 80
const MAX_FETCH_COUNT = 1000
const AVATAR_SYNC_SCAN_LIMIT = 8
const CONVERSATION_REFRESH_CONNECTED_MS = 60000
const CONVERSATION_REFRESH_FALLBACK_MS = 12000
const REALTIME_BOOT_DELAY_MS = 1200
const CONVERSATION_CACHE_GC_MS = 15 * 60 * 1000

function formatWaitMinutes(minutes: number | null): string {
  if (!minutes || minutes < 60) {
    return `${minutes ?? 0} min`
  }

  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60

  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}min` : `${hours}h`
}

function updateUnreadCountInCache(
  current: ConversationWithContact[] | undefined,
  conversationId: string
): ConversationWithContact[] | undefined {
  if (!current) {
    return current
  }

  let didChange = false

  const next = current.map((conversation) => {
    if (conversation.id !== conversationId || conversation.unread_count === 0) {
      return conversation
    }

    didChange = true
    return { ...conversation, unread_count: 0 }
  })

  return didChange ? next : current
}

function patchConversationContacts(
  current: ConversationWithContact[] | undefined,
  contactsByKey: Map<string, SyncedContact>
): ConversationWithContact[] | undefined {
  if (!current || contactsByKey.size === 0) {
    return current
  }

  let didChange = false

  const next = current.map((conversation) => {
    if (!conversation.contact) {
      return conversation
    }

    const syncedContact = contactsByKey.get(
      getContactSyncKey(conversation.contact.phone, conversation.support_account_id ?? null)
    )
    if (!syncedContact) {
      return conversation
    }

    didChange = true
    return {
      ...conversation,
      contact: {
        ...conversation.contact,
        name: syncedContact.name ?? conversation.contact.name,
        avatar_url: syncedContact.avatar_url,
      },
    }
  })

  return didChange ? next : current
}

function patchConversationSettingsInCache(
  current: ConversationWithContact[] | undefined,
  conversationId: string,
  patch: ConversationSettingsPatch
): ConversationWithContact[] | undefined {
  if (!current) {
    return current
  }

  let didChange = false
  const next = current.map((conversation) => {
    if (conversation.id !== conversationId) {
      return conversation
    }

    didChange = true
    return {
      ...conversation,
      ...patch,
    }
  })

  return didChange ? sortConversationsByActivity(next) : current
}

function patchSingleConversationSettings(
  current: ConversationWithContact | null | undefined,
  conversationId: string,
  patch: ConversationSettingsPatch
): ConversationWithContact | null | undefined {
  if (!current || current.id !== conversationId) {
    return current
  }

  return {
    ...current,
    ...patch,
  }
}

function getContactSyncKey(phone: string, supportAccountId: string | null | undefined): string {
  return `${supportAccountId ?? 'default'}:${phone}`
}

function dedupeContactSyncRequests(requests: ContactSyncRequest[]): ContactSyncRequest[] {
  const byKey = new Map<string, ContactSyncRequest>()

  for (const request of requests) {
    byKey.set(getContactSyncKey(request.phone, request.supportAccountId), request)
  }

  return Array.from(byKey.values())
}

export function ConversationList({ userId, userEmail = null, userRole }: ConversationListProps) {
  const [searchState, setSearchState] = useState(() => ({ ownerId: userId, term: '' }))
  const [fetchState, setFetchState] = useState(() => ({ key: '', extra: 0 }))
  const [realtimeViewKey, setRealtimeViewKey] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(() => Date.now())
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(false)
  const [, startSearchTransition] = useTransition()
  const previousUserId = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const activeConversationId = useInboxStore((state) => state.activeConversationId)
  const inboxScope = useInboxStore((state) => state.inboxScope)
  const quickFilter = useInboxStore((state) => state.quickFilter)
  const squadFilter = useInboxStore((state) => state.squadFilter)
  const supportAccountId = useInboxStore((state) => state.supportAccountId)
  const assigneeFilter = useInboxStore((state) => state.assigneeFilter)
  const realtimeStatus = useInboxStore((state) => state.realtimeStatus)
  const setActiveConversation = useInboxStore((state) => state.setActiveConversation)
  const setSquadFilter = useInboxStore((state) => state.setSquadFilter)
  const setSupportAccountId = useInboxStore((state) => state.setSupportAccountId)
  const setInboxScope = useInboxStore((state) => state.setInboxScope)
  const setQuickFilter = useInboxStore((state) => state.setQuickFilter)
  const setAssigneeFilter = useInboxStore((state) => state.setAssigneeFilter)
  const setConversationStats = useInboxStore((state) => state.setConversationStats)
  const clearUnread = useInboxStore((state) => state.clearUnread)
  const resetSessionState = useInboxStore((state) => state.resetSessionState)
  const queryClient = useQueryClient()

  const supabase = useMemo(() => createClient(), [])

  const isSupervisor = userRole === 'supervisor'
  const isAdmin = userRole === 'admin'
  const canViewAllSquads = isAdmin || userRole === 'supervisor'
  const usesAgentInboxApi = canUseAgentInboxApi(userRole)
  const searchTerm = searchState.ownerId === userId ? searchState.term : ''
  const GROUP_SYNC_TTL_MS = 30 * 60 * 1000
  const CONTACT_SYNC_TTL_MS = 30 * 60 * 1000
  const GROUP_SYNC_BATCH_SIZE = 4
  const CONTACT_SYNC_BATCH_SIZE = 3
  const AVATAR_SYNC_DELAY_MS = 3200

  useEffect(() => {
    const storedSupportAccountId = getStoredSupportAccountId()

    if (storedSupportAccountId === supportAccountId) {
      return
    }

    setSupportAccountId(storedSupportAccountId)
  }, [setSupportAccountId, supportAccountId])

  const { data: squads = [], isLoading: isSquadsLoading } = useQuery({
    queryKey: ['user-squads', userId],
    queryFn: () => fetchUserSquads(supabase, userId, canViewAllSquads),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const { data: managedSquads = [], isLoading: isManagedSquadsLoading } = useQuery({
    queryKey: ['managed-squads', userId, userEmail],
    queryFn: () => fetchManagedUserSquads(supabase, userId, userEmail),
    enabled: isSupervisor,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const visibleSquads = isSupervisor && inboxScope === 'OWN' ? managedSquads : squads
  const supportScopedSquadsByAccount = useMemo(
    () => [
      {
        id: DEFAULT_SUPPORT_ACCOUNT_ID,
        squads: getSupportScopedSquads(visibleSquads, DEFAULT_SUPPORT_ACCOUNT_ID),
      },
      {
        id: TIKTOK_SUPPORT_ACCOUNT_ID,
        squads: getSupportScopedSquads(visibleSquads, TIKTOK_SUPPORT_ACCOUNT_ID),
      },
      {
        id: ADSCALE_SUPPORT_ACCOUNT_ID,
        squads: getSupportScopedSquads(visibleSquads, ADSCALE_SUPPORT_ACCOUNT_ID),
      },
    ],
    [visibleSquads]
  )
  const filterableSquads = useMemo(
    () => getSupportScopedSquads(visibleSquads, supportAccountId),
    [supportAccountId, visibleSquads]
  )
  const areVisibleSquadsLoading = isSupervisor && inboxScope === 'OWN'
    ? isManagedSquadsLoading
    : isSquadsLoading
  const privateConversationSquads = useMemo(
    () => (isSupervisor ? managedSquads : squads),
    [isSupervisor, managedSquads, squads]
  )

  useEffect(() => {
    if (canViewAllSquads || areVisibleSquadsLoading || visibleSquads.length === 0) {
      return
    }

    if (filterableSquads.length > 0) {
      return
    }

    const availableSupportScopes = supportScopedSquadsByAccount.filter(
      (scope) => scope.squads.length > 0
    )

    if (availableSupportScopes.length !== 1) {
      return
    }

    const inferredSupportAccountId = availableSupportScopes[0].id

    if (inferredSupportAccountId !== supportAccountId) {
      setSupportAccountId(inferredSupportAccountId)
    }
  }, [
    areVisibleSquadsLoading,
    canViewAllSquads,
    filterableSquads.length,
    setSupportAccountId,
    supportAccountId,
    supportScopedSquadsByAccount,
    visibleSquads.length,
  ])
  const allSquadIds = useMemo(() => squads.map((squad) => squad.id), [squads])
  const visibleSquadIds = useMemo(() => visibleSquads.map((squad) => squad.id), [visibleSquads])
  const realtimeSquadIds = useMemo(() => {
    const baseSquadIds =
      isSupervisor && inboxScope === 'OWN'
        ? visibleSquadIds
        : canViewAllSquads
          ? allSquadIds
          : visibleSquadIds

    if (squadFilter === 'ALL') {
      return baseSquadIds
    }

    return baseSquadIds.includes(squadFilter) ? [squadFilter] : []
  }, [allSquadIds, canViewAllSquads, inboxScope, isSupervisor, squadFilter, visibleSquadIds])

  const isSearching = searchTerm.trim().length > 0
  const conversationRefreshInterval =
    realtimeStatus === 'connected'
      ? CONVERSATION_REFRESH_CONNECTED_MS
      : CONVERSATION_REFRESH_FALLBACK_MS
  const queryInboxScope = resolveConversationQueryInboxScope({
    userRole,
    inboxScope,
    quickFilter,
  })
  const rawAssigneeFilter = normalizeAssigneeFilter(assigneeFilter)
  const normalizedAssigneeFilter = resolveEffectiveAssigneeFilter(rawAssigneeFilter, {
    role: userRole,
    userId,
  })
  const isAssigneeFilterLocked = false
  const { data: assigneeMembers = [] } = useQuery({
    queryKey: ['inbox-assignees', userId, supportAccountId, queryInboxScope, squadFilter],
    queryFn: () => fetchInboxAssignees(squadFilter, queryInboxScope, supportAccountId),
    enabled: !areVisibleSquadsLoading,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })
  const viewKey = useMemo(
    () =>
      [
        userId,
        supportAccountId,
        queryInboxScope,
        squadFilter,
        normalizedAssigneeFilter,
        searchTerm,
        quickFilter,
      ].join('::'),
    [
      normalizedAssigneeFilter,
      queryInboxScope,
      quickFilter,
      searchTerm,
      squadFilter,
      supportAccountId,
      userId,
    ]
  )
  const effectiveFetchLimit = Math.min(
    MAX_FETCH_COUNT,
    INITIAL_FETCH_COUNT + (fetchState.key === viewKey ? Math.max(0, fetchState.extra) : 0)
  )
  const listQueryKey = useMemo(
    () =>
      isSearching
        ? [
            'conversations-search',
            userId,
            supportAccountId,
            queryInboxScope,
            squadFilter,
            normalizedAssigneeFilter,
            searchTerm,
            effectiveFetchLimit,
          ]
        : [
            'conversations',
            userId,
            supportAccountId,
            queryInboxScope,
            squadFilter,
            normalizedAssigneeFilter,
            effectiveFetchLimit,
          ],
    [
      effectiveFetchLimit,
      isSearching,
      normalizedAssigneeFilter,
      queryInboxScope,
      searchTerm,
      squadFilter,
      supportAccountId,
      userId,
    ]
  )

  const {
    data: conversations = [],
    isLoading,
    isError,
    error,
    refetch: refetchConversations,
  } = useQuery({
    queryKey: listQueryKey,
    queryFn: () =>
      usesAgentInboxApi
        ? fetchAgentConversations(
            squadFilter,
            isSearching ? searchTerm : '',
            queryInboxScope,
            effectiveFetchLimit,
            supportAccountId,
            normalizedAssigneeFilter
          )
        : isSearching
          ? searchConversations(
              supabase,
              searchTerm,
              squadFilter,
              effectiveFetchLimit,
              supportAccountId,
              normalizedAssigneeFilter
            )
          : fetchConversations(
              supabase,
              squadFilter,
              effectiveFetchLimit,
              supportAccountId,
              normalizedAssigneeFilter
            ),
    staleTime: 5 * 60 * 1000,
    gcTime: CONVERSATION_CACHE_GC_MS,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    refetchInterval: isSearching ? false : conversationRefreshInterval,
    refetchIntervalInBackground: false,
    placeholderData: (previousData, previousQuery) =>
      shouldReuseConversationPlaceholderData(previousQuery?.queryKey, listQueryKey)
        ? previousData
        : undefined,
  })

  if (error) {
    console.error('[ConversationList] query error:', error)
  }

  const assigneeScopedConversations = useMemo(
    () => filterConversationsByAssignee(conversations, normalizedAssigneeFilter),
    [conversations, normalizedAssigneeFilter]
  )
  const conversationOverview = useMemo(() => {
    const internalLateAlert = buildInternalLateAlertSnapshot(
      assigneeScopedConversations,
      currentTime
    )
    const waitingConversations: ConversationWithContact[] = []
    const squadCounts = new Map<string, number>()
    let groupCount = 0
    let waitingMinutesTotal = 0
    let waitingMinutesCount = 0
    let nextWaitingConversationId: string | null = null
    let nextWaitingMinutes = -1

    for (const conversation of assigneeScopedConversations) {
      if (isGroupPhone(conversation.contact?.phone)) {
        groupCount += 1
      }

      const squadName = conversation.squad?.name?.trim()
      if (squadName) {
        squadCounts.set(squadName, (squadCounts.get(squadName) ?? 0) + 1)
      }

      const elapsedMinutes = getWaitingElapsedMinutes(conversation, currentTime)
      const isWaiting = elapsedMinutes !== null || conversation.unread_count > 0
      if (!isWaiting) {
        continue
      }

      waitingConversations.push(conversation)
      const effectiveElapsedMinutes = elapsedMinutes ?? 1
      waitingMinutesTotal += effectiveElapsedMinutes
      waitingMinutesCount += 1

      if (effectiveElapsedMinutes > nextWaitingMinutes) {
        nextWaitingMinutes = effectiveElapsedMinutes
        nextWaitingConversationId = conversation.id
      }
    }

    const busiestSquadName =
      [...squadCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null

    return {
      groupCount,
      waitingCount: waitingConversations.length,
      waitingConversations,
      lateConversations: internalLateAlert.conversations,
      internalLateAlert,
      conversationStats: {
        totalOpen: assigneeScopedConversations.length,
        waiting: waitingMinutesCount,
        averageWaitMinutes:
          waitingMinutesCount > 0 ? Math.round(waitingMinutesTotal / waitingMinutesCount) : null,
        busiestSquadName,
        nextWaitingConversationId,
      },
    }
  }, [assigneeScopedConversations, currentTime])
  const {
    conversationStats,
    groupCount,
    internalLateAlert,
    lateConversations,
    waitingConversations,
    waitingCount,
  } = conversationOverview
  const lateCount = internalLateAlert.count
  const displayConversations = useMemo(() => {
    let scopedConversations: ConversationWithContact[]

    if (quickFilter === 'waiting') {
      scopedConversations = waitingConversations
    } else if (quickFilter === 'late') {
      scopedConversations = lateConversations
    } else if (quickFilter === 'groups') {
      scopedConversations = assigneeScopedConversations.filter((conversation) =>
        isGroupPhone(conversation.contact?.phone)
      )
    } else {
      scopedConversations = assigneeScopedConversations
    }

    if (isSearching) {
      return scopedConversations
    }

    return quickFilter === 'waiting' || quickFilter === 'late'
      ? sortInboxConversations(scopedConversations)
      : sortConversationsByActivity(scopedConversations)
  }, [assigneeScopedConversations, isSearching, lateConversations, quickFilter, waitingConversations])

  useEffect(() => {
    setConversationStats(conversationStats)
  }, [conversationStats, setConversationStats])

  useEffect(() => {
    const refreshClock = () => {
      if (document.visibilityState === 'visible') {
        setCurrentTime(Date.now())
      }
    }

    const intervalId = globalThis.setInterval(() => {
      refreshClock()
    }, 60000)

    document.addEventListener('visibilitychange', refreshClock)

    return () => {
      globalThis.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', refreshClock)
    }
  }, [])

  const hasNoSquads =
    isSupervisor
      ? inboxScope === 'OWN' && visibleSquads.length === 0
      : !canViewAllSquads && visibleSquads.length === 0
  const canAttachRealtime =
    !isLoading && !areVisibleSquadsLoading && realtimeSquadIds.length > 0

  useEffect(() => {
    if (!canAttachRealtime) {
      return
    }

    let didCancel = false
    const timeoutId = globalThis.setTimeout(() => {
      if (!didCancel) {
        setRealtimeViewKey(viewKey)
      }
    }, REALTIME_BOOT_DELAY_MS)

    return () => {
      didCancel = true
      globalThis.clearTimeout(timeoutId)
    }
  }, [canAttachRealtime, viewKey])

  const realtimeSubscriptionSquadIds =
    canAttachRealtime && realtimeViewKey === viewKey ? realtimeSquadIds : []
  useConversationRealtime(userId, realtimeSubscriptionSquadIds, supportAccountId)

  const virtualizer = useVirtualizer({
    count: displayConversations.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 83,
    overscan: 5,
  })

  const activeConversationIndex = useMemo(
    () =>
      activeConversationId
        ? displayConversations.findIndex((conversation) => conversation.id === activeConversationId)
        : -1,
    [activeConversationId, displayConversations]
  )

  const conversationById = useMemo(
    () => new Map(conversations.map((conversation) => [conversation.id, conversation])),
    [conversations]
  )

  useEffect(() => {
    if (squadFilter === 'ALL') {
      return
    }

    if (areVisibleSquadsLoading) {
      return
    }

    if (!filterableSquads.some((squad) => squad.id === squadFilter)) {
      setSquadFilter('ALL')
    }
  }, [areVisibleSquadsLoading, filterableSquads, setSquadFilter, squadFilter])

  useEffect(() => {
    if (isAssigneeFilterLocked) {
      if (rawAssigneeFilter !== userId) {
        setAssigneeFilter(userId)
      }
      return
    }

    if (
      normalizedAssigneeFilter === ASSIGNEE_FILTER_ALL ||
      normalizedAssigneeFilter === ASSIGNEE_FILTER_UNASSIGNED ||
      normalizedAssigneeFilter === userId
    ) {
      return
    }

    if (assigneeMembers.length === 0) {
      return
    }

    if (!assigneeMembers.some((member) => member.userId === normalizedAssigneeFilter)) {
      setAssigneeFilter(ASSIGNEE_FILTER_ALL)
    }
  }, [
    assigneeMembers,
    isAssigneeFilterLocked,
    normalizedAssigneeFilter,
    rawAssigneeFilter,
    setAssigneeFilter,
    userId,
  ])

  useEffect(() => {
    if (previousUserId.current && previousUserId.current !== userId) {
      resetSessionState()
      queryClient.removeQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          [
            'user-squads',
            'managed-squads',
            'inbox-assignees',
            'conversations',
            'conversations-search',
            'conversation',
            'messages',
          ].includes(String(query.queryKey[0] ?? '')) &&
          query.queryKey[1] !== userId,
      })
    }

    previousUserId.current = userId
  }, [queryClient, resetSessionState, userId])

  // Scroll to active conversation when it changes
  useEffect(() => {
    if (activeConversationIndex >= 0) {
      virtualizer.scrollToIndex(activeConversationIndex, { align: 'auto' })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId])

  const virtualEndIndex = virtualizer.range?.endIndex ?? 0

  // Fetch more when virtualizer reaches near end of loaded conversations
  useEffect(() => {
    if (
      virtualEndIndex >= displayConversations.length - 10 &&
      conversations.length >= effectiveFetchLimit &&
      effectiveFetchLimit < MAX_FETCH_COUNT
    ) {
      setFetchState((current) => {
        const currentExtra = current.key === viewKey ? current.extra : 0
        const nextExtra = Math.min(
          MAX_FETCH_COUNT - INITIAL_FETCH_COUNT,
          currentExtra + FETCH_CHUNK_SIZE
        )
        if (current.key === viewKey && current.extra === nextExtra) return current
        return { key: viewKey, extra: nextExtra }
      })
    }
  }, [virtualEndIndex, conversations.length, displayConversations.length, effectiveFetchLimit, viewKey])

  const runWhenIdle = useCallback((task: () => void) => {
    if (typeof window === 'undefined') {
      return () => undefined
    }

    const browserWindow = window as Window & typeof globalThis

    if ('requestIdleCallback' in browserWindow) {
      const idleId = browserWindow.requestIdleCallback(() => task(), { timeout: AVATAR_SYNC_DELAY_MS }) as IdleHandle
      return () => browserWindow.cancelIdleCallback(idleId)
    }

    const timeoutId = globalThis.setTimeout(task, AVATAR_SYNC_DELAY_MS)
    return () => globalThis.clearTimeout(timeoutId)
  }, [AVATAR_SYNC_DELAY_MS])

  useEffect(() => {
    if (isSearching) {
      return
    }

    const contactsToSync = dedupeContactSyncRequests(
      displayConversations
      .slice(0, AVATAR_SYNC_SCAN_LIMIT)
      .filter((conversation) =>
        Boolean(conversation.contact) &&
        isGroupPhone(conversation.contact?.phone) &&
        (
          !getSafeAvatarUrl(conversation.contact?.avatar_url) ||
          isOpaqueGroupIdentifier(conversation.contact?.name, conversation.contact?.phone)
        )
      )
      .map((conversation) => ({
        phone: conversation.contact?.phone ?? '',
        supportAccountId: conversation.support_account_id ?? null,
      }))
      .filter(
        (request) =>
          request.phone.length > 0 &&
          shouldQueueAvatarSync(
            `group:${getContactSyncKey(request.phone, request.supportAccountId)}`,
            GROUP_SYNC_TTL_MS
          )
      )
      .slice(0, GROUP_SYNC_BATCH_SIZE)
    )

    if (contactsToSync.length === 0) {
      return
    }

    const syncKeys = contactsToSync.map((request) =>
      `group:${getContactSyncKey(request.phone, request.supportAccountId)}`
    )
    markAvatarSyncQueued(syncKeys)

    return runWhenIdle(() => {
      void fetch('/api/groups/sync-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: contactsToSync }),
      })
        .then(async (response) => {
          if (!response.ok) return null
          return response.json() as Promise<{ updatedCount: number; contacts?: SyncedContact[] }>
        })
        .then((result) => {
          if (!result || result.updatedCount === 0 || !result.contacts?.length) return

          const contactsByKey = new Map(
            result.contacts.map((contact) => [
              getContactSyncKey(contact.phone, contact.support_account_id ?? null),
              contact,
            ])
          )

          queryClient.setQueriesData<ConversationWithContact[]>(
            {
              predicate: (query) =>
                Array.isArray(query.queryKey) &&
                ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
                query.queryKey[1] === userId,
            },
            (current) => patchConversationContacts(current, contactsByKey)
          )
        })
        .catch((syncError) => {
          console.error('[ConversationList] avatar sync failed:', syncError)
        })
        .finally(() => {
          completeAvatarSync(syncKeys)
        })
    })
  }, [
    GROUP_SYNC_BATCH_SIZE,
    GROUP_SYNC_TTL_MS,
    displayConversations,
    isSearching,
    queryClient,
    runWhenIdle,
    userId,
  ])

  // Sync only direct contacts still missing avatars, and do it in the background
  // so the initial inbox render stays responsive.
  useEffect(() => {
    if (isSearching) {
      return
    }

    const contactsToSync = dedupeContactSyncRequests(
      displayConversations
      .slice(0, AVATAR_SYNC_SCAN_LIMIT)
      .filter((conversation) => {
        const c = conversation.contact
        return Boolean(c) && !isGroupPhone(c?.phone) && !getSafeAvatarUrl(c?.avatar_url)
      })
      .map((conversation) => ({
        phone: conversation.contact?.phone ?? '',
        supportAccountId: conversation.support_account_id ?? null,
      }))
      .filter(
        (request) =>
          request.phone.length > 0 &&
          shouldQueueAvatarSync(
            `contact:${getContactSyncKey(request.phone, request.supportAccountId)}`,
            CONTACT_SYNC_TTL_MS
          )
      )
      .slice(0, CONTACT_SYNC_BATCH_SIZE)
    )

    if (contactsToSync.length === 0) return

    const syncKeys = contactsToSync.map((request) =>
      `contact:${getContactSyncKey(request.phone, request.supportAccountId)}`
    )
    markAvatarSyncQueued(syncKeys)

    return runWhenIdle(() => {
      void fetch('/api/contacts/sync-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: contactsToSync }),
      })
        .then(async (response) => {
          if (!response.ok) return null
          return response.json() as Promise<{ updatedCount: number; contacts?: SyncedContact[] }>
        })
        .then((result) => {
          if (!result || result.updatedCount === 0 || !result.contacts?.length) return

          const contactsByKey = new Map(
            result.contacts.map((contact) => [
              getContactSyncKey(contact.phone, contact.support_account_id ?? null),
              contact,
            ])
          )

          queryClient.setQueriesData<ConversationWithContact[]>(
            {
              predicate: (query) =>
                Array.isArray(query.queryKey) &&
                ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
                query.queryKey[1] === userId,
            },
            (current) => patchConversationContacts(current, contactsByKey)
          )
        })
        .catch((syncError) => {
          console.error('[ConversationList] contact avatar sync failed:', syncError)
        })
        .finally(() => {
          completeAvatarSync(syncKeys)
        })
    })
  }, [
    CONTACT_SYNC_BATCH_SIZE,
    CONTACT_SYNC_TTL_MS,
    displayConversations,
    isSearching,
    queryClient,
    runWhenIdle,
    userId,
  ])

  const handleSelectConversation = useCallback(
    async (conversationId: string) => {
      const selectedConversation = conversationById.get(conversationId) ?? null
      const selectedUnreadCount =
        useInboxStore.getState().unreadMap[conversationId] ??
        selectedConversation?.unread_count ??
        0

      if (activeConversationId === conversationId && selectedUnreadCount <= 0) {
        return
      }

      setActiveConversation(conversationId)
      clearUnread(conversationId)

      queryClient.setQueryData(['conversation', userId, supportAccountId, inboxScope, conversationId], selectedConversation)

      queryClient.setQueryData<ConversationWithContact[]>(
        listQueryKey,
        (current) => updateUnreadCountInCache(current, conversationId)
      )

      if (selectedUnreadCount > 0) {
        resetUnreadCount(supabase, conversationId)
          .catch(console.error)
      }
    },
    [
      activeConversationId,
      clearUnread,
      conversationById,
      inboxScope,
      listQueryKey,
      queryClient,
      setActiveConversation,
      supportAccountId,
      supabase,
      userId,
    ]
  )

  const handleSearch = useCallback((term: string) => {
    startSearchTransition(() => {
      setSearchState({ ownerId: userId, term })
    })
  }, [startSearchTransition, userId])

  const handleQuickFilter = useCallback((nextFilter: InboxQuickFilter) => {
    setQuickFilter(nextFilter)

    setAssigneeFilter(nextFilter === 'mine' ? userId : ASSIGNEE_FILTER_ALL)

    if (!isSupervisor) {
      return
    }

    if (nextFilter === 'all' || nextFilter === 'groups') {
      setInboxScope('ALL')
    }

    if (nextFilter === 'mine') {
      setInboxScope('ALL')
    }
  }, [isSupervisor, setAssigneeFilter, setInboxScope, setQuickFilter, userId])

  const handleAssigneeFilter = useCallback((nextFilter: string) => {
    const normalizedNextFilter = normalizeAssigneeFilter(nextFilter)
    setAssigneeFilter(normalizedNextFilter)
    if (normalizedNextFilter === userId) {
      setQuickFilter('mine')
    } else if (quickFilter === 'mine') {
      setQuickFilter('all')
    }
    setActiveConversation(null)
  }, [quickFilter, setActiveConversation, setAssigneeFilter, setQuickFilter, userId])

  const handleConversationSettingsChange = useCallback(
    (conversationId: string, patch: ConversationSettingsPatch) => {
      queryClient.setQueriesData<ConversationWithContact[]>(
        {
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')) &&
            query.queryKey[1] === userId &&
            query.queryKey[2] === supportAccountId,
        },
        (current) => patchConversationSettingsInCache(current, conversationId, patch)
      )

      queryClient.setQueriesData<ConversationWithContact | null>(
        {
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            query.queryKey[0] === 'conversation' &&
            query.queryKey[1] === userId &&
            query.queryKey[2] === supportAccountId &&
            query.queryKey[query.queryKey.length - 1] === conversationId,
        },
        (current) => patchSingleConversationSettings(current, conversationId, patch)
      )
    },
    [queryClient, supportAccountId, userId]
  )

  const handleToggleHeaderCollapse = useCallback(() => {
    setIsHeaderCollapsed((collapsed) => !collapsed)
  }, [])

  const dragSurfaceClassName = 'conv-header-drag-surface'

  return (
    <section className="conv-layout" aria-label="Lista de conversas">
      <div className={`conv-header ${isHeaderCollapsed ? 'conv-header--collapsed' : ''}`}>
        {!isHeaderCollapsed ? (
          <div className="conv-wa-titlebar">
            <h1 className="conv-header-title conv-header-title--brand">
              <ElevaxLogo
                variant="wordmark"
                wordmarkCrop="name"
                className="conv-elevax-name-logo"
              />
            </h1>
            <div className="conv-wa-actions" aria-label="Acoes da lista de conversas">
              <NewPrivateConversationDialog
                userId={userId}
                supportAccountId={supportAccountId}
                inboxScope={isSupervisor ? inboxScope : 'ALL'}
                availableSquads={privateConversationSquads}
                currentSquadFilter={squadFilter}
              />
              <button
                type="button"
                className="conv-wa-icon-button"
                aria-label="Mais opcoes"
                title="Mais opcoes"
              >
                <MoreVertical size={19} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        <div
          className={`conv-header-topline conv-header-topline--wa ${
            isHeaderCollapsed ? 'conv-header-topline--collapsed' : ''
          }`}
        >
          <div className={dragSurfaceClassName}>
            <div className="conv-search-shell">
              <div className="conv-search">
                <SearchBar key={`${userId}:${supportAccountId}`} onSearch={handleSearch} />
              </div>
              <button
                type="button"
                className={`conv-header-collapse-toggle ${
                  isHeaderCollapsed ? 'conv-header-collapse-toggle--collapsed' : ''
                }`}
                onClick={handleToggleHeaderCollapse}
                aria-label={isHeaderCollapsed ? 'Mostrar filtros da inbox' : 'Recolher filtros da inbox'}
                title={isHeaderCollapsed ? 'Mostrar filtros' : 'Recolher filtros'}
                aria-expanded={!isHeaderCollapsed}
              >
                <span className="conv-header-collapse-toggle__icon" aria-hidden="true">
                  {isHeaderCollapsed ? (
                    <ChevronDown size={17} strokeWidth={2.5} />
                  ) : (
                    <ChevronUp size={17} strokeWidth={2.5} />
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>

        {!isHeaderCollapsed ? (
          <div className="conv-wa-filter-row">
            <div className="conv-quick-filters" aria-label="Filtros rapidos de conversas">
              <button
                type="button"
                className={`conv-filter-pill ${quickFilter === 'all' ? 'active' : ''}`}
                onClick={() => handleQuickFilter('all')}
              >
                Todos os clientes
              </button>
              <button
                type="button"
                className={`conv-filter-pill conv-private-mode-pill ${quickFilter === 'mine' ? 'active' : ''}`}
                onClick={() => handleQuickFilter('mine')}
              >
                Meus clientes
              </button>
              <button
                type="button"
                className={`conv-filter-pill ${quickFilter === 'waiting' ? 'active' : ''}`}
                onClick={() => handleQuickFilter('waiting')}
              >
                Aguardando
                {waitingCount > 0 ? <span>{waitingCount > 99 ? '99+' : waitingCount}</span> : null}
              </button>
              <button
                type="button"
                className={`conv-filter-pill ${quickFilter === 'late' ? 'active' : ''}`}
                onClick={() => handleQuickFilter('late')}
              >
                Atrasadas
                {lateCount > 0 ? <span>{lateCount > 99 ? '99+' : lateCount}</span> : null}
              </button>
              <button
                type="button"
                className={`conv-filter-pill ${quickFilter === 'groups' ? 'active' : ''}`}
                onClick={() => handleQuickFilter('groups')}
              >
                Grupos
                {groupCount > 0 ? <span>{groupCount > 99 ? '99+' : groupCount}</span> : null}
              </button>
            </div>
            <div className="conv-filter-selectors">
              <AssigneeFilter
                members={assigneeMembers}
                value={normalizedAssigneeFilter}
                currentUserId={userId}
                lockedToCurrentUser={isAssigneeFilterLocked}
                onChange={handleAssigneeFilter}
              />
              <SquadFilter
                squads={filterableSquads}
                allLabel={
                  isSupervisor && inboxScope === 'OWN'
                    ? 'Todos os meus clientes'
                    : canViewAllSquads
                      ? 'Todos os squads'
                      : 'Todos os meus squads'
                }
              />
            </div>
          </div>
        ) : null}

        {!isHeaderCollapsed && internalLateAlert.count > 0 && quickFilter !== 'late' ? (
          <button
            type="button"
            className="conv-internal-alert"
            onClick={() => handleQuickFilter('late')}
            aria-label={`Abrir ${internalLateAlert.count} conversas atrasadas`}
          >
            <span className="conv-internal-alert-icon" aria-hidden="true">
              <AlertTriangle size={17} />
            </span>
            <span className="conv-internal-alert-copy">
              <strong>
                {internalLateAlert.count === 1
                  ? '1 cliente muito atrasado'
                  : `${internalLateAlert.count} clientes muito atrasados`}
              </strong>
              <small>
                {internalLateAlert.oldestContactName ?? 'Cliente'}
                {' ha '}
                {formatWaitMinutes(internalLateAlert.oldestWaitMinutes)}
                {internalLateAlert.oldestSquadName ? ` / ${internalLateAlert.oldestSquadName}` : ''}
              </small>
            </span>
            <span className="conv-internal-alert-action">
              Ver atrasadas
              <ArrowRight size={15} aria-hidden="true" />
            </span>
          </button>
        ) : null}

      </div>

      <div className="conv-list" ref={listRef}>
        {isLoading ? (
          <div className="conv-skeleton-list" aria-live="polite" aria-label="Carregando conversas">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="conv-skeleton-card">
                <div className="conv-skeleton-avatar" />
                <div className="conv-skeleton-copy">
                  <div className="conv-skeleton-line conv-skeleton-line--title" />
                  <div className="conv-skeleton-line conv-skeleton-line--preview" />
                </div>
                <div className="conv-skeleton-meta" />
              </div>
            ))}
          </div>
        ) : isError && conversations.length === 0 ? (
          <div className="conv-feedback conv-feedback--error" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <strong>Nao foi possivel carregar a inbox.</strong>
            <span>{error instanceof Error ? error.message : 'Erro de conexao.'}</span>
            <button type="button" onClick={() => void refetchConversations()}>
              <RefreshCw size={14} aria-hidden="true" />
              Tentar novamente
            </button>
          </div>
        ) : displayConversations.length === 0 ? (
          <div className="conv-feedback" aria-live="polite">
            {quickFilter === 'waiting'
              ? 'Nenhuma conversa aguardando resposta agora.'
              : quickFilter === 'late'
              ? 'Nenhuma conversa atrasada agora.'
              : quickFilter === 'groups'
              ? 'Nenhum grupo encontrado neste filtro.'
              : isSearching
              ? 'Nenhum resultado encontrado'
              : normalizedAssigneeFilter === userId
              ? 'Nenhum cliente com sua tag neste filtro.'
              : normalizedAssigneeFilter !== ASSIGNEE_FILTER_ALL
              ? 'Nenhuma conversa para esse responsavel neste filtro.'
              : hasNoSquads
                ? isSupervisor
                  ? 'Voce ainda nao tem squads vinculados para a inbox dos seus clientes.'
                  : 'Voce ainda nao esta em nenhum squad. Peca ao administrador para te adicionar a um squad.'
                : 'Nenhuma conversa aberta'}
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((virtualItem) => {
              const conversation = displayConversations[virtualItem.index]
              return (
                <div
                  key={virtualItem.key}
                  ref={virtualizer.measureElement}
                  data-index={virtualItem.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualItem.start}px)`,
                  }}
                >
                  <ConversationItem
                    conversation={conversation}
                    isActive={activeConversationId === conversation.id}
                    fallbackUnreadCount={conversation.unread_count}
                    onClick={() => handleSelectConversation(conversation.id)}
                    onSettingsChange={handleConversationSettingsChange}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
