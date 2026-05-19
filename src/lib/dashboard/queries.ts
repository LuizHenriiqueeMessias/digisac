import 'server-only'

import { SupabaseClient } from '@supabase/supabase-js'
import {
  buildSquadOperationalSummaries,
  type SquadOperationalSummary,
  type SquadOption,
  type SquadSummaryCounts,
} from './squad-summaries'
import {
  createDefaultSquadDashboardSettings,
  normalizeSquadDashboardSettings,
  type SquadDashboardSettings,
} from './settings'
import {
  getTeamBusinessWaitState,
  getTeamWaitingMinutes,
  isTeamWaitingForResponse,
  sortTeamPendingConversations,
  type TeamPendingConversation,
} from './team-pending'
import { getContactDisplayName, normalizeGroupPhone } from '@/lib/group-utils'
import {
  INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES,
  INTERNAL_LATE_ALERT_THRESHOLD_MINUTES,
  INTERNAL_WATCH_ALERT_THRESHOLD_MINUTES,
  getInternalAlertBusinessWaitMinutes,
  isInternalLateAlertWindowActive,
} from '@/lib/inbox/internal-late-alert'
import { fetchManagedSquads } from '@/lib/auth/squad-access'
import {
  buildTeamMemberCustomerResponseVolumes,
  buildTeamMemberPendingLoads,
  normalizeAgentName,
  type TeamConversationMessage,
  type TeamMemberCustomerResponseVolume,
  type TeamMemberIdentity,
  type TeamMemberMessageVolume,
  type TeamMemberPendingLoad,
} from './team-performance'
// ---------------------------------------------------------------------------
// Period utilities
// ---------------------------------------------------------------------------

/**
 * Returns an ISO string for the start of the requested period.
 * Day boundary is computed in BRT (UTC-3, fixed — no DST in Brazil since 2019).
 */
export function getPeriodStart(period: string): string {
  if (period === 'day') {
    const now = new Date()
    const utcHour = now.getUTCHours()
    // BRT midnight = 03:00 UTC. If it's before 03:00 UTC we are still in the
    // previous BRT calendar day, so subtract 1 day before truncating.
    const boundary = new Date(now)
    boundary.setUTCHours(3, 0, 0, 0)
    if (utcHour < 3) {
      boundary.setUTCDate(boundary.getUTCDate() - 1)
    }
    return boundary.toISOString()
  }
  if (period === 'week') {
    return new Date(Date.now() - 7 * 86400000).toISOString()
  }
  // Default: month
  return new Date(Date.now() - 30 * 86400000).toISOString()
}

// ---------------------------------------------------------------------------
// Squad + agent option helpers
// ---------------------------------------------------------------------------

/**
 * Returns squad options available to the user based on their role.
 * Admin: all squads. Supervisor/leader: only assigned squads.
 */
export async function getSquadOptions(
  supabase: SupabaseClient,
  userId: string,
  role: string,
  userEmail?: string | null
): Promise<Array<{ id: string; name: string }>> {
  if (role === 'supervisor' || role === 'leader') {
    return fetchManagedSquads(supabase, userId, userEmail)
  }

  if (role === 'admin') {
    const { data } = await supabase
      .from('squads')
      .select('id, name')
      .order('name')
    return (data ?? []) as Array<{ id: string; name: string }>
  }

  // leader — only their squads
  const { data } = await supabase
    .from('squad_members')
    .select('squad_id, squads(id, name)')
    .eq('user_id', userId)

  return (data ?? []).reduce<Array<{ id: string; name: string }>>((acc, m) => {
    const s = m.squads
    if (!s) return acc
    const squad = Array.isArray(s) ? s[0] : s
    if (squad && typeof (squad as { id: string }).id === 'string' && typeof (squad as { name: string }).name === 'string') {
      acc.push({ id: (squad as { id: string }).id, name: (squad as { name: string }).name })
    }
    return acc
  }, [])
}

/**
 * Returns agent name options.
 * If squadId provided: only members of that squad.
 * Otherwise: all non-admin profiles.
 */
export async function getAgentOptions(
  supabase: SupabaseClient,
  squadId?: string
): Promise<Array<{ name: string; userId: string }>> {
  if (squadId) {
    const { data } = await supabase
      .from('squad_members')
      .select('user_id, profiles!inner(full_name)')
      .eq('squad_id', squadId)

    return (data ?? []).reduce<Array<{ name: string; userId: string }>>((acc, m) => {
      const p = m.profiles
      if (!p) return acc
      const profile = Array.isArray(p) ? p[0] : p
      if (profile && typeof (profile as { full_name: string }).full_name === 'string') {
        acc.push({ name: (profile as { full_name: string }).full_name, userId: m.user_id })
      }
      return acc
    }, [])
  }

  const { data } = await supabase
    .from('profiles')
    .select('user_id, full_name')
    .neq('role', 'admin')
    .order('full_name')

  return (data ?? []).map((p) => ({ name: p.full_name, userId: p.user_id }))
}

export async function getTeamMembers(
  supabase: SupabaseClient,
  squadId?: string
): Promise<TeamMemberIdentity[]> {
  if (!squadId) {
    return []
  }

  const { data } = await supabase
    .from('squad_members')
    .select('user_id, role, profiles!squad_members_profile_fkey(full_name)')
    .eq('squad_id', squadId)
    .order('created_at')

  return (data ?? []).reduce<TeamMemberIdentity[]>((acc, membership) => {
    const profile = Array.isArray(membership.profiles)
      ? membership.profiles[0]
      : membership.profiles
    const agentName = profile?.full_name?.trim()

    if (membership.user_id && agentName) {
      acc.push({
        userId: membership.user_id,
        agentName,
        role: membership.role ?? 'agent',
      })
    }

    return acc
  }, [])
}

function isMissingServiceResponsiblesTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    (error.message ?? '').includes('squad_service_responsibles')
  )
}

type DashboardRpcError = {
  code?: string
  message?: string
  details?: string
  hint?: string
} | null

type RpcCapableClient = {
  rpc?: (
    functionName: string,
    args?: Record<string, unknown>
  ) => Promise<{ data: unknown; error: DashboardRpcError }>
}

function isMissingDashboardRpc(error: DashboardRpcError): boolean {
  if (!error) return false
  const message = error.message ?? ''

  return (
    error.code === 'PGRST202' ||
    error.code === 'PGRST205' ||
    error.code === '42883' ||
    message.includes('Could not find the function') ||
    message.includes('function') && message.includes('does not exist') ||
    message.includes('schema cache')
  )
}

