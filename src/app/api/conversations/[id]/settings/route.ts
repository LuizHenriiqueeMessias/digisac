import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { isGroupPhone, normalizeGroupPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import {
  fetchConversationAssignableMembers,
  readConversationAssignedProfiles,
  replaceConversationAssignees,
  toggleConversationAssignee,
} from '@/lib/inbox/conversation-settings'

type SettingsPayload = {
  isPinned?: boolean
  isMuted?: boolean
  assignedUserId?: string | null
  assignedUserIds?: string[]
  toggleAssignedUserId?: string
  clearAssignees?: boolean
}

type ConversationRow = {
  id: string
  squad_id: string
  contact_id: string
  assigned_user_id?: string | null
  status?: string | null
  contact?: ConversationContactRow | ConversationContactRow[] | null
}

type ConversationContactRow = {
  id: string
  name: string | null
  phone: string
  support_account_id: string | null
}

type MondayResponsibleBoardRow = {
  id: string
  squad_id: string
  responsible_user_id: string | null
  responsible_name: string
  monday_board_id: string
  enabled: boolean
}

type MondayInteractionProvisionResponse = {
  ok?: boolean
  summary?: {
    candidateDates?: string[]
    createdItems?: unknown[]
    skippedItems?: unknown[]
    failures?: number
    failureReasons?: string[]
  }
  error?: string
  reason?: string
}

type MondayInteractionRemovalResponse = {
  ok?: boolean
  summary?: {
    candidateDates?: string[]
    archivedItems?: unknown[]
    skippedItems?: unknown[]
    failures?: number
    failureReasons?: string[]
  }
  error?: string
  reason?: string
}

type MondayInteractionAssignmentResult = {
  configured: boolean
  responsibleBoardId: string | null
  responsibleName: string | null
  mondayBoardId: string | null
  provisionedInteractionItems: number
  skippedInteractionItems: number
  provisionWarning: string | null
}

type MondayInteractionLinkRow = {
  contact_id: string | null
  squad_id: string | null
  group_name: string | null
  responsible_board_id: string | null
  monday_interaction_responsible_boards:
    | MondayResponsibleBoardRow
    | MondayResponsibleBoardRow[]
    | null
}

function normalizeBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function normalizeAssignedUserId(value: unknown): string | null | undefined {
  if (value === null) {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeAssignedUserIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }

  return Array.from(
    new Set(
      value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
    )
  )
}

function normalizeToggleAssignedUserId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

async function getAuthenticatedContext() {
  const supabase = await createClient()
  const [
    {
      data: { user },
    },
    { data: sessionData },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase.auth.getSession(),
  ])

  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  return {
    supabase,
    user,
    actorName: profile?.full_name ?? null,
    role: resolveAppRole(profile?.role, user.email),
    accessToken: sessionData.session?.access_token ?? null,
  }
}

async function fetchConversation(
  admin: ReturnType<typeof createAdminClient>,
  conversationId: string
): Promise<ConversationRow | null> {
  const { data, error } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, status, contact:contacts(id, name, phone, support_account_id)')
    .eq('id', conversationId)
    .maybeSingle()

  if (error) {
    throw error
  }

  return data as ConversationRow | null
}

async function readPreference(
  admin: ReturnType<typeof createAdminClient>,
  conversationId: string,
  userId: string
) {
  const { data, error } = await admin
    .from('conversation_user_preferences')
    .select('is_pinned, is_muted')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) {
    throw error
  }

  return {
    isPinned: data?.is_pinned === true,
    isMuted: data?.is_muted === true,
  }
}

function toResponseAssignedProfiles(
  profiles: Array<{ user_id: string; full_name: string }>
) {
  return profiles.map((profile) => ({
    userId: profile.user_id,
    fullName: profile.full_name,
  }))
}

function getPrimaryAssignedProfile(
  profiles: Array<{ user_id: string; full_name: string }>
) {
  const profile = profiles[0]
  return profile
    ? {
        userId: profile.user_id,
        fullName: profile.full_name,
      }
    : null
}

function firstRelation<T>(relation: T | T[] | null | undefined): T | null {
  if (Array.isArray(relation)) {
    return relation[0] ?? null
  }

  return relation ?? null
}

function getConversationContact(conversation: ConversationRow): ConversationContactRow | null {
  return firstRelation(conversation.contact)
}

function normalizePersonKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function isLikelySameResponsibleName(
  boardName: string | null | undefined,
  profileName: string | null | undefined
): boolean {
  const boardKey = normalizePersonKey(boardName)
  const profileKey = normalizePersonKey(profileName)

  if (!boardKey || !profileKey) {
    return false
  }

  if (boardKey === profileKey) {
    return true
  }

  const boardFirstName = boardKey.split(' ')[0]
  const profileFirstName = profileKey.split(' ')[0]
  return Boolean(boardFirstName && profileFirstName && boardFirstName === profileFirstName)
}

function isMissingMondayInteractionTableError(error: { message?: string } | null) {
  return /monday_interaction_(?:responsible_boards|group_links)|schema cache|does not exist/i.test(
    error?.message ?? ''
  )
}

function getWebhookApiBaseUrl(): string {
  return (process.env.DIGISAC_WEBHOOK_API_URL?.trim() || 'https://api.sdrelevate.tech')
    .replace(/\/+$/, '')
}

async function requestMondayInteractionProvision(params: {
  accessToken: string
  boardId: string
  groupName: string
}): Promise<MondayInteractionProvisionResponse> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 20_000)

  try {
    const response = await fetch(`${getWebhookApiBaseUrl()}/webhook/admin/monday/interactions/provision`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        boardId: params.boardId,
        groupName: params.groupName,
      }),
      cache: 'no-store',
      signal: controller.signal,
    })

    const payload = await response.json().catch(() => null) as MondayInteractionProvisionResponse | null
    if (!response.ok || !payload) {
      return {
        ok: false,
        error: payload?.error ?? 'provision_failed',
        reason: payload?.reason ?? 'Nao foi possivel provisionar os itens futuros no Monday.',
      }
    }

    return payload
  } catch (error) {
    return {
      ok: false,
      error: 'vps_unreachable',
      reason: error instanceof Error ? error.message : String(error),
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

async function requestMondayInteractionRemoval(params: {
  accessToken: string
  boardId: string
  groupName: string
}): Promise<MondayInteractionRemovalResponse> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 20_000)

  try {
    const response = await fetch(`${getWebhookApiBaseUrl()}/webhook/admin/monday/interactions/remove`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        boardId: params.boardId,
        groupName: params.groupName,
      }),
      cache: 'no-store',
      signal: controller.signal,
    })

    const payload = await response.json().catch(() => null) as MondayInteractionRemovalResponse | null
    if (!response.ok || !payload) {
      return {
        ok: false,
        error: payload?.error ?? 'removal_failed',
        reason: payload?.reason ?? 'Nao foi possivel remover os itens futuros no Monday.',
      }
    }

    return payload
  } catch (error) {
    return {
      ok: false,
      error: 'vps_unreachable',
      reason: error instanceof Error ? error.message : String(error),
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

async function fetchMondayResponsibleBoardsForSquad(
  admin: ReturnType<typeof createAdminClient>,
  squadId: string
): Promise<MondayResponsibleBoardRow[]> {
  const { data, error } = await admin
    .from('monday_interaction_responsible_boards')
    .select('id, squad_id, responsible_user_id, responsible_name, monday_board_id, enabled')
    .eq('squad_id', squadId)
    .eq('enabled', true)
    .order('responsible_name')

  if (error) {
    if (isMissingMondayInteractionTableError(error)) {
      return []
    }

    throw error
  }

  return (data ?? []) as MondayResponsibleBoardRow[]
}

async function resolveRelatedGroupContactIds(
  admin: ReturnType<typeof createAdminClient>,
  contact: ConversationContactRow
): Promise<string[]> {
  const normalizedPhone = normalizeGroupPhone(contact.phone)
  const phoneVariants = getGroupPhoneVariants(contact.phone)

  if (!normalizedPhone || phoneVariants.length === 0) {
    return [contact.id]
  }

  const phoneFilters = phoneVariants.map((phone) => `phone.eq.${phone}`)
  let query = admin
    .from('contacts')
    .select('id')
    .or([`id.eq.${contact.id}`, ...phoneFilters].join(','))

  if (contact.support_account_id) {
    query = query.eq('support_account_id', contact.support_account_id)
  }

  const { data, error } = await query
  if (error) {
    throw error
  }

  return Array.from(new Set([contact.id, ...((data ?? []) as Array<{ id: string }>).map((row) => row.id)]))
}

function findResponsibleBoardForAssignee(
  boards: MondayResponsibleBoardRow[],
  assignedProfile: { user_id: string; full_name: string }
): MondayResponsibleBoardRow | null {
  return (
    boards.find((board) => board.responsible_user_id === assignedProfile.user_id) ??
    boards.find((board) => isLikelySameResponsibleName(board.responsible_name, assignedProfile.full_name)) ??
    null
  )
}

async function persistMondayInteractionLinks(params: {
  admin: ReturnType<typeof createAdminClient>
  relatedContactIds: string[]
  squadId: string
  responsibleBoard: MondayResponsibleBoardRow
  groupName: string | null
  userId: string
}) {
  const rows = params.relatedContactIds.map((contactId) => ({
    contact_id: contactId,
    squad_id: params.squadId,
    responsible_board_id: params.responsibleBoard.id,
    group_name: params.groupName,
    enabled: true,
    created_by: params.userId,
    updated_by: params.userId,
  }))

  const { error } = await params.admin
    .from('monday_interaction_group_links')
    .upsert(rows, { onConflict: 'contact_id,squad_id' })

  if (error && !isMissingMondayInteractionTableError(error)) {
    throw error
  }
}

async function removePersistedMondayInteractionLinks(params: {
  admin: ReturnType<typeof createAdminClient>
  relatedContactIds: string[]
  squadId: string
}) {
  const { error } = await params.admin
    .from('monday_interaction_group_links')
    .delete()
    .in('contact_id', params.relatedContactIds)
    .eq('squad_id', params.squadId)

  if (error && !isMissingMondayInteractionTableError(error)) {
    throw error
  }
}

async function fetchPersistedMondayInteractionLinks(params: {
  admin: ReturnType<typeof createAdminClient>
  relatedContactIds: string[]
  squadId: string
}): Promise<Array<{
  contactId: string
  groupName: string | null
  responsibleBoard: MondayResponsibleBoardRow
}>> {
  const { data, error } = await params.admin
    .from('monday_interaction_group_links')
    .select(`
      contact_id,
      squad_id,
      group_name,
      responsible_board_id,
      monday_interaction_responsible_boards(
        id,
        squad_id,
        responsible_user_id,
        responsible_name,
        monday_board_id,
        enabled
      )
    `)
    .in('contact_id', params.relatedContactIds)
    .eq('squad_id', params.squadId)
    .eq('enabled', true)

  if (error) {
    if (isMissingMondayInteractionTableError(error)) {
      return []
    }

    throw error
  }

  const links: Array<{
    contactId: string
    groupName: string | null
    responsibleBoard: MondayResponsibleBoardRow
  }> = []
  const seenBoards = new Set<string>()

  for (const row of (data ?? []) as MondayInteractionLinkRow[]) {
    const responsibleBoard = firstRelation(row.monday_interaction_responsible_boards)
    if (!row.contact_id || !responsibleBoard?.monday_board_id || seenBoards.has(responsibleBoard.id)) {
      continue
    }

    seenBoards.add(responsibleBoard.id)
    links.push({
      contactId: row.contact_id,
      groupName: row.group_name,
      responsibleBoard,
    })
  }

  return links
}

async function requestAndAuditMondayInteractionRemoval(params: {
  admin: ReturnType<typeof createAdminClient>
  accessToken: string | null
  conversation: ConversationRow
  contact: ConversationContactRow
  relatedContactIds: string[]
  links: Array<{
    groupName: string | null
    responsibleBoard: MondayResponsibleBoardRow
  }>
  actor: {
    userId: string
    email?: string | null
    name: string | null
    role: string
  }
  assignedProfile?: { user_id: string; full_name: string } | null
}): Promise<{
  removedInteractionItems: number
  skippedInteractionItems: number
  removalWarning: string | null
}> {
  let removedInteractionItems = 0
  let skippedInteractionItems = 0
  const warnings: string[] = []

  for (const link of params.links) {
    const groupName = link.groupName?.trim() || params.contact.name?.trim() || normalizeGroupPhone(params.contact.phone) || params.contact.id
    const removal = params.accessToken
      ? await requestMondayInteractionRemoval({
          accessToken: params.accessToken,
          boardId: link.responsibleBoard.monday_board_id,
          groupName,
        })
      : {
          ok: false,
          error: 'missing_session_token',
          reason: 'Sessao sem token para chamar o webhook.',
        } satisfies MondayInteractionRemovalResponse

    removedInteractionItems += removal.summary?.archivedItems?.length ?? 0
    skippedInteractionItems += removal.summary?.skippedItems?.length ?? 0

    const removalWarning = removal.ok === false || (removal.summary?.failures ?? 0) > 0
      ? removal.reason ?? removal.error ?? 'Nao foi possivel remover todos os itens futuros no Monday.'
      : null

    if (removalWarning) {
      warnings.push(removalWarning)
    }

    await writeAuditEvent(params.admin, {
      actor: params.actor,
      action: 'group.monday_interaction.removal',
      entityType: 'group',
      entityId: params.contact.id,
      conversationId: params.conversation.id,
      squadId: params.conversation.squad_id,
      targetUserId: params.assignedProfile?.user_id ?? null,
      status: removalWarning ? 'failure' : 'success',
      metadata: {
        contactId: params.contact.id,
        relatedContactIds: params.relatedContactIds,
        groupName,
        squadId: params.conversation.squad_id,
        assignedUserId: params.assignedProfile?.user_id,
        assignedUserName: params.assignedProfile?.full_name,
        responsibleBoardId: link.responsibleBoard.id,
        responsibleName: link.responsibleBoard.responsible_name,
        mondayBoardId: link.responsibleBoard.monday_board_id,
        candidateDates: removal.summary?.candidateDates,
        archivedItems: removal.summary?.archivedItems?.length,
        skippedItems: removal.summary?.skippedItems?.length,
        failures: removal.summary?.failures,
        failureReasons: removal.summary?.failureReasons,
        error: removal.error,
        reason: removalWarning,
      },
    })
  }

  return {
    removedInteractionItems,
    skippedInteractionItems,
    removalWarning: warnings[0] ?? null,
  }
}

async function provisionMondayInteractionForAssignee(params: {
  admin: ReturnType<typeof createAdminClient>
  accessToken: string | null
  conversation: ConversationRow
  assignedProfile: { user_id: string; full_name: string }
  actor: {
    userId: string
    email?: string | null
    name: string | null
    role: string
  }
}): Promise<MondayInteractionAssignmentResult | null> {
  const contact = getConversationContact(params.conversation)
  if (!contact || !isGroupPhone(contact.phone)) {
    return null
  }

  try {
    const relatedContactIds = await resolveRelatedGroupContactIds(params.admin, contact)
    const existingInteractionLinks = await fetchPersistedMondayInteractionLinks({
      admin: params.admin,
      relatedContactIds,
      squadId: params.conversation.squad_id,
    })
    const responsibleBoards = await fetchMondayResponsibleBoardsForSquad(params.admin, params.conversation.squad_id)
    const responsibleBoard = findResponsibleBoardForAssignee(responsibleBoards, params.assignedProfile)

    if (!responsibleBoard) {
      await removePersistedMondayInteractionLinks({
        admin: params.admin,
        relatedContactIds,
        squadId: params.conversation.squad_id,
      })
      const removal = await requestAndAuditMondayInteractionRemoval({
        admin: params.admin,
        accessToken: params.accessToken,
        conversation: params.conversation,
        contact,
        relatedContactIds,
        links: existingInteractionLinks,
        actor: params.actor,
        assignedProfile: params.assignedProfile,
      })

      return {
        configured: false,
        responsibleBoardId: null,
        responsibleName: null,
        mondayBoardId: null,
        provisionedInteractionItems: 0,
        skippedInteractionItems: removal.skippedInteractionItems,
        provisionWarning: removal.removalWarning ?? 'Nao encontrei um quadro do Monday para esse responsavel.',
      }
    }

    const linksToRemove = existingInteractionLinks.filter(
      (link) => link.responsibleBoard.id !== responsibleBoard.id
    )
    const groupName = contact.name?.trim() || normalizeGroupPhone(contact.phone) || contact.id

    await persistMondayInteractionLinks({
      admin: params.admin,
      relatedContactIds,
      squadId: params.conversation.squad_id,
      responsibleBoard,
      groupName,
      userId: params.actor.userId,
    })

    await writeAuditEvent(params.admin, {
      actor: params.actor,
      action: 'group.monday_interaction.updated',
      entityType: 'group',
      entityId: contact.id,
      conversationId: params.conversation.id,
      squadId: params.conversation.squad_id,
      targetUserId: params.assignedProfile.user_id,
      metadata: {
        contactId: contact.id,
        relatedContactIds,
        groupName,
        groupPhone: normalizeGroupPhone(contact.phone),
        squadId: params.conversation.squad_id,
        assignedUserId: params.assignedProfile.user_id,
        assignedUserName: params.assignedProfile.full_name,
        responsibleBoardId: responsibleBoard.id,
        responsibleName: responsibleBoard.responsible_name,
        mondayBoardId: responsibleBoard.monday_board_id,
        autoConfiguredFromAssignee: true,
      },
    })

    const provision = params.accessToken
      ? await requestMondayInteractionProvision({
          accessToken: params.accessToken,
          boardId: responsibleBoard.monday_board_id,
          groupName,
        })
      : {
          ok: false,
          error: 'missing_session_token',
          reason: 'Sessao sem token para chamar o webhook.',
        } satisfies MondayInteractionProvisionResponse

    const provisionWarning = provision.ok === false || (provision.summary?.failures ?? 0) > 0
      ? provision.reason ?? provision.error ?? 'Nao foi possivel provisionar todos os itens futuros no Monday.'
      : null

    const removal = await requestAndAuditMondayInteractionRemoval({
      admin: params.admin,
      accessToken: params.accessToken,
      conversation: params.conversation,
      contact,
      relatedContactIds,
      links: linksToRemove,
      actor: params.actor,
      assignedProfile: params.assignedProfile,
    })

    if (provisionWarning) {
      await writeAuditEvent(params.admin, {
        actor: params.actor,
        action: 'group.monday_interaction.provision',
        entityType: 'group',
        entityId: contact.id,
        conversationId: params.conversation.id,
        squadId: params.conversation.squad_id,
        targetUserId: params.assignedProfile.user_id,
        status: 'failure',
        metadata: {
          contactId: contact.id,
          relatedContactIds,
          groupName,
          squadId: params.conversation.squad_id,
          assignedUserId: params.assignedProfile.user_id,
          assignedUserName: params.assignedProfile.full_name,
          responsibleBoardId: responsibleBoard.id,
          responsibleName: responsibleBoard.responsible_name,
          mondayBoardId: responsibleBoard.monday_board_id,
          candidateDates: provision.summary?.candidateDates,
          createdItems: provision.summary?.createdItems?.length,
          skippedItems: provision.summary?.skippedItems?.length,
          failures: provision.summary?.failures,
          failureReasons: provision.summary?.failureReasons,
          error: provision.error,
          reason: provisionWarning,
        },
      })
    }

    return {
      configured: true,
      responsibleBoardId: responsibleBoard.id,
      responsibleName: responsibleBoard.responsible_name,
      mondayBoardId: responsibleBoard.monday_board_id,
      provisionedInteractionItems: provision.summary?.createdItems?.length ?? 0,
      skippedInteractionItems: (provision.summary?.skippedItems?.length ?? 0) + removal.skippedInteractionItems,
      provisionWarning: provisionWarning ?? removal.removalWarning,
    }
  } catch (error) {
    return {
      configured: false,
      responsibleBoardId: null,
      responsibleName: null,
      mondayBoardId: null,
      provisionedInteractionItems: 0,
      skippedInteractionItems: 0,
      provisionWarning: error instanceof Error ? error.message : 'Nao foi possivel configurar a cadencia automaticamente.',
    }
  }
}

async function removeMondayInteractionForConversation(params: {
  admin: ReturnType<typeof createAdminClient>
  accessToken: string | null
  conversation: ConversationRow
  actor: {
    userId: string
    email?: string | null
    name: string | null
    role: string
  }
}): Promise<MondayInteractionAssignmentResult | null> {
  const contact = getConversationContact(params.conversation)
  if (!contact || !isGroupPhone(contact.phone)) {
    return null
  }

  try {
    const relatedContactIds = await resolveRelatedGroupContactIds(params.admin, contact)
    const existingInteractionLinks = await fetchPersistedMondayInteractionLinks({
      admin: params.admin,
      relatedContactIds,
      squadId: params.conversation.squad_id,
    })

    await removePersistedMondayInteractionLinks({
      admin: params.admin,
      relatedContactIds,
      squadId: params.conversation.squad_id,
    })

    await writeAuditEvent(params.admin, {
      actor: params.actor,
      action: 'group.monday_interaction.updated',
      entityType: 'group',
      entityId: contact.id,
      conversationId: params.conversation.id,
      squadId: params.conversation.squad_id,
      metadata: {
        contactId: contact.id,
        relatedContactIds,
        groupName: contact.name,
        groupPhone: normalizeGroupPhone(contact.phone),
        squadId: params.conversation.squad_id,
        responsibleBoardId: null,
        autoRemovedFromAssignee: true,
      },
    })

    const removal = await requestAndAuditMondayInteractionRemoval({
      admin: params.admin,
      accessToken: params.accessToken,
      conversation: params.conversation,
      contact,
      relatedContactIds,
      links: existingInteractionLinks,
      actor: params.actor,
      assignedProfile: null,
    })

    return {
      configured: false,
      responsibleBoardId: null,
      responsibleName: null,
      mondayBoardId: null,
      provisionedInteractionItems: 0,
      skippedInteractionItems: removal.skippedInteractionItems,
      provisionWarning: removal.removalWarning,
    }
  } catch (error) {
    return {
      configured: false,
      responsibleBoardId: null,
      responsibleName: null,
      mondayBoardId: null,
      provisionedInteractionItems: 0,
      skippedInteractionItems: 0,
      provisionWarning: error instanceof Error ? error.message : 'Nao foi possivel remover a cadencia automaticamente.',
    }
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getAuthenticatedContext()
  if ('error' in context) return context.error

  const { id: conversationId } = await params
  const requestedSquadFilter = request.nextUrl.searchParams.get('squadFilter')
  const admin = createAdminClient()

  try {
    const conversation = await fetchConversation(admin, conversationId)
    if (!conversation) {
      return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 })
    }

    const hasAccess = await userHasConversationAccess(admin, context.user.id, context.role, conversation, {
      userEmail: context.user.email,
    })

    if (!hasAccess) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const [preference, assignable, assignedProfiles] = await Promise.all([
      readPreference(admin, conversation.id, context.user.id),
      fetchConversationAssignableMembers(admin, {
        conversationSquadId: conversation.squad_id,
        userId: context.user.id,
        role: context.role,
        requestedSquadFilter,
      }),
      readConversationAssignedProfiles(admin, conversation.id, conversation.assigned_user_id),
    ])
    const responseAssignedProfiles = toResponseAssignedProfiles(assignedProfiles)

    return NextResponse.json({
      conversationId: conversation.id,
      isPinned: preference.isPinned,
      isMuted: preference.isMuted,
      assignedUserId: assignedProfiles[0]?.user_id ?? conversation.assigned_user_id ?? null,
      assignedUserIds: assignedProfiles.map((profile) => profile.user_id),
      assignedProfile: getPrimaryAssignedProfile(assignedProfiles),
      assignedProfiles: responseAssignedProfiles,
      assignableSquadId: assignable.squadId,
      assignableSquadName: assignable.squadName,
      usesServiceResponsibleRoster: assignable.usesServiceResponsibleRoster,
      canClearAssignee: context.role !== 'agent',
      members: assignable.members,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao carregar opcoes da conversa.' },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getAuthenticatedContext()
  if ('error' in context) return context.error

  const body = (await request.json().catch(() => ({}))) as SettingsPayload
  const nextPinned = normalizeBoolean(body.isPinned)
  const nextMuted = normalizeBoolean(body.isMuted)
  const nextAssignedUserId = normalizeAssignedUserId(body.assignedUserId)
  const nextAssignedUserIds = normalizeAssignedUserIds(body.assignedUserIds)
  const toggleAssignedUserId = normalizeToggleAssignedUserId(body.toggleAssignedUserId)
  const clearAssignees = body.clearAssignees === true
  const assigneeChanged =
    clearAssignees ||
    nextAssignedUserId !== undefined ||
    nextAssignedUserIds !== undefined ||
    toggleAssignedUserId !== undefined

  if (
    nextPinned === undefined &&
    nextMuted === undefined &&
    nextAssignedUserId === undefined &&
    nextAssignedUserIds === undefined &&
    toggleAssignedUserId === undefined &&
    !clearAssignees
  ) {
    return NextResponse.json({ error: 'Nenhuma alteracao informada.' }, { status: 400 })
  }

  const { id: conversationId } = await params
  const requestedSquadFilter = request.nextUrl.searchParams.get('squadFilter')
  const admin = createAdminClient()

  try {
    const conversation = await fetchConversation(admin, conversationId)
    if (!conversation) {
      return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 })
    }

    const hasAccess = await userHasConversationAccess(admin, context.user.id, context.role, conversation, {
      userEmail: context.user.email,
    })

    if (!hasAccess) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const assignable = await fetchConversationAssignableMembers(admin, {
      conversationSquadId: conversation.squad_id,
      userId: context.user.id,
      role: context.role,
      requestedSquadFilter,
    })
    const members = assignable.members

    const requestedAssigneeIds = Array.from(
      new Set([
        ...(nextAssignedUserId !== undefined && nextAssignedUserId !== null ? [nextAssignedUserId] : []),
        ...(nextAssignedUserIds ?? []),
        ...(toggleAssignedUserId ? [toggleAssignedUserId] : []),
      ])
    )

    if (context.role === 'agent' && requestedAssigneeIds.some((assignedUserId) => assignedUserId !== context.user.id)) {
      return NextResponse.json(
        { error: 'Atendente so pode alterar a propria tag nesta conversa.' },
        { status: 403 }
      )
    }

    if (context.role === 'agent' && clearAssignees) {
      return NextResponse.json(
        { error: 'Atendente nao pode remover todas as tags desta conversa.' },
        { status: 403 }
      )
    }

    if (
      requestedAssigneeIds.length > 0 &&
      requestedAssigneeIds.some((assignedUserId) => !members.some((member) => member.userId === assignedUserId))
    ) {
      return NextResponse.json(
        {
          error: assignable.usesServiceResponsibleRoster
            ? 'Esse atendente nao esta como responsavel oficial deste squad.'
            : 'Esse atendente nao faz parte do squad desta conversa.',
        },
        { status: 400 }
      )
    }

    if (nextPinned !== undefined || nextMuted !== undefined) {
      const currentPreference = await readPreference(admin, conversation.id, context.user.id)

      const { error: preferenceError } = await admin
        .from('conversation_user_preferences')
        .upsert(
          {
            conversation_id: conversation.id,
            user_id: context.user.id,
            is_pinned: nextPinned ?? currentPreference.isPinned,
            is_muted: nextMuted ?? currentPreference.isMuted,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'conversation_id,user_id' }
        )

      if (preferenceError) {
        throw preferenceError
      }
    }

    if (clearAssignees) {
      await replaceConversationAssignees(admin, conversation.id, [], context.user.id)
    } else if (nextAssignedUserIds !== undefined) {
      await replaceConversationAssignees(admin, conversation.id, nextAssignedUserIds, context.user.id)
    } else if (toggleAssignedUserId) {
      await toggleConversationAssignee(admin, conversation.id, toggleAssignedUserId, context.user.id)
    } else if (nextAssignedUserId !== undefined) {
      await replaceConversationAssignees(
        admin,
        conversation.id,
        nextAssignedUserId ? [nextAssignedUserId] : [],
        context.user.id
      )
    }

    const [preference, assignedProfiles] = await Promise.all([
      readPreference(admin, conversation.id, context.user.id),
      readConversationAssignedProfiles(admin, conversation.id),
    ])
    const responseAssignedProfiles = toResponseAssignedProfiles(assignedProfiles)
    const mondayInteraction =
      assigneeChanged
        ? assignedProfiles[0]
          ? await provisionMondayInteractionForAssignee({
              admin,
              accessToken: context.accessToken,
              conversation,
              assignedProfile: assignedProfiles[0],
              actor: {
                userId: context.user.id,
                email: context.user.email,
                name: context.actorName,
                role: context.role,
              },
            })
          : await removeMondayInteractionForConversation({
              admin,
              accessToken: context.accessToken,
              conversation,
              actor: {
                userId: context.user.id,
                email: context.user.email,
                name: context.actorName,
                role: context.role,
              },
            })
        : null

    return NextResponse.json({
      conversationId: conversation.id,
      isPinned: preference.isPinned,
      isMuted: preference.isMuted,
      assignedUserId: assignedProfiles[0]?.user_id ?? null,
      assignedUserIds: assignedProfiles.map((profile) => profile.user_id),
      assignedProfile: getPrimaryAssignedProfile(assignedProfiles),
      assignedProfiles: responseAssignedProfiles,
      assignableSquadId: assignable.squadId,
      assignableSquadName: assignable.squadName,
      usesServiceResponsibleRoster: assignable.usesServiceResponsibleRoster,
      canClearAssignee: context.role !== 'agent',
      members,
      mondayInteraction,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao salvar opcoes da conversa.' },
      { status: 500 }
    )
  }
}
