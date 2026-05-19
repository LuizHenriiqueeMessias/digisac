import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { ConversationWithContact, MessageRow } from '@/types/inbox'
import { fetchManagedSquads } from '@/lib/auth/squad-access'
import { findMatchingContactIds } from '@/lib/inbox/contact-search'
import { chunkInboxIds } from '@/lib/inbox/id-chunks'
import {
  filterConversations,
  getConversationContactSquadDedupeKey,
  sortConversationsByActivity,
} from '@/lib/inbox/conversation-search'
import {
  getContactDisplayName,
  getFallbackGroupDisplayName,
  getSafeAvatarUrl,
  isGroupPhone,
  normalizeGroupPhone,
} from '@/lib/group-utils'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'
import {
  getSupportAccountQueryIds,
  isSquadAllowedForSelectedSupportAccount,
  isAllowedForSelectedSupportAccount,
  isSharedSupportGroupName,
  normalizeSupportAccountId,
  SHARED_SUPPORT_GROUP_NAME_OR_FILTER,
} from '@/lib/support-accounts'
import {
  filterEmptyConversations,
  filterVisibleInboxConversations,
} from '@/lib/inbox/conversation-visibility'
import {
  ASSIGNEE_FILTER_ALL,
  ASSIGNEE_FILTER_UNASSIGNED,
  normalizeAssigneeFilter,
} from '@/lib/inbox/assignee-filter'

export type InboxSupabaseClient = SupabaseClient<Database>
export { dedupeConversationsByContactSquad, filterConversations } from '@/lib/inbox/conversation-search'

export type InboxAssigneeMember = {
  userId: string
  fullName: string
  role: string | null
  squadIds: string[]
  squadNames: string[]
  isServiceResponsible?: boolean
  serviceResponsibleSquadIds?: string[]
}

type FetchAgentConversationsOptions = {
  includeEmptyPrivateConversations?: boolean
  includeEmptySearchResults?: boolean
}

const PAGE_SIZE = 50
const CONVERSATION_LIMIT = 1000
const SEARCH_SCAN_LIMIT = 1000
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
  last_message:messages(body, created_at, direction, media_type, media_url, edited_at, edited_by, edit_count, deleted_at, deleted_by, deleted_scope)