async function callDashboardRpc<Row>(
  supabase: SupabaseClient,
  functionName: string,
  args: Record<string, unknown>
): Promise<{ rows: Row[] | null; error: DashboardRpcError; missing: boolean }> {
  const rpc = (supabase as unknown as RpcCapableClient).rpc
  if (typeof rpc !== 'function') {
    return { rows: null, error: null, missing: true }
  }

  const { data, error } = await rpc.call(supabase, functionName, args)
  if (error) {
    return { rows: null, error, missing: isMissingDashboardRpc(error) }
  }

  return { rows: Array.isArray(data) ? data as Row[] : [], error: null, missing: false }
}

function toDashboardCount(value: unknown): number {
  const count = Number(value ?? 0)
  return Number.isFinite(count) ? count : 0
}

export async function getSquadServiceResponsibleIds(
  supabase: SupabaseClient,
  squadId?: string
): Promise<string[]> {
  if (!squadId) {
    return []
  }

  const { data, error } = await supabase
    .from('squad_service_responsibles')
    .select('user_id')
    .eq('squad_id', squadId)
    .order('created_at', { ascending: true })

  if (error) {
    if (!isMissingServiceResponsiblesTable(error)) {
      console.error('[dashboard] failed to load squad service responsibles', error)
    }
    return []
  }

  return (data ?? [])
    .map((row) => row.user_id)
    .filter((userId): userId is string => typeof userId === 'string' && userId.length > 0)
}

type DashboardTeamMemberMessageVolumeRpcRow = {
  agent_name: string | null
  sent_messages: number | string | null
  failed_messages: number | string | null
}

function buildTeamMemberMessageVolumesFromCounts(
  rows: Array<{
    agentName: string | null
    sentMessages: unknown
    failedMessages: unknown
  }>
): TeamMemberMessageVolume[] {
  const countsByName = new Map<string, TeamMemberMessageVolume>()

  for (const row of rows) {
    const agentName = row.agentName?.trim()
    if (!agentName) {
      continue
    }

    const key = normalizeAgentName(agentName)
    const current = countsByName.get(key)
    if (current) {
      current.sentMessages += toDashboardCount(row.sentMessages)
      current.failedMessages += toDashboardCount(row.failedMessages)
      continue
    }

    countsByName.set(key, {
      agentName,
      sentMessages: toDashboardCount(row.sentMessages),
      failedMessages: toDashboardCount(row.failedMessages),
    })
  }

  return [...countsByName.values()].sort((left, right) =>
    right.failedMessages - left.failedMessages ||
    right.sentMessages - left.sentMessages ||
    left.agentName.localeCompare(right.agentName)
  )
}

export async function getTeamMemberMessageVolumes(
  supabase: SupabaseClient,
  filters: { squad?: string; period: string; supportAccountId?: string | null }
): Promise<TeamMemberMessageVolume[]> {
  if (!filters.squad) {
    return []
  }

  const periodStart = getPeriodStart(filters.period)
  if (!filters.supportAccountId) {
    const rpcResult = await callDashboardRpc<DashboardTeamMemberMessageVolumeRpcRow>(
      supabase,
      'dashboard_team_member_message_volumes',
      {
        p_squad_id: filters.squad,
        p_period_start: periodStart,
      }
    )

    if (rpcResult.rows) {
      return buildTeamMemberMessageVolumesFromCounts(
        rpcResult.rows.map((row) => ({
          agentName: row.agent_name,
          sentMessages: row.sent_messages,
          failedMessages: row.failed_messages,
        }))
      )
    }

    if (rpcResult.error && !rpcResult.missing) {
      console.error('[dashboard] dashboard_team_member_message_volumes rpc failed; using fallback', rpcResult.error)
    }
  }

  let query = supabase
    .from('messages')
    .select('id, sender_name, status, conversations!inner(squad_id, support_account_id)')
    .eq('direction', 'outbound')
    .gte('created_at', periodStart)
    .eq('conversations.squad_id', filters.squad)

  if (filters.supportAccountId) {
    query = query.eq('conversations.support_account_id', filters.supportAccountId)
  }

  const { data, error } = await query

  if (error) {
    console.error('[dashboard] failed to load team member message volumes', error)
    return []
  }

  return buildTeamMemberMessageVolumesFromCounts((data ?? []).map((row) => {
    const senderName = row.sender_name?.trim()
    if (!senderName) {
      return { agentName: null, sentMessages: 0, failedMessages: 0 }
    }

    const agentName = senderName.split('/')[0]?.trim()
    return {
      agentName,
      sentMessages: row.status === 'failed' ? 0 : 1,
      failedMessages: row.status === 'failed' ? 1 : 0,
    }
  }))
}

function subtractDays(isoDate: string, days: number): string {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) {
    return isoDate
  }

  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString()
}

type TeamMessageActivityRow = {
  conversation_id: string
  direction: string
  sender_name: string | null
  created_at: string
  status: string | null
}

function normalizeTeamMessageActivityRows(rows: TeamMessageActivityRow[] | null | undefined): TeamConversationMessage[] {
  return (rows ?? []).map((row) => ({
    conversationId: row.conversation_id,
    direction: row.direction,
    senderName: row.sender_name,
    createdAt: row.created_at,
    status: row.status,
  }))
}

export async function getTeamMemberCustomerResponseVolumes(
  supabase: SupabaseClient,
  filters: { squad?: string; period: string; supportAccountId?: string | null }
): Promise<TeamMemberCustomerResponseVolume[]> {
  if (!filters.squad) {
    return []
  }

  const periodStart = getPeriodStart(filters.period)
  const contextStart = subtractDays(periodStart, 7)

  let query = supabase
    .from('messages')
    .select('conversation_id, direction, sender_name, created_at, status, conversations!inner(squad_id, support_account_id)')
    .in('direction', ['inbound', 'outbound'])
    .gte('created_at', contextStart)
    .eq('conversations.squad_id', filters.squad)
    .order('created_at', { ascending: true })
    .limit(4000)

  if (filters.supportAccountId) {
    query = query.eq('conversations.support_account_id', filters.supportAccountId)
  }

  const { data, error } = await query

  if (error) {
    console.error('[dashboard] failed to load team member customer responses', error)
    return []
  }

  return buildTeamMemberCustomerResponseVolumes(
    normalizeTeamMessageActivityRows((data ?? []) as TeamMessageActivityRow[]),
    periodStart
  )
}

type PendingLoadConversationRow = {
  id: string
  updated_at: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
  unread_count: number | null
}

type DashboardOpenConversationRow = {
  id: string
  status: string
  squad_id: string
  created_at?: string | null
  updated_at?: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
  unread_count: number | null
  contact?: {
    id: string
    name: string
    phone: string
    avatar_url: string | null
  } | null
  squad?: {
    id: string
    name: string
  } | null
}

