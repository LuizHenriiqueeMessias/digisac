import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseAgentInboxApi, resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { isGroupPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import { isSharedSupportGroupName } from '@/lib/support-accounts'
import {
  filterSharedGroupMessagesForSquad,
  mergeSharedGroupMessagePages,
  type SharedGroupMessageRow,
} from '@/lib/inbox/shared-group-history'
import { getOutboundPrefixSender } from '@/lib/inbox/message-format'
import {
  buildSenderDirectory,
  resolveSenderFromDirectory,
  type SenderDirectory,
} from '@/lib/inbox/sender-directory'

const PAGE_SIZE = 50
const FETCH_SCAN_LIMIT = PAGE_SIZE * 6
const MAX_SHARED_GROUP_SCAN_PAGES = 6
const MESSAGE_SELECT =
  'id, conversation_id, body, direction, status, sender_name, external_id, created_at, media_type, media_url, edited_at, edited_by, original_body, edit_count, deleted_at, deleted_by, deleted_scope'

type ConversationRecord = {
  id: string
  squad_id: string | null
  contact_id: string | null
  assigned_user_id?: string | null
  support_account_id: string
  squad?: SquadRelation
  contact:
    | { name: string | null; phone: string | null }
    | Array<{ name: string | null; phone: string | null }>
    | null
}

type SquadRelation = { name: string | null } | Array<{ name: string | null }> | null

type SenderProfileRecord = {
  user_id: string | null
  full_name: string | null
}

type SenderMembershipRecord = {
  user_id: string | null
  squad?: SquadRelation
  squads?: SquadRelation
}

type MessageRow = SharedGroupMessageRow & {
  id: string
  conversation_id: string
  body: string
  direction: string
  status: string
  sender_name: string | null
  external_id: string | null
  created_at: string
  media_type: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  media_url: string | null
  edited_at: string | null
  edited_by: string | null
  original_body: string | null
  edit_count: number
  deleted_at: string | null
  deleted_by: string | null
  deleted_scope: string | null
}

const SENDER_DIRECTORY_CACHE_TTL_MS = 60_000
let cachedSenderDirectory: { value: SenderDirectory; expiresAt: number } | null = null
let senderDirectoryPromise: Promise<SenderDirectory> | null = null

function extractContactPhone(
  contact: ConversationRecord['contact']
): string | null {
  if (!contact) {
    return null
  }

  return Array.isArray(contact) ? contact[0]?.phone ?? null : contact.phone ?? null
}

function extractContactName(
  contact: ConversationRecord['contact']
): string | null {
  if (!contact) {
    return null
  }

  return Array.isArray(contact) ? contact[0]?.name ?? null : contact.name ?? null
}

function extractSquadName(squad: SquadRelation): string | null {
  if (!squad) {
    return null
  }

  const squadName = Array.isArray(squad) ? squad[0]?.name : squad.name
  return squadName?.trim() || null
}

function normalizeDirection(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function senderCandidateNeedsDirectory(value: string | null | undefined): boolean {
  const normalized = value?.trim() ?? ''
  return Boolean(normalized && !normalized.includes('/'))
}

function messageNeedsSenderDirectory(message: MessageRow): boolean {
  if (normalizeDirection(message.direction) !== 'outbound') {
    return false
  }

  return (
    senderCandidateNeedsDirectory(message.sender_name) ||
    senderCandidateNeedsDirectory(getOutboundPrefixSender(message.body))
  )
}

function enrichMessageSenderNames(messages: MessageRow[], directory: SenderDirectory): MessageRow[] {
  return messages.map((message) => {
    if (normalizeDirection(message.direction) !== 'outbound') {
      return message
    }

    const bodySenderName = resolveSenderFromDirectory(
      getOutboundPrefixSender(message.body),
      directory
    )
    const persistedSenderName = resolveSenderFromDirectory(message.sender_name, directory)
    const senderName = bodySenderName ?? persistedSenderName ?? message.sender_name

    return senderName && senderName !== message.sender_name
      ? { ...message, sender_name: senderName }
      : message
  })
}

async function fetchSenderDirectory(
  admin: ReturnType<typeof createAdminClient>
): Promise<SenderDirectory> {
  const [profileResponse, membershipResponse] = await Promise.all([
    admin.from('profiles').select('user_id, full_name'),
    admin.from('squad_members').select('user_id, squad:squads(name)'),
  ])

  if (profileResponse.error) {
    throw profileResponse.error
  }

  if (membershipResponse.error) {
    throw membershipResponse.error
  }

  const profiles = (profileResponse.data ?? []) as SenderProfileRecord[]
  const memberships = (membershipResponse.data ?? []) as SenderMembershipRecord[]

  return buildSenderDirectory(
    profiles,
    memberships.map((membership) => ({
      user_id: membership.user_id,
      squad_name: extractSquadName((membership.squad ?? membership.squads ?? null) as SquadRelation),
    }))
  )
}

async function fetchCachedSenderDirectory(
  admin: ReturnType<typeof createAdminClient>
): Promise<SenderDirectory> {
  const now = Date.now()

  if (cachedSenderDirectory && cachedSenderDirectory.expiresAt > now) {
    return cachedSenderDirectory.value
  }

  if (senderDirectoryPromise) {
    return senderDirectoryPromise
  }

  senderDirectoryPromise = fetchSenderDirectory(admin)
    .then((directory) => {
      cachedSenderDirectory = {
        value: directory,
        expiresAt: Date.now() + SENDER_DIRECTORY_CACHE_TTL_MS,
      }
      return directory
    })
    .finally(() => {
      senderDirectoryPromise = null
    })

  return senderDirectoryPromise
}

async function fetchRelatedGroupContactIds(
  admin: ReturnType<typeof createAdminClient>,
  contactId: string,
  groupPhone: string,
  supportAccountId: string,
  sharedSupportGroup: boolean
): Promise<string[]> {
  const phoneVariants = getGroupPhoneVariants(groupPhone)
  if (phoneVariants.length === 0) {
    return [contactId]
  }

  let query = admin
    .from('contacts')
    .select('id')
    .in('phone', phoneVariants)

  if (!sharedSupportGroup) {
    query = query.eq('support_account_id', supportAccountId)
  }

  const { data, error } = await query

  if (error) {
    throw error
  }

  return Array.from(
    new Set([
      contactId,
      ...(data ?? [])
        .map((contact) => contact.id)
        .filter((relatedContactId): relatedContactId is string => Boolean(relatedContactId)),
    ])
  )
}

async function fetchMessagesForConversations(
  admin: ReturnType<typeof createAdminClient>,
  conversationIds: string[],
  cursor: string | null,
  direction?: 'inbound' | 'outbound',
  limit = FETCH_SCAN_LIMIT
): Promise<MessageRow[]> {
  if (conversationIds.length === 0) {
    return []
  }

  let query = admin
    .from('messages')
    .select(MESSAGE_SELECT)
    .in('conversation_id', conversationIds)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (cursor) {
    query = query.lt('created_at', cursor)
  }

  if (direction) {
    query = query.eq('direction', direction)
  }

  const { data, error } = await query
  if (error) {
    throw error
  }

  return (data ?? []) as MessageRow[]
}

function getOldestMessageCursor(messages: MessageRow[]): string | null {
  let oldestMessage: MessageRow | null = null
  let oldestTimestamp = Number.POSITIVE_INFINITY

  for (const message of messages) {
    const timestamp = new Date(message.created_at).getTime()
    if (Number.isNaN(timestamp)) {
      continue
    }

    if (timestamp < oldestTimestamp) {
      oldestTimestamp = timestamp
      oldestMessage = message
    }
  }

  return oldestMessage?.created_at ?? null
}

async function fetchVisibleMessagePage(options: {
  admin: ReturnType<typeof createAdminClient>
  conversationId: string
  siblingConversationIds: string[]
  cursor: string | null
  isGroupConversation: boolean
  currentSquadName: string | null
  includeAllSquadMessages?: boolean
  senderDirectory?: SenderDirectory | null
}): Promise<MessageRow[]> {
  if (!options.isGroupConversation) {
    const currentMessages = await fetchMessagesForConversations(
      options.admin,
      [options.conversationId],
      options.cursor,
      undefined,
      PAGE_SIZE
    )
    const visibleCurrentMessages =
      options.senderDirectory && currentMessages.some(messageNeedsSenderDirectory)
        ? enrichMessageSenderNames(currentMessages, options.senderDirectory)
        : currentMessages

    return mergeSharedGroupMessagePages({
      currentMessages: visibleCurrentMessages,
      siblingMessages: [],
      pageSize: PAGE_SIZE,
    })
  }

  const currentMessages: MessageRow[] = []
  const siblingMessages: MessageRow[] = []
  let scanCursor = options.cursor
  let mergedMessages: MessageRow[] = []

  for (let scanPage = 0; scanPage < MAX_SHARED_GROUP_SCAN_PAGES; scanPage += 1) {
    const [currentBatch, siblingBatch] = await Promise.all([
      fetchMessagesForConversations(
        options.admin,
        [options.conversationId],
        scanCursor,
        undefined,
        FETCH_SCAN_LIMIT
      ),
      options.siblingConversationIds.length > 0
        ? fetchMessagesForConversations(
            options.admin,
            options.siblingConversationIds,
            scanCursor,
            undefined,
            FETCH_SCAN_LIMIT
          )
        : Promise.resolve([]),
    ])

    const visibleCurrentBatch =
      options.senderDirectory && currentBatch.some(messageNeedsSenderDirectory)
        ? enrichMessageSenderNames(currentBatch, options.senderDirectory)
        : currentBatch
    const visibleSiblingBatch =
      options.senderDirectory && siblingBatch.some(messageNeedsSenderDirectory)
        ? enrichMessageSenderNames(siblingBatch, options.senderDirectory)
        : siblingBatch

    currentMessages.push(
      ...(options.includeAllSquadMessages
        ? visibleCurrentBatch
        : filterSharedGroupMessagesForSquad(visibleCurrentBatch, options.currentSquadName))
    )
    siblingMessages.push(
      ...(options.includeAllSquadMessages
        ? visibleSiblingBatch
        : filterSharedGroupMessagesForSquad(visibleSiblingBatch, options.currentSquadName))
    )

    mergedMessages = mergeSharedGroupMessagePages({
      currentMessages,
      siblingMessages,
      pageSize: PAGE_SIZE,
    })

    if (mergedMessages.length >= PAGE_SIZE) {
      return mergedMessages
    }

    const fetchedMessages = [...currentBatch, ...siblingBatch]
    const mayHaveOlderMessages =
      currentBatch.length === FETCH_SCAN_LIMIT ||
      siblingBatch.length === FETCH_SCAN_LIMIT

    if (fetchedMessages.length === 0 || !mayHaveOlderMessages) {
      return mergedMessages
    }

    const nextCursor = getOldestMessageCursor(fetchedMessages)
    if (!nextCursor || nextCursor === scanCursor) {
      return mergedMessages
    }

    scanCursor = nextCursor
  }

  return mergedMessages
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ conversationId: string }> }
) {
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

  const { conversationId } = await params
  const { searchParams } = new URL(request.url)
  const cursor = searchParams.get('cursor')
  const scope = searchParams.get('scope') === 'OWN' ? 'OWN' : 'ALL'

  const admin = createAdminClient()

  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, support_account_id, contact:contacts(name, phone), squad:squads(name)')
    .eq('id', conversationId)
    .maybeSingle<ConversationRecord>()

  if (conversationError) {
    return NextResponse.json({ error: conversationError.message }, { status: 500 })
  }

  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const contactPhone = extractContactPhone(conversation.contact)
  const contactName = extractContactName(conversation.contact)
  const isGroupConversation = isGroupPhone(contactPhone)
  const isSharedGroupConversation =
    isGroupConversation && isSharedSupportGroupName(contactName)
  const hasAccess = isSharedGroupConversation || await userHasConversationAccess(
    admin,
    user.id,
    role,
    conversation,
    {
      userEmail: user.email,
      supervisorScope: scope,
    }
  )
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const relatedConversationIds = [conversationId]

  if (conversation.contact_id && conversation.squad_id) {
    let relatedContactIds = [conversation.contact_id]

    if (isGroupConversation && contactPhone) {
      try {
        relatedContactIds = await fetchRelatedGroupContactIds(
          admin,
          conversation.contact_id,
          contactPhone,
          conversation.support_account_id,
          isSharedGroupConversation
        )
      } catch (relatedContactError) {
        return NextResponse.json(
          {
            error:
              relatedContactError instanceof Error
                ? relatedContactError.message
                : 'Erro ao buscar grupos relacionados.',
          },
          { status: 500 }
        )
      }
    }

    let relatedQuery = admin
      .from('conversations')
      .select('id')
      .in('contact_id', relatedContactIds)
      .limit(200)

    if (!isSharedGroupConversation) {
      relatedQuery = relatedQuery.eq('support_account_id', conversation.support_account_id)
    }

    if (!isGroupConversation) {
      relatedQuery = relatedQuery.eq('status', 'open').eq('squad_id', conversation.squad_id)
    }

    const { data: relatedConversations, error: relatedConversationsError } = await relatedQuery

    if (relatedConversationsError) {
      return NextResponse.json({ error: relatedConversationsError.message }, { status: 500 })
    }

    relatedConversationIds.push(
      ...((relatedConversations ?? [])
        .map((relatedConversation) => relatedConversation.id)
        .filter((relatedConversationId): relatedConversationId is string =>
          Boolean(relatedConversationId)
        ))
    )
  }

  const uniqueRelatedConversationIds = Array.from(new Set(relatedConversationIds))
  const siblingConversationIds = uniqueRelatedConversationIds.filter((id) => id !== conversationId)
  const currentSquadName = isSharedGroupConversation
    ? null
    : extractSquadName(conversation.squad ?? null)

  try {
    const senderDirectory = isGroupConversation ? await fetchCachedSenderDirectory(admin) : null
    const mergedMessages = await fetchVisibleMessagePage({
      admin,
      conversationId,
      siblingConversationIds,
      cursor,
      isGroupConversation,
      currentSquadName,
      includeAllSquadMessages: isSharedGroupConversation,
      senderDirectory,
    })

    if (senderDirectory) {
      return NextResponse.json(mergedMessages)
    }

    if (!mergedMessages.some(messageNeedsSenderDirectory)) {
      return NextResponse.json(mergedMessages)
    }

    const resolvedSenderDirectory = await fetchCachedSenderDirectory(admin)

    return NextResponse.json(enrichMessageSenderNames(mergedMessages, resolvedSenderDirectory))
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao carregar mensagens.' },
      { status: 500 }
    )
  }
}