`

function getConversationSupportAccountLabel(
  supportAccountId: string | null | undefined
): string | null {
  if (supportAccountId === TIKTOK_SUPPORT_ACCOUNT_ID) {
    return 'TikTok'
  }

  if (supportAccountId === ADSCALE_SUPPORT_ACCOUNT_ID) {
    return 'ADSCALE'
  }

  return null
}

export function getInboxContactDisplayName(conversation: ConversationWithContact): string {
  const displayName = getContactDisplayName(conversation.contact?.name, conversation.contact?.phone)

  if (displayName !== 'Grupo' || !isGroupPhone(conversation.contact?.phone)) {
    return displayName
  }

  return getFallbackGroupDisplayName(
    conversation.contact?.phone,
    getConversationSupportAccountLabel(conversation.support_account_id)
  )
}

function normalizeConversation(conversation: ConversationWithContact): ConversationWithContact {
  if (!conversation.contact) {
    return conversation
  }

  return {
    ...conversation,
    contact: {
      ...conversation.contact,
      phone: normalizeGroupPhone(conversation.contact.phone),
      name: getInboxContactDisplayName(conversation),
      avatar_url: getSafeAvatarUrl(conversation.contact.avatar_url),
    },
  }
}

function filterSupportAccountConversations(
  conversations: ConversationWithContact[],
  supportAccountId: string
): ConversationWithContact[] {
  return conversations.filter((conversation) => {
    if (!isAllowedForSelectedSupportAccount(
      conversation.support_account_id,
      conversation.contact?.name,
      supportAccountId
    )) {
      return false
    }

    return (
      isSharedSupportGroupName(conversation.contact?.name) ||
      isSquadAllowedForSelectedSupportAccount(
        conversation.squad?.name,
        supportAccountId
      )
    )
  })
}

function dedupeSupportConversations(
  conversations: ConversationWithContact[]
): ConversationWithContact[] {
  const deduped = new Map<string, ConversationWithContact>()

  for (const conversation of sortConversationsByActivity(conversations)) {
    const sharedGroupPhone = isSharedSupportGroupName(conversation.contact?.name) &&
      isGroupPhone(conversation.contact?.phone)
      ? normalizeGroupPhone(conversation.contact?.phone)
      : null
    const key = sharedGroupPhone
      ? `shared-group:${sharedGroupPhone}`
      : getConversationContactSquadDedupeKey(conversation)

    if (!deduped.has(key)) {
      deduped.set(key, conversation)
    }
  }

  return Array.from(deduped.values())
}

type AssigneeFilterableQuery<T> = {
  eq: (column: string, value: string) => T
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

function applyAssigneeFilter<T extends AssigneeFilterableQuery<T>>(
  query: T,
  assigneeFilter: string | null | undefined
): T {
  const normalizedFilter = normalizeAssigneeFilter(assigneeFilter)

  if (normalizedFilter === ASSIGNEE_FILTER_ALL) {
    return query
  }

  if (normalizedFilter === ASSIGNEE_FILTER_UNASSIGNED) {
    return query.is('assigned_user_id', null)
  }

  return query.eq('assigned_user_id', normalizedFilter)
}

async function fetchSearchConversationBatches(
  supabase: InboxSupabaseClient,
  filters: {
    contactIds: string[]
    selectedSupportAccountId: string
    squadFilter: string | 'ALL'
    limit: number
    assigneeFilter?: string | null
  }
): Promise<ConversationWithContact[]> {
  const merged = new Map<string, ConversationWithContact>()

  for (const contactIdChunk of chunkInboxIds(filters.contactIds)) {
    let query = supabase
      .from('conversations')
      .select(CONVERSATION_SELECT)
      .eq('status', 'open')
      .in('contact_id', contactIdChunk)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false, referencedTable: 'messages' })
      .limit(1, { referencedTable: 'messages' })
      .limit(Math.max(filters.limit, SEARCH_SCAN_LIMIT))

    if (filters.squadFilter !== 'ALL') {
      query = query.eq('squad_id', filters.squadFilter)
    }

    query = applyAssigneeFilter(query, filters.assigneeFilter)

    const { data, error } = await query
    if (error) throw error

    for (const conversation of (data ?? []) as ConversationWithContact[]) {
      merged.set(conversation.id, conversation)
    }
  }

  return Array.from(merged.values())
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

async function fetchSharedSupportConversations(
  supabase: InboxSupabaseClient,
  filters: {
    limit: number
    assigneeFilter?: string | null
  }
): Promise<ConversationWithContact[]> {
  const { data: sharedContacts, error: sharedContactsError } = await supabase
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

  const merged = new Map<string, ConversationWithContact>()

  for (const contactIdChunk of chunkInboxIds(contactIds)) {
    let query = supabase
      .from('conversations')
      .select(CONVERSATION_SELECT)
      .eq('status', 'open')
      .in('contact_id', contactIdChunk)
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false, referencedTable: 'messages' })
      .limit(1, { referencedTable: 'messages' })
      .limit(filters.limit)

    query = applyAssigneeFilter(query, filters.assigneeFilter)

    const { data, error } = await query
    if (error) throw error

    for (const conversation of (data ?? []) as ConversationWithContact[]) {
      merged.set(conversation.id, conversation)
    }
  }

  return Array.from(merged.values())
}

function sortMessagesChronologically(messages: MessageRow[]): MessageRow[] {
  return [...messages].sort((left, right) => {
    const leftTime = left.created_at ? new Date(left.created_at).getTime() : 0
    const rightTime = right.created_at ? new Date(right.created_at).getTime() : 0
    const safeLeftTime = Number.isNaN(leftTime) ? 0 : leftTime
    const safeRightTime = Number.isNaN(rightTime) ? 0 : rightTime

    if (safeLeftTime !== safeRightTime) {
      return safeLeftTime - safeRightTime
    }

    return left.id.localeCompare(right.id)
  })
}

export async function fetchConversations(
  supabase: InboxSupabaseClient,
  squadFilter: string | 'ALL',
  limit = CONVERSATION_LIMIT,
  supportAccountId?: string | null,
  assigneeFilter?: string | null
): Promise<ConversationWithContact[]> {
  const selectedSupportAccountId = normalizeSupportAccountId(supportAccountId)
  let query = applySupportAccountFilter(
    supabase
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .limit(limit),
    selectedSupportAccountId
  )

  if (squadFilter !== 'ALL') {
    query = query.eq('squad_id', squadFilter)
  }

  query = applyAssigneeFilter(query, assigneeFilter)

  const [{ data, error }, sharedConversations] = await Promise.all([
    query,
    fetchSharedSupportConversations(supabase, {
      limit,
      assigneeFilter,
    }),
  ])
  if (error) throw error

  return sortConversationsByActivity(
    filterEmptyConversations(
      dedupeSupportConversations(
        filterSupportAccountConversations(
          mergeConversationsById(
            (data ?? []) as ConversationWithContact[],
            sharedConversations
          ).map(normalizeConversation),
          selectedSupportAccountId
        )
      )
    )
  )
}

export async function fetchConversationById(
  supabase: InboxSupabaseClient,
  conversationId: string,
  supportAccountId?: string | null
): Promise<ConversationWithContact | null> {
  const selectedSupportAccountId = normalizeSupportAccountId(supportAccountId)
  const query = supabase
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('id', conversationId)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .maybeSingle()
  const { data, error } = await query

  if (error) throw error

  if (!data) {
    return null
  }

  const conversation = normalizeConversation(data as ConversationWithContact)
  return isAllowedForSelectedSupportAccount(
    conversation.support_account_id,
    conversation.contact?.name,
    selectedSupportAccountId
  )
    ? conversation
    : null
}

export async function fetchMessagePage(
  supabase: InboxSupabaseClient,
  conversationId: string,
  cursor: string | null
): Promise<MessageRow[]> {
  let query = supabase
    .from('messages')
    .select(
      'id, conversation_id, body, direction, status, sender_name, external_id, created_at, media_type, media_url, edited_at, edited_by, original_body, edit_count, deleted_at, deleted_by, deleted_scope'
    )
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE)

  if (cursor) {
    query = query.lt('created_at', cursor)
  }

  const { data, error } = await query
  if (error) throw error

  return sortMessagesChronologically((data ?? []) as MessageRow[])
}

export async function searchConversations(
  supabase: InboxSupabaseClient,
  term: string,
  squadFilter: string | 'ALL' = 'ALL',
  limit = CONVERSATION_LIMIT,
  supportAccountId?: string | null,
  assigneeFilter?: string | null
): Promise<ConversationWithContact[]> {
  const trimmedTerm = term.trim()
  if (!trimmedTerm) {
    return []
  }

  const selectedSupportAccountId = normalizeSupportAccountId(supportAccountId)
  const contactIds = await findMatchingContactIds(
    supabase,
    trimmedTerm,
    selectedSupportAccountId
  )

  if (contactIds.length === 0) {
    return []
  }

  const [conversations, sharedConversations] = await Promise.all([
    fetchSearchConversationBatches(supabase, {
      contactIds,
      selectedSupportAccountId,
      squadFilter,
      limit,
      assigneeFilter,
    }),
    fetchSharedSupportConversations(supabase, {
      limit: Math.max(limit, SEARCH_SCAN_LIMIT),
      assigneeFilter,
    }),
  ])

  const normalizedConversations = filterVisibleInboxConversations(
    dedupeSupportConversations(
      filterSupportAccountConversations(
        mergeConversationsById(conversations, sharedConversations).map(normalizeConversation),
        selectedSupportAccountId
      )
    ),
    { includeEmptySearchResults: true }
  )

  return filterConversations(normalizedConversations, trimmedTerm)
}

export async function fetchUserSquads(
  supabase: InboxSupabaseClient,
  userId: string,
  canViewAllSquads: boolean
): Promise<Array<{ id: string; name: string }>> {
  if (canViewAllSquads) {
    const { data, error } = await supabase
      .from('squads')
      .select('id, name')
      .order('name')

    if (error) throw error
    return data ?? []
  }

  const { data, error } = await supabase
    .from('squad_members')
    .select('squad:squads(id, name)')
    .eq('user_id', userId)

  if (error) throw error

  return ((data ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((row: any) => row.squad)
    .filter(Boolean)) as Array<{ id: string; name: string }>
}

export async function fetchManagedUserSquads(
  supabase: InboxSupabaseClient,
  userId: string,
  userEmail?: string | null
): Promise<Array<{ id: string; name: string }>> {
  return fetchManagedSquads(supabase, userId, userEmail)
}

export async function fetchInboxAssignees(
  squadFilter: string | 'ALL',
  inboxScope: 'ALL' | 'OWN' = 'ALL',
  supportAccountId?: string | null
): Promise<InboxAssigneeMember[]> {
  const params = new URLSearchParams()
  if (squadFilter !== 'ALL') params.set('squadFilter', squadFilter)
  if (inboxScope === 'OWN') params.set('scope', 'OWN')
  params.set('supportAccountId', normalizeSupportAccountId(supportAccountId))

  const response = await fetch(`/api/inbox/assignees?${params}`)
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? 'Failed to fetch assignees')
  }

  return response.json() as Promise<InboxAssigneeMember[]>
}

export async function fetchAgentMessages(
  conversationId: string,
  cursor: string | null,
  inboxScope: 'ALL' | 'OWN' = 'ALL'
): Promise<MessageRow[]> {
  const params = new URLSearchParams()
  if (cursor) params.set('cursor', cursor)
  if (inboxScope === 'OWN') params.set('scope', 'OWN')

  const response = await fetch(`/api/inbox/messages/${conversationId}?${params}`)
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? 'Failed to fetch messages')
  }

  const messages = await response.json() as MessageRow[]
  return sortMessagesChronologically(messages)
}

export async function deleteAgentMessage(
  conversationId: string,
  messageId: string
): Promise<void> {
  const response = await fetch(`/api/conversations/${conversationId}/messages/${messageId}`, {
    method: 'DELETE',
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? 'Failed to delete message')
  }
}

export async function editAgentMessage(
  conversationId: string,
  messageId: string,
  text: string
): Promise<MessageRow> {
  const response = await fetch(`/api/conversations/${conversationId}/messages/${messageId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text }),
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? 'Failed to edit message')
  }

  return await response.json() as MessageRow
}