export async function getTeamMemberPendingLoads(
  supabase: SupabaseClient,
  filters: { squad?: string; supportAccountId?: string | null }
): Promise<TeamMemberPendingLoad[]> {
  if (!filters.squad) {
    return []
  }

  let conversationsQuery = supabase
    .from('conversations')
    .select('id, updated_at, last_inbound_at, last_outbound_at, unread_count')
    .eq('status', 'open')
    .eq('squad_id', filters.squad)
    .order('last_inbound_at', { ascending: true, nullsFirst: false })
    .limit(500)

  if (filters.supportAccountId) {
    conversationsQuery = conversationsQuery.eq('support_account_id', filters.supportAccountId)
  }

  const { data: conversations, error: conversationsError } = await conversationsQuery

  if (conversationsError) {
    console.error('[dashboard] failed to load team member pending conversations', conversationsError)
    return []
  }

  const waitingConversations = ((conversations ?? []) as PendingLoadConversationRow[])
    .map((conversation) => {
      const waitingMinutes = getTeamWaitingMinutes(conversation)
      const lastInboundAt = conversation.last_inbound_at ?? conversation.updated_at
      if (waitingMinutes === null || !lastInboundAt) {
        return null
      }
      const businessWaitState = getTeamBusinessWaitState(conversation)
      if (businessWaitState.isBacklog) {
        return null
      }

      return {
        conversationId: conversation.id,
        waitingMinutes: businessWaitState.businessWaitMinutes ?? waitingMinutes,
        lastInboundAt,
      }
    })
    .filter((conversation): conversation is { conversationId: string; waitingMinutes: number; lastInboundAt: string } =>
      conversation !== null
    )

  if (waitingConversations.length === 0) {
    return []
  }

  const { data: messages, error: messagesError } = await supabase
    .from('messages')
    .select('conversation_id, direction, sender_name, created_at, status')
    .eq('direction', 'outbound')
    .not('sender_name', 'is', null)
    .in('conversation_id', waitingConversations.map((conversation) => conversation.conversationId))
    .order('created_at', { ascending: true })
    .limit(4000)

  if (messagesError) {
    console.error('[dashboard] failed to load team member pending owners', messagesError)
    return []
  }

  return buildTeamMemberPendingLoads(
    waitingConversations,
    normalizeTeamMessageActivityRows((messages ?? []) as TeamMessageActivityRow[]),
    INTERNAL_LATE_ALERT_THRESHOLD_MINUTES
  )
}

export type ResponsibleClientSummary = {
  userId: string
  assignedOpenClients: number
  waitingClients: number
  lateClients: number
  backlogClients: number
  customerResponses: number
  sentMessages: number
  failedMessages: number
}

export type ResponsibleClientOption = {
  conversationId: string
  contactName: string
  contactPhone: string
  assignedUserIds: string[]
}

type ResponsibleAssignmentRow = {
  user_id: string
  conversation_id: string
  conversations:
    | {
        id: string
        status: string
        squad_id: string
        support_account_id?: string | null
        updated_at: string | null
        last_inbound_at: string | null
        last_outbound_at: string | null
        unread_count: number | null
      }
    | Array<{
        id: string
        status: string
        squad_id: string
        support_account_id?: string | null
        updated_at: string | null
        last_inbound_at: string | null
        last_outbound_at: string | null
        unread_count: number | null
      }>
    | null
}

type ResponsibleClientOptionRow = {
  user_id: string
  conversation_id: string
  conversations:
    | {
        id: string
        status: string
        squad_id: string
        support_account_id?: string | null
        contact: PendingConversationContact
      }
    | Array<{
        id: string
        status: string
        squad_id: string
        support_account_id?: string | null
        contact: PendingConversationContact
      }>
    | null
}

type ResponsibleMessageRow = {
  conversation_id: string
  direction: string
  status: string | null
}

type ResponsibleMessageCount = {
  customerResponses: number
  sentMessages: number
  failedMessages: number
}

type ResponsibleMessageCountRpcRow = {
  conversation_id: string | null
  customer_responses: number | string | null
  sent_messages: number | string | null
  failed_messages: number | string | null
}

function createResponsibleClientSummary(userId: string): ResponsibleClientSummary {
  return {
    userId,
    assignedOpenClients: 0,
    waitingClients: 0,
    lateClients: 0,
    backlogClients: 0,
    customerResponses: 0,
    sentMessages: 0,
    failedMessages: 0,
  }
}

function createResponsibleMessageCount(): ResponsibleMessageCount {
  return {
    customerResponses: 0,
    sentMessages: 0,
    failedMessages: 0,
  }
}

async function loadResponsibleMessageCounts(
  supabase: SupabaseClient,
  conversationIds: string[],
  periodStart: string
): Promise<Map<string, ResponsibleMessageCount>> {
  const uniqueConversationIds = Array.from(new Set(conversationIds.filter(Boolean)))
  const countsByConversationId = new Map<string, ResponsibleMessageCount>()
  if (uniqueConversationIds.length === 0) {
    return countsByConversationId
  }

  const rpcResult = await callDashboardRpc<ResponsibleMessageCountRpcRow>(
    supabase,
    'dashboard_responsible_message_counts',
    {
      p_conversation_ids: uniqueConversationIds,
      p_period_start: periodStart,
    }
  )

  if (rpcResult.rows) {
    for (const row of rpcResult.rows) {
      if (!row.conversation_id) {
        continue
      }

      countsByConversationId.set(row.conversation_id, {
        customerResponses: toDashboardCount(row.customer_responses),
        sentMessages: toDashboardCount(row.sent_messages),
        failedMessages: toDashboardCount(row.failed_messages),
      })
    }

    return countsByConversationId
  }

  if (rpcResult.error && !rpcResult.missing) {
    console.error('[dashboard] dashboard_responsible_message_counts rpc failed; using fallback', rpcResult.error)
  }

  const { data: messages, error: messagesError } = await supabase
    .from('messages')
    .select('conversation_id, direction, status')
    .in('conversation_id', uniqueConversationIds)
    .gte('created_at', periodStart)
    .limit(6000)

  if (messagesError) {
    console.error('[dashboard] failed to load responsible client message summaries', messagesError)
    return countsByConversationId
  }

  for (const message of (messages ?? []) as ResponsibleMessageRow[]) {
    const current = countsByConversationId.get(message.conversation_id) ?? createResponsibleMessageCount()

    if (message.direction === 'inbound') {
      current.customerResponses = 1
    } else if (message.direction === 'outbound' && message.status === 'failed') {
      current.failedMessages += 1
    } else if (message.direction === 'outbound') {
      current.sentMessages += 1
    }

    countsByConversationId.set(message.conversation_id, current)
  }

  return countsByConversationId
}

