import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseAgentInboxApi, resolveAppRole } from '@/lib/auth/roles'
import { fetchAccessibleSquadIds } from '@/lib/auth/squad-access'
import { applyContactAliasesToConversations, readContactAliasMap } from '@/lib/inbox/contact-aliases'
import { findMatchingContactIds } from '@/lib/inbox/contact-search'
import { chunkInboxIds } from '@/lib/inbox/id-chunks'
import {
  compactSearchValue,
  dedupeConversationsByContactSquad,
  filterConversations,
  getConversationContactSquadDedupeKey,
  normalizeSearchValue,
  sortConversationsByActivity,
} from '@/lib/inbox/conversation-search'
import { filterSupervisorOwnConversations } from '@/lib/inbox/supervisor-own-scope'
import {
  filterVisibleInboxConversations,
} from '@/lib/inbox/conversation-visibility'
import { hydrateConversationSettings } from '@/lib/inbox/conversation-settings'
import { isGroupPhone, normalizeGroupPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import {
  getSupportAccountQueryIds,
  isAllowedForSelectedSupportAccount,
  isSharedSupportGroupName,
  normalizeSupportAccountId,
  SHARED_SUPPORT_GROUP_NAME_OR_FILTER,
} from '@/lib/support-accounts'
import {
  ASSIGNEE_FILTER_ALL,
  ASSIGNEE_FILTER_UNASSIGNED,
  normalizeAssigneeFilter,
  resolveEffectiveAssigneeFilter,
} from '@/lib/inbox/assignee-filter'
import type { ConversationWithContact } from '@/types/inbox'

const CONVERSATION_SELECT = `
  id,
  status,
  squad_id,
  assigned_user_id,
  support_account_id,
  created_at,
  updated_at,
  last_inbound_at,
  last_outbound_at,
  unread_count,
  contact:contacts(id, name, phone, avatar_url),
  squad:squads(id, name),
  last_message:messages(body, created_at, direction, sender_name, external_id, media_type, media_url, edited_at, edited_by, edit_count, deleted_at, deleted_by, deleted_scope)
`
const SEARCH_SCAN_LIMIT = 1000

function getAssigneeScopedLimit(
  limit: number,
  assignedConversationIds: string[] | null
): number {
  if (!assignedConversationIds) {
    return limit
  }

  return Math.min(1000, Math.max(limit, assignedConversationIds.length))
}

type AdminClient = ReturnType<typeof createAdminClient>
type MessagePreview = {
  body: string
  created_at: string
  direction: string
  sender_name?: string | null
  external_id?: string | null
  media_type?: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  media_url?: string | null
}

type AssigneeFilterableQuery<T> = {
  eq: (column: string, value: string) => T
  in: (column: string, values: string[]) => T
  is: (column: string, value: null) => T
}

type SupportAccountFilterableQuery<T> = {
  eq: (column: string, value: string) => T
  in: (column: string, values: string[]) => T
}

function applySupportAccountFilter<T extends SupportAccountFilterableQuery<T>>(
  query: T,
  selectedSupportAccountId: string
): T {
  const supportAccountIds = getSupportAccountQueryIds(selectedSupportAccountId)

  return supportAccountIds.length === 1
    ? query.eq('support_account_id', supportAccountIds[0])
    : query.in('support_account_id', supportAccountIds)
}

type ConversationAssigneeIdRow = {
  conversation_id: string | null
}

async function resolveAssignedConversationIds(
  admin: AdminClient,
  assigneeFilter: string
): Promise<string[] | null> {
  const normalizedFilter = normalizeAssigneeFilter(assigneeFilter)

  if (
    normalizedFilter === ASSIGNEE_FILTER_ALL ||
    normalizedFilter === ASSIGNEE_FILTER_UNASSIGNED
  ) {
    return null
  }

  const { data, error } = await admin
    .from('conversation_assignees')
    .select('conversation_id')
    .eq('user_id', normalizedFilter)
    .limit(5000)

  if (error) {
    throw error
  }

  return Array.from(
    new Set(
      ((data ?? []) as ConversationAssigneeIdRow[])
        .map((row) => row.conversation_id)
        .filter((conversationId): conversationId is string => Boolean(conversationId))
    )
  )
}

function applyAssigneeFilter<T extends AssigneeFilterableQuery<T>>(
  query: T,
  assigneeFilter: string | null | undefined,
  assignedConversationIds: string[] | null = null
): T {
  const normalizedFilter = normalizeAssigneeFilter(assigneeFilter)

  if (normalizedFilter === ASSIGNEE_FILTER_ALL) {
    return query
  }

  if (normalizedFilter === ASSIGNEE_FILTER_UNASSIGNED) {
    return query.is('assigned_user_id', null)
  }

  return assignedConversationIds
    ? query.in('id', assignedConversationIds)
    : query.eq('assigned_user_id', normalizedFilter)
}

async function fetchSearchConversationBatches(
  admin: AdminClient,
  options: {
    contactIds: string[]
    requestedSquadFilter: string
    accessibleSquadIds: string[] | null
    supportAccountId: string
    searchLimit: number
    assigneeFilter: string
    assignedConversationIds: string[] | null
  }
): Promise<ConversationWithContact[]> {
  const normalizedAssigneeFilter = normalizeAssigneeFilter(options.assigneeFilter)
  const assignedConversationIdSet =
    normalizedAssigneeFilter !== ASSIGNEE_FILTER_ALL &&
    normalizedAssigneeFilter !== ASSIGNEE_FILTER_UNASSIGNED &&
    options.assignedConversationIds
      ? new Set(options.assignedConversationIds)
      : null

  const merged = new Map<string, ConversationWithContact>()

  for (const contactIdChunk of chunkInboxIds(options.contactIds)) {
    let query = admin
      .from('conversations')
      .select(CONVERSATION_SELECT)
      .eq('status', 'open')
      .in('contact_id', contactIdChunk)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false, referencedTable: 'messages' })
      .limit(1, { referencedTable: 'messages' })
      .limit(options.searchLimit)

    if (options.requestedSquadFilter !== 'ALL') {
      query = query.eq('squad_id', options.requestedSquadFilter)
    } else if (options.accessibleSquadIds !== null) {
      query = query.in('squad_id', options.accessibleSquadIds)
    }

    if (normalizedAssigneeFilter === ASSIGNEE_FILTER_UNASSIGNED) {
      query = applyAssigneeFilter(query, normalizedAssigneeFilter)
    }

    const { data, error } = await query
    if (error) {
      throw error
    }

    for (const conversation of (data ?? []) as unknown as ConversationWithContact[]) {
      if (assignedConversationIdSet && !assignedConversationIdSet.has(conversation.id)) {
        continue
      }

      merged.set(conversation.id, conversation)
    }
  }

  return Array.from(merged.values())
}

