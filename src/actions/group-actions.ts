'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { normalizeGroupPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import { canManageGroups, resolveAppRole } from '@/lib/auth/roles'
import {
  buildFallbackMondayResponsibleBoards,
  findFallbackMondayResponsibleBoard,
  parseFallbackMondayResponsibleBoardId,
} from '@/lib/monday-interaction-responsible-boards'
import {
  canEditGroupAssignment,
  extractMembershipSquads,
  resolveManageableSquads,
  type GroupAccessMembershipRow,
  type GroupAccessSquad,
} from '@/lib/groups/group-access'

type GroupContactRow = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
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

type AutoMondayInteractionResult = {
  autoConfiguredMondayInteraction: boolean
  mondayBoardChoices: number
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

const EMPTY_AUTO_MONDAY_INTERACTION_RESULT: AutoMondayInteractionResult = {
  autoConfiguredMondayInteraction: false,
  mondayBoardChoices: 0,
  responsibleBoardId: null,
  responsibleName: null,
  mondayBoardId: null,
  provisionedInteractionItems: 0,
  skippedInteractionItems: 0,
  provisionWarning: null,
}

async function resolveUserGroupAccess() {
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
    return { user: null, role: null, manageableSquads: [], isAdmin: false, admin: null, accessToken: null }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)
  const isAdmin = role === 'admin'

  const { data: membershipData } = await supabase
    .from('squad_members')
    .select('squad_id, squads!squad_members_squad_id_fkey(id, name)')
    .eq('user_id', user.id)

  const membershipSquads = extractMembershipSquads(
    (membershipData ?? []) as GroupAccessMembershipRow[]
  )

  const { data: squadsData } = await supabase
    .from('squads')
    .select('id, name')
    .order('name')

  const allSquads = (squadsData ?? []) as GroupAccessSquad[]
  const manageableSquads = resolveManageableSquads(user.email, membershipSquads, allSquads, isAdmin)
  const admin = createAdminClient()

  return {
    user,
    role,
    actorName: profile?.full_name ?? null,
    manageableSquads,
    isAdmin,
    admin,
    accessToken: sessionData.session?.access_token ?? null,
  }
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

async function resolveRelatedGroupContactIds(
  admin: ReturnType<typeof createAdminClient>,
  group: GroupContactRow
) {
  const normalizedPhone = normalizeGroupPhone(group.phone)
  const phoneVariants = getGroupPhoneVariants(group.phone)
  let relatedContactIds = [group.id]

  if (normalizedPhone) {
    const phoneFilters = phoneVariants.map((phone) => `phone.eq.${phone}`)
    let relatedContactsQuery = admin
      .from('contacts')
      .select('id')
      .or([`id.eq.${group.id}`, ...phoneFilters].join(','))

    if (group.support_account_id) {
      relatedContactsQuery = relatedContactsQuery.eq('support_account_id', group.support_account_id)
    }

    const { data: relatedContacts, error: relatedContactsError } = await relatedContactsQuery

    if (relatedContactsError) {
      throw new Error(relatedContactsError.message)
    }

    relatedContactIds = Array.from(
      new Set([group.id, ...(relatedContacts ?? []).map((contact) => contact.id)])
    )
  }

  return relatedContactIds
}

async function fetchGroupAndRelatedIds(
  admin: ReturnType<typeof createAdminClient>,
  groupId: string
) {
  const { data: group } = await admin
    .from('contacts')
    .select('id, name, phone, default_squad_id, support_account_id')
    .eq('id', groupId)
    .maybeSingle()

  if (!group) {
    throw new Error('Grupo nao encontrado.')
  }

  const relatedContactIds = await resolveRelatedGroupContactIds(admin, group as GroupContactRow)
  return { group: group as GroupContactRow, relatedContactIds }
}

async function writeGroupAssignmentAuditEvent(params: {
  admin: ReturnType<typeof createAdminClient>
  userId: string
  userEmail: string | null | undefined
  actorName: string | null
  role: string
  group: GroupContactRow
  relatedContactIds: string[]
  fromSquadId: string | null
  toSquadId: string | null
}) {
  if (params.fromSquadId === params.toSquadId) {
    return
  }

  await writeAuditEvent(params.admin, {
    actor: {
      userId: params.userId,
      email: params.userEmail,
      name: params.actorName,
      role: params.role,
    },
    action: 'group.assignment.updated',
    entityType: 'group',
    entityId: params.group.id,
    squadId: params.toSquadId ?? params.fromSquadId,
    metadata: {
      contactId: params.group.id,
      relatedContactIds: params.relatedContactIds,
      groupName: params.group.name,
      groupPhone: normalizeGroupPhone(params.group.phone),
      supportAccountId: params.group.support_account_id,
      fromSquadId: params.fromSquadId,
      toSquadId: params.toSquadId,
      previousPrimarySquadId: params.fromSquadId,
      nextPrimarySquadId: params.toSquadId,
    },
  })
}

async function persistGroupSquadLinks(
  admin: ReturnType<typeof createAdminClient>,
  relatedContactIds: string[],
  squadId: string
) {
  const linkRows = relatedContactIds.map((contactId) => ({
    contact_id: contactId,
    squad_id: squadId,
  }))

  const { error } = await admin
    .from('group_squad_links')
    .upsert(linkRows, { onConflict: 'contact_id,squad_id', ignoreDuplicates: true })

  if (error) {
    throw new Error(error.message)
  }
}

async function removePersistedGroupSquadLinks(
  admin: ReturnType<typeof createAdminClient>,
  relatedContactIds: string[],
  squadId: string
) {
  const { error } = await admin
    .from('group_squad_links')
    .delete()
    .in('contact_id', relatedContactIds)
    .eq('squad_id', squadId)

  if (error) {
    throw new Error(error.message)
  }
}

function isMissingMondayInteractionTableError(error: { message?: string } | null) {
  return /monday_interaction_group_links|schema cache|does not exist/i.test(error?.message ?? '')
}

async function removePersistedMondayInteractionLinks(
  admin: ReturnType<typeof createAdminClient>,
  relatedContactIds: string[],
  squadId: string
) {
  const { error } = await admin
    .from('monday_interaction_group_links')
    .delete()
    .in('contact_id', relatedContactIds)
    .eq('squad_id', squadId)

  if (error && !isMissingMondayInteractionTableError(error)) {
    throw new Error(error.message)
  }
}

async function fetchMondayResponsibleBoard(
  admin: ReturnType<typeof createAdminClient>,
  responsibleBoardId: string,
  squadId: string
) {
  const fallbackBoard = findFallbackMondayResponsibleBoard(responsibleBoardId, squadId)
  if (fallbackBoard) {
    return {
      id: fallbackBoard.id,
      squad_id: fallbackBoard.squad_id,
      responsible_user_id: null,
      responsible_name: fallbackBoard.responsible_name,
      monday_board_id: fallbackBoard.monday_board_id,
      enabled: true,
    }
  }

  const { data, error } = await admin
    .from('monday_interaction_responsible_boards')
    .select('id, squad_id, responsible_user_id, responsible_name, monday_board_id, enabled')
    .eq('id', responsibleBoardId)
    .eq('enabled', true)
    .maybeSingle()

  if (error) {
    if (isMissingMondayInteractionTableError(error)) {
      return null
    }

    throw new Error(error.message)
  }

  return data as MondayResponsibleBoardRow | null
}

async function fetchFallbackMondayResponsibleBoardsForSquad(
  admin: ReturnType<typeof createAdminClient>,
  squadId: string
): Promise<MondayResponsibleBoardRow[]> {
  const { data: squad, error } = await admin
    .from('squads')
    .select('id, name')
    .eq('id', squadId)
    .maybeSingle()

  if (error || !squad) {
    return []
  }

  return buildFallbackMondayResponsibleBoards([squad])
    .map((board) => ({
      id: board.id,
      squad_id: board.squad_id,
      responsible_user_id: null,
      responsible_name: board.responsible_name,
      monday_board_id: board.monday_board_id,
      enabled: board.enabled ?? true,
    }))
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
      return fetchFallbackMondayResponsibleBoardsForSquad(admin, squadId)
    }

    throw new Error(error.message)
  }

  const tableBoards = (data ?? []) as MondayResponsibleBoardRow[]
  return tableBoards.length > 0
    ? tableBoards
    : fetchFallbackMondayResponsibleBoardsForSquad(admin, squadId)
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