export async function getResponsibleClientOptions(
  supabase: SupabaseClient,
  filters: {
    squad?: string
    responsibleUserIds: string[]
    assignedUserId?: string
    supportAccountId?: string | null
  }
): Promise<ResponsibleClientOption[]> {
  const userIds = Array.from(new Set(filters.responsibleUserIds.filter(Boolean)))
  if (!filters.squad || userIds.length === 0) {
    return []
  }

  let query = supabase
    .from('conversation_assignees')
    .select(`
      user_id,
      conversation_id,
      conversations!inner(
        id,
        status,
        squad_id,
        support_account_id,
        contact:contacts(name, phone)
      )
    `)
    .in('user_id', userIds)
    .eq('conversations.squad_id', filters.squad)
    .eq('conversations.status', 'open')
    .limit(700)

  if (filters.supportAccountId) {
    query = query.eq('conversations.support_account_id', filters.supportAccountId)
  }

  if (filters.assignedUserId) {
    query = query.eq('user_id', filters.assignedUserId)
  }

  const { data, error } = await query

  if (error) {
    console.error('[dashboard] failed to load responsible client options', error)
    return []
  }

  const clientsByConversationId = new Map<string, ResponsibleClientOption>()

  for (const row of (data ?? []) as unknown as ResponsibleClientOptionRow[]) {
    const conversation = firstJoined(row.conversations)
    if (!conversation) {
      continue
    }

    const contact = firstJoined(conversation.contact)
    const phone = normalizeGroupPhone(contact?.phone ?? '')
    const current = clientsByConversationId.get(row.conversation_id)
    if (current) {
      if (!current.assignedUserIds.includes(row.user_id)) {
        current.assignedUserIds.push(row.user_id)
      }
      continue
    }

    clientsByConversationId.set(row.conversation_id, {
      conversationId: row.conversation_id,
      contactName: getContactDisplayName(contact?.name, phone),
      contactPhone: phone,
      assignedUserIds: [row.user_id],
    })
  }

  return [...clientsByConversationId.values()].sort((left, right) =>
    left.contactName.localeCompare(right.contactName)
  )
}

export async function getResponsibleClientSummaries(
  supabase: SupabaseClient,
  filters: {
    squad?: string
    responsibleUserIds: string[]
    period: string
    conversationId?: string
    supportAccountId?: string | null
  }
): Promise<ResponsibleClientSummary[]> {
  const userIds = Array.from(new Set(filters.responsibleUserIds.filter(Boolean)))
  if (!filters.squad || userIds.length === 0) {
    return []
  }

  const summariesByUserId = new Map(
    userIds.map((userId) => [userId, createResponsibleClientSummary(userId)])
  )
  const squadSummary = createResponsibleClientSummary('all')

  let query = supabase
    .from('conversation_assignees')
    .select(`
      user_id,
      conversation_id,
      conversations!inner(
        id,
        status,
        squad_id,
        support_account_id,
        updated_at,
        last_inbound_at,
        last_outbound_at,
        unread_count
      )
    `)
    .in('user_id', userIds)
    .eq('conversations.squad_id', filters.squad)
    .eq('conversations.status', 'open')
    .limit(2000)

  if (filters.supportAccountId) {
    query = query.eq('conversations.support_account_id', filters.supportAccountId)
  }

  if (filters.conversationId) {
    query = query.eq('conversation_id', filters.conversationId)
  }

  const { data, error } = await query

  if (error) {
    console.error('[dashboard] failed to load responsible client summaries', error)
    return [squadSummary, ...summariesByUserId.values()]
  }

  const conversationUserIdsById = new Map<string, Set<string>>()
  const countedConversationIds = new Set<string>()
  const now = Date.now()

  for (const row of (data ?? []) as unknown as ResponsibleAssignmentRow[]) {
    const summary = summariesByUserId.get(row.user_id)
    const conversation = firstJoined(row.conversations)
    if (!summary || !conversation) {
      continue
    }

    summary.assignedOpenClients += 1

    if (!countedConversationIds.has(row.conversation_id)) {
      countedConversationIds.add(row.conversation_id)
      squadSummary.assignedOpenClients += 1

      if (isTeamWaitingForResponse(conversation)) {
        squadSummary.waitingClients += 1
      }

      const squadBusinessWaitState = getTeamBusinessWaitState(conversation, now)
      if (squadBusinessWaitState.isBacklog) {
        squadSummary.backlogClients += 1
      } else if (squadBusinessWaitState.isCurrentLate) {
        squadSummary.lateClients += 1
      }
    }

    const assignedUserIds = conversationUserIdsById.get(row.conversation_id) ?? new Set<string>()
    assignedUserIds.add(row.user_id)
    conversationUserIdsById.set(row.conversation_id, assignedUserIds)

    if (isTeamWaitingForResponse(conversation)) {
      summary.waitingClients += 1
    }

    const businessWaitState = getTeamBusinessWaitState(conversation, now)
    if (businessWaitState.isBacklog) {
      summary.backlogClients += 1
    } else if (businessWaitState.isCurrentLate) {
      summary.lateClients += 1
    }
  }

  const conversationIds = Array.from(conversationUserIdsById.keys())
  if (conversationIds.length === 0) {
    return [squadSummary, ...summariesByUserId.values()]
  }

  const messageCountsByConversationId = await loadResponsibleMessageCounts(
    supabase,
    conversationIds,
    getPeriodStart(filters.period)
  )

  for (const [conversationId, messageCounts] of messageCountsByConversationId) {
    const assignedUserIds = conversationUserIdsById.get(conversationId)
    if (!assignedUserIds) {
      continue
    }

    squadSummary.customerResponses += messageCounts.customerResponses
    squadSummary.failedMessages += messageCounts.failedMessages
    squadSummary.sentMessages += messageCounts.sentMessages

    for (const userId of assignedUserIds) {
      const summary = summariesByUserId.get(userId)
      if (!summary) {
        continue
      }

      summary.customerResponses += messageCounts.customerResponses
      summary.failedMessages += messageCounts.failedMessages
      summary.sentMessages += messageCounts.sentMessages
    }
  }

  return [squadSummary, ...summariesByUserId.values()]
}

// ---------------------------------------------------------------------------
// Per-squad dashboard settings
// ---------------------------------------------------------------------------

function isMissingDashboardSettingsTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    (error.message ?? '').includes('squad_dashboard_settings')
  )
}

export async function getSquadDashboardSettings(
  supabase: SupabaseClient,
  squadIds: string[]
): Promise<Map<string, SquadDashboardSettings>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const settingsBySquadId = new Map(
    uniqueSquadIds.map((squadId) => [squadId, createDefaultSquadDashboardSettings(squadId)])
  )

  if (uniqueSquadIds.length === 0) {
    return settingsBySquadId
  }

  const { data, error } = await supabase
    .from('squad_dashboard_settings')
    .select(`
      squad_id,
      target_first_response_minutes,
      warning_open_per_member,
      critical_open_per_member,
      warning_failed_messages,
      critical_failed_messages,
      show_response_time_card,
      show_open_conversations_card,
      show_sla_triggered_card,
      show_sla_active_card,
      show_charts,
      show_agent_ranking
    `)
    .in('squad_id', uniqueSquadIds)

  if (error) {
    if (!isMissingDashboardSettingsTable(error)) {
      console.error('[dashboard] failed to load squad dashboard settings', error)
    }
    return settingsBySquadId
  }

  for (const row of data ?? []) {
    const settings = normalizeSquadDashboardSettings(row)
    if (settings.squadId) {
      settingsBySquadId.set(settings.squadId, settings)
    }
  }

  return settingsBySquadId
}