async function hydrateSharedGroupPreviews(
  admin: AdminClient,
  conversations: ConversationWithContact[]
): Promise<ConversationWithContact[]> {
  const contactIdToGroupKey = new Map<string, string>()
  const groupPhoneVariants = new Set<string>()

  for (const conversation of conversations) {
    const contactId = conversation.contact?.id
    const contactPhone = conversation.contact?.phone

    if (!contactId || !isGroupPhone(contactPhone)) {
      continue
    }

    const groupKey = normalizeGroupPhone(contactPhone)
    if (!groupKey) {
      continue
    }

    const supportScopeKey = isSharedSupportGroupName(conversation.contact?.name)
      ? 'shared'
      : conversation.support_account_id ?? 'default'
    contactIdToGroupKey.set(contactId, `${supportScopeKey}:${groupKey}`)
    getGroupPhoneVariants(contactPhone).forEach((phone) => groupPhoneVariants.add(phone))
  }

  if (contactIdToGroupKey.size === 0) {
    return conversations
  }

  if (groupPhoneVariants.size > 0) {
    const { data: relatedContacts, error: relatedContactsError } = await admin
      .from('contacts')
      .select('id, name, phone, support_account_id')
      .in('phone', Array.from(groupPhoneVariants))

    if (relatedContactsError) {
      throw relatedContactsError
    }

    for (const contact of relatedContacts ?? []) {
      const groupKey = normalizeGroupPhone(contact.phone)
      if (contact.id && groupKey) {
        const supportScopeKey = isSharedSupportGroupName(contact.name)
          ? 'shared'
          : contact.support_account_id ?? 'default'
        contactIdToGroupKey.set(contact.id, `${supportScopeKey}:${groupKey}`)
      }
    }
  }

  const relatedContactIds = Array.from(contactIdToGroupKey.keys())

  const { data, error } = await admin
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('status', 'open')
    .in('contact_id', relatedContactIds)
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .limit(Math.min(1000, Math.max(relatedContactIds.length * 8, 80)))

  if (error) {
    throw error
  }

  const conversationIdToGroupKey = new Map<string, string>()

  for (const conversation of (data ?? []) as unknown as ConversationWithContact[]) {
    const contactId = conversation.contact?.id
    const groupKey = contactId ? contactIdToGroupKey.get(contactId) : null

    if (!groupKey) {
      continue
    }

    conversationIdToGroupKey.set(conversation.id, groupKey)
  }

  const relatedConversationIds = Array.from(conversationIdToGroupKey.keys())
  if (relatedConversationIds.length === 0) {
    return conversations
  }

  const { data: latestGroupMessages, error: latestGroupMessagesError } = await admin
    .from('messages')
    .select('conversation_id, body, created_at, direction, media_type, media_url')
    .in('conversation_id', relatedConversationIds)
    .order('created_at', { ascending: false })
    .limit(Math.min(1000, Math.max(relatedConversationIds.length * 3, 80)))

  if (latestGroupMessagesError) {
    throw latestGroupMessagesError
  }

  const bestMessageByGroupKey = new Map<string, MessagePreview>()

  for (const message of (latestGroupMessages ?? []) as Array<MessagePreview & { conversation_id: string }>) {
    const groupKey = conversationIdToGroupKey.get(message.conversation_id)

    if (!groupKey || (!message.body?.trim() && !message.media_type && !message.media_url)) {
      continue
    }

    const currentBest = bestMessageByGroupKey.get(groupKey)
    if (!currentBest || new Date(message.created_at).getTime() > new Date(currentBest.created_at).getTime()) {
      bestMessageByGroupKey.set(groupKey, {
        body: message.body,
        created_at: message.created_at,
        direction: message.direction,
        media_type: message.media_type,
        media_url: message.media_url,
      })
    }
  }

  if (bestMessageByGroupKey.size === 0) {
    return conversations
  }

  return conversations.map((conversation) => {
    const contactId = conversation.contact?.id
    const groupKey = contactId ? contactIdToGroupKey.get(contactId) : null
    const latestGroupPreview = groupKey ? bestMessageByGroupKey.get(groupKey) : null
    const currentPreview = conversation.last_message?.[0] ?? null

    if (
      !isGroupPhone(conversation.contact?.phone) ||
      !latestGroupPreview
    ) {
      return conversation
    }

    if (
      currentPreview &&
      new Date(currentPreview.created_at).getTime() >= new Date(latestGroupPreview.created_at).getTime()
    ) {
      return conversation
    }

    return {
      ...conversation,
      updated_at: latestGroupPreview.created_at,
      last_message: [latestGroupPreview],
    }
  })
}