function findResponsibleBoardForProfile(
  boards: MondayResponsibleBoardRow[],
  profile: { userId: string; fullName: string | null }
): MondayResponsibleBoardRow | null {
  return (
    boards.find((board) => board.responsible_user_id === profile.userId) ??
    boards.find((board) => isLikelySameResponsibleName(board.responsible_name, profile.fullName)) ??
    null
  )
}

function firstRelation<T>(relation: T | T[] | null | undefined): T | null {
  if (Array.isArray(relation)) {
    return relation[0] ?? null
  }

  return relation ?? null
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

    throw new Error(error.message)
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
  userId: string
  userEmail: string | null | undefined
  actorName: string | null
  role: string
  group: GroupContactRow
  relatedContactIds: string[]
  squadId: string
  squadName: string | null
  links: Array<{
    groupName: string | null
    responsibleBoard: MondayResponsibleBoardRow
  }>
}): Promise<{
  removedInteractionItems: number
  skippedInteractionItems: number
  removalWarning: string | null
}> {
  let removedInteractionItems = 0
  let skippedInteractionItems = 0
  const warnings: string[] = []

  for (const link of params.links) {
    const provisionGroupName = link.groupName?.trim() || params.group.name?.trim() || normalizeGroupPhone(params.group.phone) || params.group.id
    const removal = params.accessToken
      ? await requestMondayInteractionRemoval({
          accessToken: params.accessToken,
          boardId: link.responsibleBoard.monday_board_id,
          groupName: provisionGroupName,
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
      actor: {
        userId: params.userId,
        email: params.userEmail,
        name: params.actorName,
        role: params.role,
      },
      action: 'group.monday_interaction.removal',
      entityType: 'group',
      entityId: params.group.id,
      squadId: params.squadId,
      status: removalWarning ? 'failure' : 'success',
      metadata: {
        contactId: params.group.id,
        relatedContactIds: params.relatedContactIds,
        groupName: params.group.name,
        provisionGroupName,
        squadId: params.squadId,
        squadName: params.squadName,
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

async function findSingleServiceResponsibleBoardForSquad(
  admin: ReturnType<typeof createAdminClient>,
  squadId: string,
  boards: MondayResponsibleBoardRow[]
): Promise<MondayResponsibleBoardRow | null> {
  const { data: responsibles, error: responsiblesError } = await admin
    .from('squad_service_responsibles')
    .select('user_id')
    .eq('squad_id', squadId)
    .order('created_at', { ascending: true })

  if (responsiblesError) {
    return null
  }

  const responsibleUserIds = Array.from(
    new Set(
      ((responsibles ?? []) as Array<{ user_id: string | null }>)
        .map((row) => row.user_id)
        .filter((userId): userId is string => Boolean(userId))
    )
  )

  if (responsibleUserIds.length !== 1) {
    return null
  }

  const responsibleUserId = responsibleUserIds[0]
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('user_id, full_name')
    .eq('user_id', responsibleUserId)
    .maybeSingle()

  if (profileError) {
    return null
  }

  return findResponsibleBoardForProfile(boards, {
    userId: responsibleUserId,
    fullName: profile?.full_name ?? null,
  })
}

async function persistMondayInteractionLinks(params: {
  admin: ReturnType<typeof createAdminClient>
  relatedContactIds: string[]
  squadId: string
  responsibleBoard: MondayResponsibleBoardRow
  groupName: string | null
  userId: string
}) {
  if (parseFallbackMondayResponsibleBoardId(params.responsibleBoard.id)) {
    return
  }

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
    throw new Error(error.message)
  }
}

async function requestAndAuditMondayInteractionProvision(params: {
  admin: ReturnType<typeof createAdminClient>
  accessToken: string | null
  userId: string
  userEmail: string | null | undefined
  actorName: string | null
  role: string
  group: GroupContactRow
  relatedContactIds: string[]
  squadId: string
  squadName: string | null
  responsibleBoard: MondayResponsibleBoardRow
}): Promise<Pick<
  AutoMondayInteractionResult,
  'provisionedInteractionItems' | 'skippedInteractionItems' | 'provisionWarning'
>> {
  const provisionGroupName = params.group.name?.trim() || normalizeGroupPhone(params.group.phone) || params.group.id
  const provision = params.accessToken
    ? await requestMondayInteractionProvision({
        accessToken: params.accessToken,
        boardId: params.responsibleBoard.monday_board_id,
        groupName: provisionGroupName,
      })
    : {
        ok: false,
        error: 'missing_session_token',
        reason: 'Sessao sem token para chamar o webhook.',
      } satisfies MondayInteractionProvisionResponse

  const provisionWarning = provision.ok === false || (provision.summary?.failures ?? 0) > 0
    ? provision.reason ?? provision.error ?? 'Nao foi possivel provisionar todos os itens futuros no Monday.'
    : null

  if (provisionWarning) {
    await writeAuditEvent(params.admin, {
      actor: {
        userId: params.userId,
        email: params.userEmail,
        name: params.actorName,
        role: params.role,
      },
      action: 'group.monday_interaction.provision',
      entityType: 'group',
      entityId: params.group.id,
      squadId: params.squadId,
      status: 'failure',
      metadata: {
        contactId: params.group.id,
        relatedContactIds: params.relatedContactIds,
        groupName: params.group.name,
        provisionGroupName,
        squadId: params.squadId,
        squadName: params.squadName,
        responsibleBoardId: params.responsibleBoard.id,
        responsibleName: params.responsibleBoard.responsible_name,
        mondayBoardId: params.responsibleBoard.monday_board_id,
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
    provisionedInteractionItems: provision.summary?.createdItems?.length ?? 0,
    skippedInteractionItems: provision.summary?.skippedItems?.length ?? 0,
    provisionWarning,
  }
}

async function tryAutoConfigureSingleMondayInteraction(params: {
  admin: ReturnType<typeof createAdminClient>
  accessToken: string | null
  userId: string
  userEmail: string | null | undefined
  actorName: string | null
  role: string
  group: GroupContactRow
  relatedContactIds: string[]
  squadId: string
  squadName: string | null
}): Promise<AutoMondayInteractionResult> {
  try {
    const responsibleBoards = await fetchMondayResponsibleBoardsForSquad(params.admin, params.squadId)
    const responsibleBoard = responsibleBoards.length === 1
      ? responsibleBoards[0]
      : await findSingleServiceResponsibleBoardForSquad(params.admin, params.squadId, responsibleBoards)

    if (!responsibleBoard) {
      return {
        ...EMPTY_AUTO_MONDAY_INTERACTION_RESULT,
        mondayBoardChoices: responsibleBoards.length,
      }
    }

    await persistMondayInteractionLinks({
      admin: params.admin,
      relatedContactIds: params.relatedContactIds,
      squadId: params.squadId,
      responsibleBoard,
      groupName: params.group.name,
      userId: params.userId,
    })

    await writeAuditEvent(params.admin, {
      actor: {
        userId: params.userId,
        email: params.userEmail,
        name: params.actorName,
        role: params.role,
      },
      action: 'group.monday_interaction.updated',
      entityType: 'group',
      entityId: params.group.id,
      squadId: params.squadId,
      metadata: {
        contactId: params.group.id,
        relatedContactIds: params.relatedContactIds,
        groupName: params.group.name,
        groupPhone: normalizeGroupPhone(params.group.phone),
        squadId: params.squadId,
        squadName: params.squadName,
        responsibleBoardId: responsibleBoard.id,
        responsibleName: responsibleBoard.responsible_name,
        mondayBoardId: responsibleBoard.monday_board_id,
        autoConfigured: true,
      },
    })

    const provision = await requestAndAuditMondayInteractionProvision({
      admin: params.admin,
      accessToken: params.accessToken,
      userId: params.userId,
      userEmail: params.userEmail,
      actorName: params.actorName,
      role: params.role,
      group: params.group,
      relatedContactIds: params.relatedContactIds,
      squadId: params.squadId,
      squadName: params.squadName,
      responsibleBoard,
    })

    return {
      autoConfiguredMondayInteraction: true,
      mondayBoardChoices: responsibleBoards.length,
      responsibleBoardId: responsibleBoard.id,
      responsibleName: responsibleBoard.responsible_name,
      mondayBoardId: responsibleBoard.monday_board_id,
      ...provision,
    }
  } catch (error) {
    return {
      ...EMPTY_AUTO_MONDAY_INTERACTION_RESULT,
      provisionWarning: error instanceof Error ? error.message : 'Nao foi possivel configurar a cadencia automaticamente.',
    }
  }
}

async function fetchOpenGroupConversationSquadIds(
  admin: ReturnType<typeof createAdminClient>,
  relatedContactIds: string[]
) {
  const { data, error } = await admin
    .from('conversations')
    .select('squad_id')
    .in('contact_id', relatedContactIds)
    .eq('status', 'open')

  if (error) {
    throw new Error(error.message)
  }

  return Array.from(
    new Set(
      (data ?? [])
        .map((row) => row.squad_id)
        .filter((linkedSquadId): linkedSquadId is string => Boolean(linkedSquadId))
    )
  )
}

async function ensureOpenGroupConversation(
  admin: ReturnType<typeof createAdminClient>,
  relatedContactIds: string[],
  squadId: string
) {
  const { data: existingConversations, error: existingConversationError } = await admin
    .from('conversations')
    .select('id, squad_id')
    .in('contact_id', relatedContactIds)
    .eq('squad_id', squadId)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(1)

  if (existingConversationError) {
    throw new Error(existingConversationError.message)
  }

  const existingConversation = existingConversations?.[0] ?? null

  if (existingConversation) {
    return { created: false, conversationId: existingConversation.id }
  }

  const { data: reusableConversations, error: reusableConversationError } = await admin
    .from('conversations')
    .select('id')
    .in('contact_id', relatedContactIds)
    .eq('squad_id', squadId)
    .eq('status', 'closed')
    .order('updated_at', { ascending: false })
    .limit(1)

  if (reusableConversationError) {
    throw new Error(reusableConversationError.message)
  }

  const reusableConversation = reusableConversations?.[0] ?? null

  if (reusableConversation) {
    const { error: reopenError } = await admin
      .from('conversations')
      .update({ status: 'open' })
      .eq('id', reusableConversation.id)

    if (reopenError) {
      throw new Error(reopenError.message)
    }

    return { created: true, conversationId: reusableConversation.id }
  }

  const { data: createdConversation, error: createConversationError } = await admin
    .from('conversations')
    .insert({
      contact_id: relatedContactIds[0],
      squad_id: squadId,
      status: 'open',
    })
    .select('id')
    .single()

  if (createConversationError || !createdConversation) {
    throw new Error(createConversationError?.message ?? 'Erro ao criar conversa do grupo.')
  }

  return { created: true, conversationId: createdConversation.id }
}

export async function addGroupToSquad(groupId: string, squadId: string) {
  const { user, role, actorName, manageableSquads, isAdmin, admin, accessToken } = await resolveUserGroupAccess()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para vincular grupos.' }
  }

  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))

  if (squadId && !manageableSquadIds.has(squadId) && !isAdmin) {
    return { success: false, message: 'Sem permissao para vincular esse grupo ao squad informado.' }
  }
  try {
    const { group, relatedContactIds } = await fetchGroupAndRelatedIds(admin, groupId)
    const configuredSquad = manageableSquads.find((squad) => squad.id === squadId) ?? null
    await persistGroupSquadLinks(admin, relatedContactIds, squadId)
    const { created } = await ensureOpenGroupConversation(admin, relatedContactIds, squadId)

    if (!group.default_squad_id) {
      const { error: primaryError } = await admin
        .from('contacts')
        .update({ default_squad_id: squadId })
        .in('id', relatedContactIds)

      if (primaryError) {
        return { success: false, message: primaryError.message }
      }

      await writeGroupAssignmentAuditEvent({
        admin,
        userId: user.id,
        userEmail: user.email,
        actorName,
        role,
        group,
        relatedContactIds,
        fromSquadId: null,
        toSquadId: squadId,
      })
    }

    const mondayInteraction = await tryAutoConfigureSingleMondayInteraction({
      admin,
      accessToken,
      userId: user.id,
      userEmail: user.email,
      actorName,
      role,
      group,
      relatedContactIds,
      squadId,
      squadName: configuredSquad?.name ?? null,
    })

    revalidatePath('/groups')
    revalidatePath('/inbox')
    revalidatePath('/dashboard')
    return { success: true, updatedConversationCount: created ? 1 : 0, ...mondayInteraction }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao vincular grupo.',
    }
  }
}

export async function removeGroupFromSquad(groupId: string, squadId: string) {
  const { user, role, actorName, manageableSquads, isAdmin, admin, accessToken } = await resolveUserGroupAccess()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para desvincular grupos.' }
  }

  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  const canEditRequestedLink = isAdmin || manageableSquadIds.has(squadId)

  if (!canEditRequestedLink) {
    return { success: false, message: 'Sem permissao para alterar esse vinculo.' }
  }

  try {
    const { group, relatedContactIds } = await fetchGroupAndRelatedIds(admin, groupId)
    const configuredSquad = manageableSquads.find((squad) => squad.id === squadId) ?? null
    const existingInteractionLinks = await fetchPersistedMondayInteractionLinks({
      admin,
      relatedContactIds,
      squadId,
    })

    if (group.default_squad_id === squadId && !canEditGroupAssignment(group.default_squad_id, manageableSquadIds, isAdmin)) {
      return { success: false, message: 'Sem permissao para alterar esse grupo.' }
    }

    await removePersistedGroupSquadLinks(admin, relatedContactIds, squadId)
    await removePersistedMondayInteractionLinks(admin, relatedContactIds, squadId)
    const removal = await requestAndAuditMondayInteractionRemoval({
      admin,
      accessToken,
      userId: user.id,
      userEmail: user.email,
      actorName,
      role,
      group,
      relatedContactIds,
      squadId,
      squadName: configuredSquad?.name ?? null,
      links: existingInteractionLinks,
    })

    const { error: closeError } = await admin
      .from('conversations')
      .update({ status: 'closed' })
      .in('contact_id', relatedContactIds)
      .eq('squad_id', squadId)
      .eq('status', 'open')

    if (closeError) {
      return { success: false, message: closeError.message }
    }

    const remainingSquadIds = (await fetchOpenGroupConversationSquadIds(
      admin,
      relatedContactIds
    )).filter((linkedSquadId) => linkedSquadId !== squadId)

    let nextPrimarySquadId = group.default_squad_id
    if (group.default_squad_id === squadId) {
      nextPrimarySquadId = remainingSquadIds[0] ?? null

      const { error: primaryError } = await admin
        .from('contacts')
        .update({ default_squad_id: nextPrimarySquadId })
        .in('id', relatedContactIds)

      if (primaryError) {
        return { success: false, message: primaryError.message }
      }

      await writeGroupAssignmentAuditEvent({
        admin,
        userId: user.id,
        userEmail: user.email,
        actorName,
        role,
        group,
        relatedContactIds,
        fromSquadId: squadId,
        toSquadId: nextPrimarySquadId,
      })
    }

    revalidatePath('/groups')
    revalidatePath('/inbox')
    revalidatePath('/dashboard')
    return { success: true, nextPrimarySquadId, ...removal }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao desvincular grupo.',
    }
  }
}

export async function linkGroupToSquad(groupId: string, squadId: string | null) {
  if (squadId) {
    return addGroupToSquad(groupId, squadId)
  }

  return { success: false, message: 'Informe o squad para vincular o grupo.' }
}

export async function configureGroupMondayInteraction(
  groupId: string,
  squadId: string,
  responsibleBoardId: string | null
) {
  const { user, role, actorName, manageableSquads, isAdmin, admin, accessToken } = await resolveUserGroupAccess()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar a interacao do Monday.' }
  }

  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  if (!manageableSquadIds.has(squadId) && !isAdmin) {
    return { success: false, message: 'Sem permissao para configurar esse squad.' }
  }

  try {
    const { group, relatedContactIds } = await fetchGroupAndRelatedIds(admin, groupId)
    const configuredSquad = manageableSquads.find((squad) => squad.id === squadId) ?? null

    if (!responsibleBoardId) {
      const existingInteractionLinks = await fetchPersistedMondayInteractionLinks({
        admin,
        relatedContactIds,
        squadId,
      })

      await removePersistedMondayInteractionLinks(admin, relatedContactIds, squadId)
      const removal = await requestAndAuditMondayInteractionRemoval({
        admin,
        accessToken,
        userId: user.id,
        userEmail: user.email,
        actorName,
        role,
        group,
        relatedContactIds,
        squadId,
        squadName: configuredSquad?.name ?? null,
        links: existingInteractionLinks,
      })

      await writeAuditEvent(admin, {
        actor: {
          userId: user.id,
          email: user.email,
          name: actorName,
          role,
        },
        action: 'group.monday_interaction.updated',
        entityType: 'group',
        entityId: group.id,
        squadId,
        metadata: {
          contactId: group.id,
          relatedContactIds,
          groupName: group.name,
          groupPhone: normalizeGroupPhone(group.phone),
          squadId,
          squadName: configuredSquad?.name ?? null,
          responsibleBoardId: null,
        },
      })

      revalidatePath('/groups')
      revalidatePath('/settings')
      return {
        success: true,
        responsibleBoardId: null,
        provisionWarning: removal.removalWarning,
        removedInteractionItems: removal.removedInteractionItems,
        skippedInteractionItems: removal.skippedInteractionItems,
      }
    }

    const responsibleBoard = await fetchMondayResponsibleBoard(admin, responsibleBoardId, squadId)
    if (!responsibleBoard) {
      return { success: false, message: 'Responsavel do Monday nao encontrado.' }
    }

    if (responsibleBoard.squad_id !== squadId) {
      return { success: false, message: 'Esse responsavel nao pertence ao squad selecionado.' }
    }

    const previousInteractionLinks = await fetchPersistedMondayInteractionLinks({
      admin,
      relatedContactIds,
      squadId,
    })
    const linksToRemove = previousInteractionLinks.filter(
      (link) => link.responsibleBoard.id !== responsibleBoard.id
    )

    await persistGroupSquadLinks(admin, relatedContactIds, squadId)
    await ensureOpenGroupConversation(admin, relatedContactIds, squadId)

    if (!group.default_squad_id) {
      const { error: primaryError } = await admin
        .from('contacts')
        .update({ default_squad_id: squadId })
        .in('id', relatedContactIds)

      if (primaryError) {
        return { success: false, message: primaryError.message }
      }

      await writeGroupAssignmentAuditEvent({
        admin,
        userId: user.id,
        userEmail: user.email,
        actorName,
        role,
        group,
        relatedContactIds,
        fromSquadId: null,
        toSquadId: squadId,
      })
    }

    await persistMondayInteractionLinks({
      admin,
      relatedContactIds,
      squadId,
      responsibleBoard,
      groupName: group.name,
      userId: user.id,
    })

    await writeAuditEvent(admin, {
      actor: {
        userId: user.id,
        email: user.email,
        name: actorName,
        role,
      },
      action: 'group.monday_interaction.updated',
      entityType: 'group',
      entityId: group.id,
      squadId,
      metadata: {
        contactId: group.id,
        relatedContactIds,
        groupName: group.name,
        groupPhone: normalizeGroupPhone(group.phone),
        squadId,
        squadName: configuredSquad?.name ?? null,
        responsibleBoardId: responsibleBoard.id,
        responsibleName: responsibleBoard.responsible_name,
        mondayBoardId: responsibleBoard.monday_board_id,
      },
    })

    const provision = await requestAndAuditMondayInteractionProvision({
      admin,
      accessToken,
      userId: user.id,
      userEmail: user.email,
      actorName,
      role,
      group,
      relatedContactIds,
      squadId,
      squadName: configuredSquad?.name ?? null,
      responsibleBoard,
    })
    const removal = await requestAndAuditMondayInteractionRemoval({
      admin,
      accessToken,
      userId: user.id,
      userEmail: user.email,
      actorName,
      role,
      group,
      relatedContactIds,
      squadId,
      squadName: configuredSquad?.name ?? null,
      links: linksToRemove,
    })

    revalidatePath('/groups')
    revalidatePath('/inbox')
    revalidatePath('/dashboard')
    return {
      success: true,
      responsibleBoardId: responsibleBoard.id,
      responsibleName: responsibleBoard.responsible_name,
      mondayBoardId: responsibleBoard.monday_board_id,
      provisionedInteractionItems: provision.provisionedInteractionItems,
      skippedInteractionItems: provision.skippedInteractionItems,
      provisionWarning: provision.provisionWarning ?? removal.removalWarning,
      removedInteractionItems: removal.removedInteractionItems,
    }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao configurar interacao do Monday.',
    }
  }
}