// ---------------------------------------------------------------------------
// Dashboard metric queries
// ---------------------------------------------------------------------------

/**
 * Returns open conversation counts grouped by squad.
 */
export async function getOpenConversationCounts(
  supabase: SupabaseClient,
  filters: { squad?: string; supportAccountId?: string | null }
): Promise<Array<{ squadName: string; count: number }>> {
  let query = supabase
    .from('conversations')
    .select('squad_id, squads!inner(name)')
    .eq('status', 'open')

  if (filters.squad) {
    query = query.eq('squad_id', filters.squad)
  }

  if (filters.supportAccountId) {
    query = query.eq('support_account_id', filters.supportAccountId)
  }

  const { data } = await query

  const grouped = new Map<string, { squadName: string; count: number }>()
  for (const row of data ?? []) {
    const s = row.squads
    const squadObj = Array.isArray(s) ? s[0] : s
    const squadName = squadObj ? (squadObj as { name: string }).name : 'Desconhecido'
    const existing = grouped.get(squadName)
    if (existing) {
      existing.count++
    } else {
      grouped.set(squadName, { squadName, count: 1 })
    }
  }

  return Array.from(grouped.values())
}

// ---------------------------------------------------------------------------
// Squad operational summaries
// ---------------------------------------------------------------------------

function incrementCounter(map: Map<string, number>, squadId: string | null | undefined): void {
  if (!squadId) return
  map.set(squadId, (map.get(squadId) ?? 0) + 1)
}

function incrementSummaryCount(counts: SquadSummaryCounts, key: keyof SquadSummaryCounts): void {
  const current = counts[key]
  counts[key] = typeof current === 'number' ? current + 1 : 1
}

function updateOldestBusinessWait(counts: SquadSummaryCounts, waitMinutes: number | null): void {
  if (waitMinutes === null) {
    return
  }

  counts.oldestBusinessWaitMinutes =
    counts.oldestBusinessWaitMinutes === null || counts.oldestBusinessWaitMinutes === undefined
      ? waitMinutes
      : Math.max(counts.oldestBusinessWaitMinutes, waitMinutes)
}

function getJoinedConversationSquadId(
  row: { conversations?: { squad_id?: string | null } | Array<{ squad_id?: string | null }> | null }
): string | null {
  const conversation = Array.isArray(row.conversations) ? row.conversations[0] : row.conversations
  return conversation?.squad_id ?? null
}

type DashboardSquadMessageCount = {
  sentMessages: number
  failedMessages: number
  customerResponses: number
}

type DashboardSquadAssignmentCount = {
  taggedOpenConversations: number
  untaggedOpenConversations: number
}

type DashboardSquadMessageCountRpcRow = {
  squad_id: string | null
  sent_messages: number | string | null
  failed_messages: number | string | null
  customer_responses: number | string | null
}

type DashboardSquadAssignmentCountRpcRow = {
  squad_id: string | null
  tagged_open_conversations: number | string | null
  untagged_open_conversations: number | string | null
}

type DashboardActiveSlaCountRpcRow = {
  squad_id: string | null
  active_sla_alerts: number | string | null
}

type DashboardMemberCountRpcRow = {
  squad_id: string | null
  member_count: number | string | null
}

function createDashboardSquadMessageCount(): DashboardSquadMessageCount {
  return {
    sentMessages: 0,
    failedMessages: 0,
    customerResponses: 0,
  }
}

function createDashboardSquadAssignmentCount(): DashboardSquadAssignmentCount {
  return {
    taggedOpenConversations: 0,
    untaggedOpenConversations: 0,
  }
}

function chunkValues<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size))
  }

  return chunks
}

async function loadDashboardSquadMessageCounts(
  supabase: SupabaseClient,
  squadIds: string[],
  periodStart: string,
  supportAccountId?: string | null
): Promise<Map<string, DashboardSquadMessageCount>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const countsBySquadId = new Map<string, DashboardSquadMessageCount>()
  if (uniqueSquadIds.length === 0) {
    return countsBySquadId
  }

  if (!supportAccountId) {
    const rpcResult = await callDashboardRpc<DashboardSquadMessageCountRpcRow>(
      supabase,
      'dashboard_squad_message_counts',
      {
        p_squad_ids: uniqueSquadIds,
        p_period_start: periodStart,
      }
    )

    if (rpcResult.rows) {
      for (const row of rpcResult.rows) {
        if (!row.squad_id) {
          continue
        }

        countsBySquadId.set(row.squad_id, {
          sentMessages: toDashboardCount(row.sent_messages),
          failedMessages: toDashboardCount(row.failed_messages),
          customerResponses: toDashboardCount(row.customer_responses),
        })
      }

      return countsBySquadId
    }

    if (rpcResult.error && !rpcResult.missing) {
      console.error('[dashboard] dashboard_squad_message_counts rpc failed; using fallback', rpcResult.error)
    }
  }

  let failedMessagesQuery = supabase
    .from('messages')
    .select('id, conversations!inner(squad_id, support_account_id)')
    .eq('direction', 'outbound')
    .eq('status', 'failed')
    .gte('created_at', periodStart)
    .in('conversations.squad_id', uniqueSquadIds)

  let sentMessagesQuery = supabase
    .from('messages')
    .select('id, conversations!inner(squad_id, support_account_id)')
    .eq('direction', 'outbound')
    .neq('status', 'failed')
    .gte('created_at', periodStart)
    .in('conversations.squad_id', uniqueSquadIds)

  let customerResponsesQuery = supabase
    .from('messages')
    .select('conversation_id, conversations!inner(squad_id, contact_id, support_account_id)')
    .eq('direction', 'inbound')
    .gte('created_at', periodStart)
    .in('conversations.squad_id', uniqueSquadIds)

  if (supportAccountId) {
    failedMessagesQuery = failedMessagesQuery.eq('conversations.support_account_id', supportAccountId)
    sentMessagesQuery = sentMessagesQuery.eq('conversations.support_account_id', supportAccountId)
    customerResponsesQuery = customerResponsesQuery.eq('conversations.support_account_id', supportAccountId)
  }

  const [failedMessagesResponse, sentMessagesResponse, customerResponsesResponse] = await Promise.all([
    failedMessagesQuery,
    sentMessagesQuery,
    customerResponsesQuery,
  ])

  if (failedMessagesResponse.error) {
    console.error('[dashboard] failed to load squad failed message counts', failedMessagesResponse.error)
  }
  if (sentMessagesResponse.error) {
    console.error('[dashboard] failed to load squad sent message counts', sentMessagesResponse.error)
  }
  if (customerResponsesResponse.error) {
    console.error('[dashboard] failed to load squad customer response counts', customerResponsesResponse.error)
  }

  for (const row of failedMessagesResponse.data ?? []) {
    const squadId = getJoinedConversationSquadId(row)
    if (!squadId) continue
    const counts = countsBySquadId.get(squadId) ?? createDashboardSquadMessageCount()
    counts.failedMessages += 1
    countsBySquadId.set(squadId, counts)
  }

  for (const row of sentMessagesResponse.data ?? []) {
    const squadId = getJoinedConversationSquadId(row)
    if (!squadId) continue
    const counts = countsBySquadId.get(squadId) ?? createDashboardSquadMessageCount()
    counts.sentMessages += 1
    countsBySquadId.set(squadId, counts)
  }

  const respondedCustomersBySquadId = new Map<string, Set<string>>()
  for (const row of customerResponsesResponse.data ?? []) {
    const responseRow = row as unknown as {
      conversation_id?: string | null
      conversations?: { squad_id?: string | null; contact_id?: string | null }
        | Array<{ squad_id?: string | null; contact_id?: string | null }>
        | null
    }
    const conversation = firstJoined(responseRow.conversations)
    const squadId = conversation?.squad_id ?? null
    if (!squadId) continue
    const customerKey = conversation?.contact_id ?? responseRow.conversation_id
    if (!customerKey) continue
    const customers = respondedCustomersBySquadId.get(squadId) ?? new Set<string>()
    customers.add(customerKey)
    respondedCustomersBySquadId.set(squadId, customers)
  }

  for (const [squadId, customers] of respondedCustomersBySquadId) {
    const counts = countsBySquadId.get(squadId) ?? createDashboardSquadMessageCount()
    counts.customerResponses = customers.size
    countsBySquadId.set(squadId, counts)
  }

  return countsBySquadId
}