function mergeConversationsById(
  conversations: ConversationWithContact[],
  extraConversations: ConversationWithContact[]
): ConversationWithContact[] {
  const merged = new Map<string, ConversationWithContact>()

  for (const conversation of conversations) {
    merged.set(conversation.id, conversation)
  }

  for (const conversation of extraConversations) {
    merged.set(conversation.id, conversation)
  }

  return Array.from(merged.values())
}

function dedupeVisibleInboxConversations(
  conversations: ConversationWithContact[],
  collapseSharedGroups: boolean
): ConversationWithContact[] {
  if (!collapseSharedGroups) {
    return dedupeConversationsByContactSquad(conversations)
  }

  const deduped = new Map<string, ConversationWithContact>()

  for (const conversation of sortConversationsByActivity(conversations)) {
    const groupPhone = conversation.contact?.phone
    const normalizedGroupPhone = isGroupPhone(groupPhone) ? normalizeGroupPhone(groupPhone) : null
    const supportScopeKey = isSharedSupportGroupName(conversation.contact?.name)
      ? 'shared'
      : conversation.support_account_id ?? 'default'
    const key = normalizedGroupPhone
      ? `group:${supportScopeKey}:${normalizedGroupPhone}`
      : getConversationContactSquadDedupeKey(conversation)

    if (!deduped.has(key)) {
      deduped.set(key, conversation)
    }
  }

  return Array.from(deduped.values())
}