export async function fetchAgentConversations(
  squadFilter: string | 'ALL',
  search = '',
  inboxScope: 'ALL' | 'OWN' = 'ALL',
  limit = CONVERSATION_LIMIT,
  supportAccountId?: string | null,
  assigneeFilter?: string | null,
  options: FetchAgentConversationsOptions = {}
): Promise<ConversationWithContact[]> {
  const params = new URLSearchParams()
  if (squadFilter !== 'ALL') params.set('squadFilter', squadFilter)
  if (search.trim()) params.set('search', search.trim())
  if (inboxScope === 'OWN') params.set('scope', 'OWN')
  const normalizedAssigneeFilter = normalizeAssigneeFilter(assigneeFilter)
  if (normalizedAssigneeFilter !== ASSIGNEE_FILTER_ALL) {
    params.set('assigneeFilter', normalizedAssigneeFilter)
  }
  params.set('supportAccountId', normalizeSupportAccountId(supportAccountId))
  params.set('limit', String(limit))
  if (options.includeEmptyPrivateConversations) {
    params.set('includeEmptyPrivateConversations', '1')
  }

  const response = await fetch(`/api/inbox/conversations?${params}`)
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error ?? 'Failed to fetch conversations')
  }

  const selectedSupportAccountId = normalizeSupportAccountId(supportAccountId)
  const normalizedConversations = filterVisibleInboxConversations(
    dedupeSupportConversations(
      filterSupportAccountConversations(
        ((await response.json()) as ConversationWithContact[]).map(normalizeConversation),
        selectedSupportAccountId
      )
    ),
    {
      ...options,
      includeEmptySearchResults: options.includeEmptySearchResults || Boolean(search.trim()),
    }
  )

  return search.trim() ? normalizedConversations : sortConversationsByActivity(normalizedConversations)
}

export async function fetchAgentConversationById(
  conversationId: string,
  inboxScope: 'ALL' | 'OWN' = 'ALL',
  supportAccountId?: string | null
): Promise<ConversationWithContact | null> {
  const selectedSupportAccountId = normalizeSupportAccountId(supportAccountId)
  const params = new URLSearchParams()
  if (inboxScope === 'OWN') params.set('scope', 'OWN')
  params.set('supportAccountId', selectedSupportAccountId)
  const response = await fetch(`/api/inbox/conversations/${conversationId}?${params}`)

  if (response.status === 404 || response.status === 403) {
    return null
  }

  if (!response.ok) {
    throw new Error('Failed to fetch conversation')
  }

  const data = await response.json() as ConversationWithContact | null
  if (!data) {
    return null
  }

  const conversation = normalizeConversation(data)
  return isAllowedForSelectedSupportAccount(
    conversation.support_account_id,
    conversation.contact?.name,
    selectedSupportAccountId
  )
    ? conversation
    : null
}

export async function resetUnreadCount(
  supabase: InboxSupabaseClient,
  conversationId: string
): Promise<void> {
  const { error } = await supabase
    .from('conversations')
    .update({ unread_count: 0 })
    .eq('id', conversationId)

  if (error) throw error
}