async function loadDashboardSquadAssignmentCounts(
  supabase: SupabaseClient,
  squadIds: string[],
  supportAccountId?: string | null
): Promise<Map<string, DashboardSquadAssignmentCount>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const countsBySquadId = new Map<string, DashboardSquadAssignmentCount>()
  if (uniqueSquadIds.length === 0) {
    return countsBySquadId
  }

  if (!supportAccountId) {
    const rpcResult = await callDashboardRpc<DashboardSquadAssignmentCountRpcRow>(
      supabase,
      'dashboard_squad_assignment_counts',
      { p_squad_ids: uniqueSquadIds }
    )

    if (rpcResult.rows) {
      for (const row of rpcResult.rows) {
        if (!row.squad_id) {
          continue
        }

        countsBySquadId.set(row.squad_id, {
          taggedOpenConversations: toDashboardCount(row.tagged_open_conversations),
          untaggedOpenConversations: toDashboardCount(row.untagged_open_conversations),
        })
      }

      return countsBySquadId
    }

    if (rpcResult.error && !rpcResult.missing) {
      console.error('[dashboard] dashboard_squad_assignment_counts rpc failed; using fallback', rpcResult.error)
    }
  }

  let conversationsQuery = supabase
    .from('conversations')
    .select('id, squad_id')
    .eq('status', 'open')
    .in('squad_id', uniqueSquadIds)

  if (supportAccountId) {
    conversationsQuery = conversationsQuery.eq('support_account_id', supportAccountId)
  }

  const { data: conversations, error: conversationsError } = await conversationsQuery

  if (conversationsError) {
    console.error('[dashboard] failed to load squad assignment base counts', conversationsError)
    return countsBySquadId
  }

  const squadIdByConversationId = new Map<string, string>()
  for (const conversation of (conversations ?? []) as Array<{ id: string; squad_id: string }>) {
    if (!conversation.id || !conversation.squad_id) continue
    squadIdByConversationId.set(conversation.id, conversation.squad_id)
    const counts = countsBySquadId.get(conversation.squad_id) ?? createDashboardSquadAssignmentCount()
    counts.untaggedOpenConversations += 1
    countsBySquadId.set(conversation.squad_id, counts)
  }

  if (squadIdByConversationId.size === 0) {
    return countsBySquadId
  }

  const taggedConversationIds = new Set<string>()
  for (const chunk of chunkValues(Array.from(squadIdByConversationId.keys()), 700)) {
    const { data: assignments, error: assignmentsError } = await supabase
      .from('conversation_assignees')
      .select('conversation_id')
      .in('conversation_id', chunk)

    if (assignmentsError) {
      console.error('[dashboard] failed to load squad assignment tags', assignmentsError)
      continue
    }

    for (const assignment of (assignments ?? []) as Array<{ conversation_id: string | null }>) {
      if (assignment.conversation_id) {
        taggedConversationIds.add(assignment.conversation_id)
      }
    }
  }

  for (const conversationId of taggedConversationIds) {
    const squadId = squadIdByConversationId.get(conversationId)
    if (!squadId) continue
    const counts = countsBySquadId.get(squadId) ?? createDashboardSquadAssignmentCount()
    counts.taggedOpenConversations += 1
    counts.untaggedOpenConversations = Math.max(0, counts.untaggedOpenConversations - 1)
    countsBySquadId.set(squadId, counts)
  }

  return countsBySquadId
}

async function loadDashboardActiveSlaCounts(
  supabase: SupabaseClient,
  squadIds: string[],
  supportAccountId?: string | null
): Promise<Map<string, number>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const countsBySquadId = new Map<string, number>()
  if (uniqueSquadIds.length === 0) {
    return countsBySquadId
  }

  if (!supportAccountId) {
    const rpcResult = await callDashboardRpc<DashboardActiveSlaCountRpcRow>(
      supabase,
      'dashboard_active_sla_counts',
      { p_squad_ids: uniqueSquadIds }
    )

    if (rpcResult.rows) {
      for (const row of rpcResult.rows) {
        if (row.squad_id) {
          countsBySquadId.set(row.squad_id, toDashboardCount(row.active_sla_alerts))
        }
      }

      return countsBySquadId
    }

    if (rpcResult.error && !rpcResult.missing) {
      console.error('[dashboard] dashboard_active_sla_counts rpc failed; using fallback', rpcResult.error)
    }
  }

  let query = supabase
    .from('sla_alerts')
    .select('id, conversations!inner(squad_id, support_account_id)')
    .is('resolved_at', null)
    .in('conversations.squad_id', uniqueSquadIds)

  if (supportAccountId) {
    query = query.eq('conversations.support_account_id', supportAccountId)
  }

  const { data, error } = await query

  if (error) {
    console.error('[dashboard] failed to load active SLA counts', error)
    return countsBySquadId
  }

  for (const row of data ?? []) {
    incrementCounter(countsBySquadId, getJoinedConversationSquadId(row))
  }

  return countsBySquadId
}