function filterSupportAccountConversations(
  conversations: ConversationWithContact[],
  supportAccountId: string
): ConversationWithContact[] {
  return conversations.filter((conversation) =>
    isAllowedForSelectedSupportAccount(
      conversation.support_account_id,
      conversation.contact?.name,
      supportAccountId
    )
  )
}

async function fetchRecentMessageConversationIds(
  admin: AdminClient,
  limit: number,
  supportAccountId: string
): Promise<string[]> {
  const scanLimit = Math.min(2000, Math.max(limit * 5, 300))
  const query = applySupportAccountFilter(
    admin
    .from('messages')
    .select('conversation_id')
    .order('created_at', { ascending: false })
    .limit(scanLimit),
    supportAccountId
  )
  const { data, error } = await query

  if (error) {
    throw error
  }

  return Array.from(
    new Set(
      (data ?? [])
        .map((message) => message.conversation_id)
        .filter((conversationId): conversationId is string => Boolean(conversationId))
    )
  )
}

async function fetchRecentMessageConversations(
  admin: AdminClient,
  options: {
    accessibleSquadIds: string[] | null
    requestedSquadFilter: string
    assigneeFilter: string
    assignedConversationIds: string[] | null
    supportAccountId: string
    limit: number
  }
): Promise<ConversationWithContact[]> {
  if (options.assignedConversationIds?.length === 0) {
    return []
  }

  const conversationIds = await fetchRecentMessageConversationIds(
    admin,
    options.limit,
    options.supportAccountId
  )

  if (conversationIds.length === 0) {
    return []
  }

  const assignedConversationIdSet = options.assignedConversationIds
    ? new Set(options.assignedConversationIds)
    : null
  const scopedConversationIds = assignedConversationIdSet
    ? conversationIds.filter((conversationId) => assignedConversationIdSet.has(conversationId))
    : conversationIds

  if (scopedConversationIds.length === 0) {
    return []
  }

  let query = applySupportAccountFilter(
    admin
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('status', 'open')
    .in('id', scopedConversationIds)
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' }),
    options.supportAccountId
  )

  if (options.requestedSquadFilter !== 'ALL') {
    query = query.eq('squad_id', options.requestedSquadFilter)
  } else if (options.accessibleSquadIds !== null) {
    query = query.in('squad_id', options.accessibleSquadIds)
  }

  const normalizedAssigneeFilter = normalizeAssigneeFilter(options.assigneeFilter)
  if (normalizedAssigneeFilter === ASSIGNEE_FILTER_UNASSIGNED) {
    query = applyAssigneeFilter(query, normalizedAssigneeFilter)
  }

  const { data, error } = await query
  if (error) {
    throw error
  }

  return (data ?? []) as unknown as ConversationWithContact[]
}

async function fetchSharedSupportConversations(
  admin: AdminClient,
  options: {
    assigneeFilter: string
    assignedConversationIds: string[] | null
    limit: number
  }
): Promise<ConversationWithContact[]> {
  const { data: sharedContacts, error: sharedContactsError } = await admin
    .from('contacts')
    .select('id')
    .or('phone.like.%-group,phone.like.%@g.us')
    .or(SHARED_SUPPORT_GROUP_NAME_OR_FILTER)
    .limit(500)

  if (sharedContactsError) {
    throw sharedContactsError
  }

  const contactIds = Array.from(
    new Set(
      (sharedContacts ?? [])
        .map((contact) => contact.id)
        .filter((contactId): contactId is string => Boolean(contactId))
    )
  )

  if (contactIds.length === 0) {
    return []
  }

  const normalizedAssigneeFilter = normalizeAssigneeFilter(options.assigneeFilter)
  const assignedConversationIdSet =
    normalizedAssigneeFilter !== ASSIGNEE_FILTER_ALL &&
    normalizedAssigneeFilter !== ASSIGNEE_FILTER_UNASSIGNED &&
    options.assignedConversationIds
      ? new Set(options.assignedConversationIds)
      : null
  const merged = new Map<string, ConversationWithContact>()

  for (const contactIdChunk of chunkInboxIds(contactIds)) {
    let query = admin
      .from('conversations')
      .select(CONVERSATION_SELECT)
      .eq('status', 'open')
      .in('contact_id', contactIdChunk)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false, referencedTable: 'messages' })
      .limit(1, { referencedTable: 'messages' })
      .limit(options.limit)

    if (normalizedAssigneeFilter === ASSIGNEE_FILTER_UNASSIGNED) {
      query = applyAssigneeFilter(query, normalizedAssigneeFilter)
    }

    const { data, error } = await query
    if (error) {
      throw error
    }

    for (const conversation of (data ?? []) as unknown as ConversationWithContact[]) {
      if (assignedConversationIdSet && !assignedConversationIdSet.has(conversation.id)) {
        continue
      }

      merged.set(conversation.id, conversation)
    }
  }

  return Array.from(merged.values())
}