async function loadDashboardMemberCounts(
  supabase: SupabaseClient,
  squadIds: string[]
): Promise<Map<string, number>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const countsBySquadId = new Map<string, number>()
  if (uniqueSquadIds.length === 0) {
    return countsBySquadId
  }

  const rpcResult = await callDashboardRpc<DashboardMemberCountRpcRow>(
    supabase,
    'dashboard_squad_member_counts',
    { p_squad_ids: uniqueSquadIds }
  )

  if (rpcResult.rows) {
    for (const row of rpcResult.rows) {
      if (row.squad_id) {
        countsBySquadId.set(row.squad_id, toDashboardCount(row.member_count))
      }
    }

    return countsBySquadId
  }

  if (rpcResult.error && !rpcResult.missing) {
    console.error('[dashboard] dashboard_squad_member_counts rpc failed; using fallback', rpcResult.error)
  }

  const { data, error } = await supabase
    .from('squad_members')
    .select('squad_id, user_id')
    .in('squad_id', uniqueSquadIds)

  if (error) {
    console.error('[dashboard] failed to load squad member counts', error)
    return countsBySquadId
  }

  const userIdsBySquad = new Map<string, Set<string>>()
  for (const row of data ?? []) {
    if (!row.squad_id || !row.user_id) continue
    const users = userIdsBySquad.get(row.squad_id) ?? new Set<string>()
    users.add(row.user_id)
    userIdsBySquad.set(row.squad_id, users)
  }

  for (const [squadId, users] of userIdsBySquad) {
    countsBySquadId.set(squadId, users.size)
  }

  return countsBySquadId
}

export async function getSquadOperationalSummaries(
  supabase: SupabaseClient,
  filters: {
    squads: SquadOption[]
    squad?: string
    period: string
    settingsBySquadId?: Map<string, SquadDashboardSettings>
    supportAccountId?: string | null
  }
): Promise<SquadOperationalSummary[]> {
  const scopedSquads = filters.squad
    ? filters.squads.filter((squad) => squad.id === filters.squad)
    : filters.squads

  const squadIds = scopedSquads.map((squad) => squad.id)
  if (squadIds.length === 0) return []

  const periodStart = getPeriodStart(filters.period)
  const now = Date.now()
  const businessWindowActive = isInternalLateAlertWindowActive(now)

  let openQuery = supabase
    .from('conversations')
    .select(`
      id,
      status,
      squad_id,
      created_at,
      updated_at,
      last_inbound_at,
      last_outbound_at,
      unread_count,
      contact:contacts(id, name, phone, avatar_url),
      squad:squads(id, name)
    `)
    .eq('status', 'open')
    .in('squad_id', squadIds)

  if (filters.supportAccountId) {
    openQuery = openQuery.eq('support_account_id', filters.supportAccountId)
  }

  if (filters.squad) {
    openQuery = openQuery.eq('squad_id', filters.squad)
  }

  const [
    openResponse,
    messageCounts,
    assignmentCounts,
    activeSlaCounts,
    memberCounts,
  ] =
    await Promise.all([
      openQuery,
      loadDashboardSquadMessageCounts(supabase, squadIds, periodStart, filters.supportAccountId),
      loadDashboardSquadAssignmentCounts(supabase, squadIds, filters.supportAccountId),
      loadDashboardActiveSlaCounts(supabase, squadIds, filters.supportAccountId),
      loadDashboardMemberCounts(supabase, squadIds),
    ])

  const countsBySquadId = new Map<string, SquadSummaryCounts>()
  const ensureCounts = (squadId: string): SquadSummaryCounts => {
    const existing = countsBySquadId.get(squadId)
    if (existing) return existing
    const next: SquadSummaryCounts = {}
    countsBySquadId.set(squadId, next)
    return next
  }

  for (const row of (openResponse.data ?? []) as unknown as DashboardOpenConversationRow[]) {
    const counts = ensureCounts(row.squad_id)
    counts.openConversations = (counts.openConversations ?? 0) + 1
    if (isTeamWaitingForResponse(row)) {
      counts.unansweredConversations = (counts.unansweredConversations ?? 0) + 1
    }

    const businessWaitMinutes = getInternalAlertBusinessWaitMinutes({
      id: row.id,
      status: row.status,
      squad_id: row.squad_id,
      created_at: row.created_at,
      updated_at: row.updated_at,
      last_inbound_at: row.last_inbound_at,
      last_outbound_at: row.last_outbound_at,
      unread_count: row.unread_count ?? 0,
      contact: row.contact ?? null,
      squad: row.squad ?? null,
      last_message: [],
    }, now)

    updateOldestBusinessWait(counts, businessWaitMinutes)

    if (businessWaitMinutes !== null && businessWaitMinutes >= INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES) {
      incrementSummaryCount(counts, 'backlogConversations')
      continue
    }

    if (!businessWindowActive || businessWaitMinutes === null) {
      continue
    }

    if (businessWaitMinutes >= INTERNAL_LATE_ALERT_THRESHOLD_MINUTES) {
      incrementSummaryCount(counts, 'lateConversations')
    } else if (businessWaitMinutes >= INTERNAL_WATCH_ALERT_THRESHOLD_MINUTES) {
      incrementSummaryCount(counts, 'watchConversations')
    }
  }

  for (const [squadId, count] of activeSlaCounts) {
    ensureCounts(squadId).activeSlaAlerts = count
  }

  for (const [squadId, count] of assignmentCounts) {
    const summaryCounts = ensureCounts(squadId)
    summaryCounts.taggedOpenConversations = count.taggedOpenConversations
    summaryCounts.untaggedOpenConversations = count.untaggedOpenConversations
  }

  for (const [squadId, count] of messageCounts) {
    const summaryCounts = ensureCounts(squadId)
    summaryCounts.failedMessages = count.failedMessages
    summaryCounts.sentMessages = count.sentMessages
    summaryCounts.customerResponses = count.customerResponses
  }

  for (const [squadId, count] of memberCounts) {
    ensureCounts(squadId).memberCount = count
  }

  return buildSquadOperationalSummaries(scopedSquads, countsBySquadId, filters.settingsBySquadId)
}

type PendingConversationContact = {
  name?: string | null
  phone?: string | null
} | Array<{
  name?: string | null
  phone?: string | null
}> | null

type PendingConversationSquad = {
  name?: string | null
} | Array<{
  name?: string | null
}> | null

type PendingConversationRow = {
  id: string
  squad_id: string
  updated_at: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
  unread_count: number | null
  contact?: PendingConversationContact
  squad?: PendingConversationSquad
}