export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  if (!canUseAgentInboxApi(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const squadFilter = searchParams.get('squadFilter') ?? 'ALL'
  const search = searchParams.get('search') ?? ''
  const scope = searchParams.get('scope') === 'OWN' ? 'OWN' : 'ALL'
  const supportAccountId = normalizeSupportAccountId(searchParams.get('supportAccountId'))
  const includeEmptyPrivateConversations =
    searchParams.get('includeEmptyPrivateConversations') === '1' ||
    searchParams.get('includeEmptyPrivateConversations') === 'true'
  const assigneeFilter = resolveEffectiveAssigneeFilter(searchParams.get('assigneeFilter'), {
    role,
    userId: user.id,
  })
  const requestedLimit = Number(searchParams.get('limit') ?? '120')
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(1000, Math.max(40, Math.trunc(requestedLimit)))
    : 120

  const admin = createAdminClient()
  let assignedConversationIds: string[] | null = null

  try {
    assignedConversationIds = await resolveAssignedConversationIds(admin, assigneeFilter)
  } catch (assignmentError) {
    return NextResponse.json(
      {
        error:
          assignmentError instanceof Error
            ? assignmentError.message
            : 'Erro ao buscar responsaveis.',
      },
      { status: 500 }
    )
  }

  if (assignedConversationIds?.length === 0) {
    return NextResponse.json([])
  }

  const accessibleSquadIds = await fetchAccessibleSquadIds(admin, user.id, role, {
    userEmail: user.email,
    supervisorScope: scope,
  })

  if (accessibleSquadIds !== null && accessibleSquadIds.length === 0) {
    return NextResponse.json([])
  }

  const requestedSquadFilter =
    squadFilter !== 'ALL' && accessibleSquadIds !== null && !accessibleSquadIds.includes(squadFilter)
      ? null
      : squadFilter

  if (requestedSquadFilter === null) {
    return NextResponse.json([])
  }

  if (search.trim()) {
    const normalizedSearch = normalizeSearchValue(search)
    const compactSearch = compactSearchValue(search)
    let matchedContactCount = 0

    try {
      const [aliases, matchedContactIds] = await Promise.all([
        readContactAliasMap(admin, user.id),
        findMatchingContactIds(admin, search, supportAccountId),
      ])

      const contactIds = Array.from(
        new Set([
          ...matchedContactIds,
          ...Object.entries(aliases)
            .filter(([, alias]) => {
              const normalizedAlias = normalizeSearchValue(alias)
              const compactAlias = compactSearchValue(alias)
              return (
                normalizedAlias.includes(normalizedSearch) ||
                (compactSearch.length >= 3 && compactAlias.includes(compactSearch))
              )
            })
            .map(([contactId]) => contactId),
        ])
      )
      matchedContactCount = contactIds.length

      if (contactIds.length === 0) return NextResponse.json([])

      const searchLimit = getAssigneeScopedLimit(
        Math.max(limit, SEARCH_SCAN_LIMIT),
        assignedConversationIds
      )

      const data = await fetchSearchConversationBatches(admin, {
        contactIds,
        requestedSquadFilter,
        accessibleSquadIds,
        supportAccountId,
        searchLimit,
        assigneeFilter,
        assignedConversationIds,
      })
      const sharedConversations = await fetchSharedSupportConversations(admin, {
        assigneeFilter,
        assignedConversationIds,
        limit: searchLimit,
      })
      const conversations = filterSupportAccountConversations(
        mergeConversationsById(data, sharedConversations),
        supportAccountId
      )

      const scopedConversations =
        role === 'supervisor' && scope === 'OWN'
          ? filterSupervisorOwnConversations(conversations)
          : conversations
      const hydratedConversations = await hydrateSharedGroupPreviews(admin, scopedConversations)
      const aliasedConversations = filterVisibleInboxConversations(
        dedupeVisibleInboxConversations(
          applyContactAliasesToConversations(hydratedConversations, aliases),
          requestedSquadFilter === 'ALL'
        ),
        {
          includeEmptyPrivateConversations,
          includeEmptySearchResults: true,
        }
      )

      const hydratedSettings = await hydrateConversationSettings(admin, user.id, aliasedConversations)

      return NextResponse.json(filterConversations(hydratedSettings, search))
    } catch (error) {
      console.error('[inbox conversations] search failed', {
        supportAccountId,
        search,
        requestedSquadFilter,
        matchedContactCount,
        error,
      })
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Erro ao buscar contatos.' },
        { status: 500 }
      )
    }
  }

  const scopedLimit = getAssigneeScopedLimit(limit, assignedConversationIds)

  let q = applySupportAccountFilter(
    admin
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .limit(scopedLimit),
    supportAccountId
  )

  if (requestedSquadFilter !== 'ALL') {
    q = q.eq('squad_id', requestedSquadFilter)
  } else if (accessibleSquadIds !== null) {
    q = q.in('squad_id', accessibleSquadIds)
  }

  q = applyAssigneeFilter(q, assigneeFilter, assignedConversationIds)

  let conversations: ConversationWithContact[] = []
  let recentMessageConversations: ConversationWithContact[] = []
  let sharedSupportConversations: ConversationWithContact[] = []
  let aliases: Awaited<ReturnType<typeof readContactAliasMap>>

  try {
    const [conversationResponse, recentConversations, sharedConversations, aliasMap] = await Promise.all([
      q,
      fetchRecentMessageConversations(admin, {
        accessibleSquadIds,
        requestedSquadFilter,
        assigneeFilter,
        assignedConversationIds,
        supportAccountId,
        limit: scopedLimit,
      }),
      fetchSharedSupportConversations(admin, {
        assigneeFilter,
        assignedConversationIds,
        limit: scopedLimit,
      }),
      readContactAliasMap(admin, user.id),
    ])

    if (conversationResponse.error) {
      return NextResponse.json({ error: conversationResponse.error.message }, { status: 500 })
    }

    conversations = filterSupportAccountConversations(
      (conversationResponse.data ?? []) as unknown as ConversationWithContact[],
      supportAccountId
    )
    recentMessageConversations = filterSupportAccountConversations(
      recentConversations,
      supportAccountId
    )
    sharedSupportConversations = filterSupportAccountConversations(
      sharedConversations,
      supportAccountId
    )
    aliases = aliasMap
  } catch (loadError) {
    return NextResponse.json(
      {
        error:
          loadError instanceof Error
            ? loadError.message
            : 'Erro ao buscar conversas.',
      },
      { status: 500 }
    )
  }

  const scopedConversations =
    role === 'supervisor' && scope === 'OWN'
      ? filterSupervisorOwnConversations(
          mergeConversationsById(
            mergeConversationsById(conversations, recentMessageConversations),
            sharedSupportConversations
          )
        )
      : mergeConversationsById(
          mergeConversationsById(conversations, recentMessageConversations),
          sharedSupportConversations
        )
  let hydratedConversations: ConversationWithContact[]

  try {
    hydratedConversations = await hydrateSharedGroupPreviews(admin, scopedConversations)
  } catch (hydrateError) {
    return NextResponse.json(
      {
        error:
          hydrateError instanceof Error
            ? hydrateError.message
            : 'Erro ao buscar historico compartilhado dos grupos.',
      },
      { status: 500 }
    )
  }

  const visibleConversations = filterVisibleInboxConversations(
    dedupeVisibleInboxConversations(
      applyContactAliasesToConversations(hydratedConversations, aliases),
      requestedSquadFilter === 'ALL'
    ),
    { includeEmptyPrivateConversations }
  )

  const hydratedSettings = await hydrateConversationSettings(admin, user.id, visibleConversations)

  return NextResponse.json(sortConversationsByActivity(hydratedSettings))
}