function firstJoined<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

export async function getTeamPendingConversations(
  supabase: SupabaseClient,
  filters: {
    squads: SquadOption[]
    squad?: string
    assignedUserId?: string
    conversationId?: string
    limit?: number
    supportAccountId?: string | null
  }
): Promise<TeamPendingConversation[]> {
  const scopedSquads = filters.squad
    ? filters.squads.filter((squad) => squad.id === filters.squad)
    : filters.squads
  const squadIds = scopedSquads.map((squad) => squad.id)
  if (squadIds.length === 0) return []

  const squadNameById = new Map(scopedSquads.map((squad) => [squad.id, squad.name]))
  const now = Date.now()
  let assignedConversationIds: string[] | null = null

  if (filters.assignedUserId) {
    const { data: assignments, error: assignmentsError } = await supabase
      .from('conversation_assignees')
      .select('conversation_id')
      .eq('user_id', filters.assignedUserId)
      .limit(2000)

    if (assignmentsError) {
      console.error('[dashboard] failed to load assigned pending conversations', assignmentsError)
      return []
    }

    assignedConversationIds = Array.from(
      new Set(
        (assignments ?? [])
          .map((assignment) => assignment.conversation_id)
          .filter((conversationId): conversationId is string => Boolean(conversationId))
      )
    )

    if (assignedConversationIds.length === 0) {
      return []
    }
  }

  let query = supabase
    .from('conversations')
    .select(`
      id,
      squad_id,
      updated_at,
      last_inbound_at,
      last_outbound_at,
      unread_count,
      contact:contacts(name, phone),
      squad:squads(name)
    `)
    .eq('status', 'open')
    .in('squad_id', squadIds)
    .order('last_inbound_at', { ascending: true, nullsFirst: false })
    .limit(250)

  if (filters.supportAccountId) {
    query = query.eq('support_account_id', filters.supportAccountId)
  }

  if (filters.squad) {
    query = query.eq('squad_id', filters.squad)
  }

  if (filters.conversationId) {
    query = query.eq('id', filters.conversationId)
  }

  if (assignedConversationIds) {
    query = query.in('id', assignedConversationIds)
  }

  const { data, error } = await query
  if (error) {
    console.error('[dashboard] failed to load team pending conversations', error)
    return []
  }

  const rows = ((data ?? []) as PendingConversationRow[]).reduce<TeamPendingConversation[]>((acc, row) => {
    const waitingMinutes = getTeamWaitingMinutes(row)
    const lastInboundAt = row.last_inbound_at ?? row.updated_at
    if (waitingMinutes === null || !lastInboundAt) {
      return acc
    }

    const contact = firstJoined(row.contact)
    const squad = firstJoined(row.squad)
    const phone = normalizeGroupPhone(contact?.phone ?? '')
    const contactName = getContactDisplayName(contact?.name, phone)
    const businessWaitState = getTeamBusinessWaitState(row, now)

    acc.push({
      conversationId: row.id,
      squadId: row.squad_id,
      squadName: squad?.name ?? squadNameById.get(row.squad_id) ?? 'Team',
      contactName,
      contactPhone: phone,
      unreadCount: row.unread_count ?? 0,
      waitingMinutes,
      ...businessWaitState,
      lastInboundAt,
    })

    return acc
  }, [])

  return sortTeamPendingConversations(rows).slice(0, filters.limit ?? 8)
}

/**
 * Returns average first-response time per agent for the given period/filters.
 */
export async function getResponseTimeStats(
  supabase: SupabaseClient,
  filters: { squad?: string; agent?: string; period: string; supportAccountId?: string | null }
): Promise<Array<{ agentName: string; avgMinutes: number; messageCount: number }>> {
  if (filters.supportAccountId) {
    return []
  }

  const { data, error } = await supabase.rpc('first_response_time_stats', {
    p_period: filters.period,
    p_squad_id: filters.squad ?? null,
    p_agent_name: filters.agent ?? null,
  })

  if (error || !data) return []

  return data.map((row: { agent_name: string; avg_minutes: number; message_count: number }) => ({
    agentName: row.agent_name,
    avgMinutes: Number(row.avg_minutes),
    messageCount: Number(row.message_count),
  }))
}

/**
 * Returns SLA alert statistics for the given period/filters.
 */
export async function getSlaAlertStats(
  supabase: SupabaseClient,
  filters: { squad?: string; period: string; supportAccountId?: string | null }
): Promise<{ triggered: number; resolved: number; active: number }> {
  // Query 1: triggered in period (with resolved_at to compute resolved count)
  let triggeredQuery = supabase
    .from('sla_alerts')
    .select('id, resolved_at, conversations!inner(squad_id, support_account_id)', { count: 'exact' })
    .gte('triggered_at', getPeriodStart(filters.period))

  if (filters.squad) {
    triggeredQuery = triggeredQuery.eq('conversations.squad_id', filters.squad)
  }

  if (filters.supportAccountId) {
    triggeredQuery = triggeredQuery.eq('conversations.support_account_id', filters.supportAccountId)
  }

  const { data: triggeredData, count: triggeredCount } = await triggeredQuery

  const triggered = triggeredCount ?? 0
  const resolved = (triggeredData ?? []).filter(
    (r: { resolved_at: string | null }) => r.resolved_at !== null
  ).length

  // Query 2: currently active (unresolved)
  let activeQuery = supabase
    .from('sla_alerts')
    .select('id, conversations!inner(squad_id, support_account_id)', { count: 'exact' })
    .is('resolved_at', null)

  if (filters.squad) {
    activeQuery = activeQuery.eq('conversations.squad_id', filters.squad)
  }

  if (filters.supportAccountId) {
    activeQuery = activeQuery.eq('conversations.support_account_id', filters.supportAccountId)
  }

  const { count: activeCount } = await activeQuery
  const active = activeCount ?? 0

  return { triggered, resolved, active }
}

/**
 * Returns agent ranking sorted by avg response time ascending (fastest first).
 */
export async function getAgentRanking(
  supabase: SupabaseClient,
  filters: { squad?: string; period: string; supportAccountId?: string | null }
): Promise<Array<{ rank: number; agentName: string; avgMinutes: number; messageCount: number }>> {
  if (filters.supportAccountId) {
    return []
  }

  const { data, error } = await supabase.rpc('first_response_time_stats', {
    p_period: filters.period,
    p_squad_id: filters.squad ?? null,
    p_agent_name: null,
  })

  if (error || !data) return []

  return data.map(
    (
      row: { agent_name: string; avg_minutes: number; message_count: number },
      index: number
    ) => ({
      rank: index + 1,
      agentName: row.agent_name,
      avgMinutes: Number(row.avg_minutes),
      messageCount: Number(row.message_count),
    })
  )
}
