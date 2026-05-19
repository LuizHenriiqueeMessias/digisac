import { supabaseAdmin } from '../lib/supabase.js'
import {
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  fetchZapiWithClientTokenFallback,
  getConfiguredZapiAccounts,
  getZapiBaseUrl,
  getZapiHeaders,
} from '../lib/zapiAccounts.js'
import { calcBusinessMinutes } from './sla.js'
import type { Json } from '../types/database.js'

const GROUP_FOLLOWUP_MINUTES_MIN = 65
const GROUP_FOLLOWUP_MINUTES_MAX = 90
const OFFICIAL_GROUP_CACHE_TTL_MS = 5 * 60 * 1000

const OFFICIAL_GROUP_NAMES_BY_SQUAD: Record<string, string[]> = {
  Jaguar: ['Jaguar'],
  'Black Panther': ['Black Panther'],
  Monkey: ['Monkey - Elevate'],
  Sphynx: ['Sphynx - Elevate'],
}

export function isSlaGroupFollowupEnabled(): boolean {
  return process.env.ENABLE_SLA_GROUP_FOLLOWUPS === 'true'
}

function getFollowupZapiAccount() {
  const accounts = getConfiguredZapiAccounts()
  return accounts.find((account) => account.slug === DEFAULT_SUPPORT_ACCOUNT_SLUG) ?? accounts[0] ?? null
}

type FollowupCandidate = {
  id: string
  squad_id: string
  squad_name: string
  contact_id: string
  contact_name: string
  contact_phone: string
  last_inbound_at: string
}

type ActiveFollowup = {
  id: string
  conversation_id: string
  squad_id: string
  official_group_contact_id: string
  tracked_last_inbound_at: string
  last_notified_at: string | null
  next_threshold_minutes: number
  notification_count: number
  resolved_at: string | null
}

type OfficialGroupContact = {
  id: string
  name: string
  phone: string
}

type CandidateConversationRow = {
  id: string
  squad_id: string
  last_inbound_at: string | null
  last_outbound_at: string | null
  contact: {
    id: string
    name: string
    phone: string
  } | null
  squad: {
    id: string
    name: string
  } | null
}

type FollowupStateStore = 'table' | 'system_health'

type SystemHealthFollowupMetadata = {
  kind: 'sla_group_followup'
  conversationId: string
  squadId: string
  officialGroupContactId: string
  trackedLastInboundAt: string
  lastNotifiedAt: string | null
  nextThresholdMinutes: number
  notificationCount: number
}

type SupabaseRuntimeError = {
  code?: string
  message?: string
  details?: string
  hint?: string
}

let cachedOfficialGroups:
  | {
      expiresAt: number
      contacts: OfficialGroupContact[]
    }
  | null = null
let missingFollowupSchemaWarningLogged = false

function isMissingFollowupSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const runtimeError = error as SupabaseRuntimeError
  const searchable = [
    runtimeError.code,
    runtimeError.message,
    runtimeError.details,
    runtimeError.hint,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  const missingCode =
    runtimeError.code === 'PGRST202' ||
    runtimeError.code === 'PGRST205' ||
    runtimeError.code === '42P01' ||
    runtimeError.code === '42883'

  return (
    missingCode &&
    (searchable.includes('sla_group_followups') ||
      searchable.includes('get_sla_group_followup_candidates'))
  )
}

function warnMissingFollowupSchemaOnce(context: string, error: unknown): void {
  if (missingFollowupSchemaWarningLogged) {
    return
  }

  missingFollowupSchemaWarningLogged = true
  console.warn(
    '[sla-group-followup] schema unavailable; using system_health fallback until the pending Supabase migration is applied.',
    { context, error }
  )
}

function isJsonRecord(value: Json | null | undefined): value is { [key: string]: Json | undefined } {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readJsonString(value: Json | undefined): string | null {
  return typeof value === 'string' ? value : null
}

function readJsonNumber(value: Json | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readSystemHealthFollowupMetadata(
  value: Json | null
): SystemHealthFollowupMetadata | null {
  if (!isJsonRecord(value) || value.kind !== 'sla_group_followup') {
    return null
  }

  const conversationId = readJsonString(value.conversationId)
  const squadId = readJsonString(value.squadId)
  const officialGroupContactId = readJsonString(value.officialGroupContactId)
  const trackedLastInboundAt = readJsonString(value.trackedLastInboundAt)
  const lastNotifiedAt = value.lastNotifiedAt === null ? null : readJsonString(value.lastNotifiedAt)
  const nextThresholdMinutes = readJsonNumber(value.nextThresholdMinutes)
  const notificationCount = readJsonNumber(value.notificationCount)

  if (
    !conversationId ||
    !squadId ||
    !officialGroupContactId ||
    !trackedLastInboundAt ||
    nextThresholdMinutes === null ||
    notificationCount === null
  ) {
    return null
  }

  return {
    kind: 'sla_group_followup',
    conversationId,
    squadId,
    officialGroupContactId,
    trackedLastInboundAt,
    lastNotifiedAt,
    nextThresholdMinutes,
    notificationCount,
  }
}

function normalizeComparableText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function toZapiPhone(phone: string): string {
  const trimmed = phone.trim()
  return trimmed.endsWith('@g.us') ? trimmed.replace(/@g\.us$/i, '-group') : trimmed
}

export function getDeterministicGroupFollowupMinutes(seed: string): number {
  let hash = 0

  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0
  }

  const span = GROUP_FOLLOWUP_MINUTES_MAX - GROUP_FOLLOWUP_MINUTES_MIN + 1
  return GROUP_FOLLOWUP_MINUTES_MIN + (Math.abs(hash) % span)
}

export function formatGroupFollowupDuration(minutes: number): string {
  const safeMinutes = Math.max(GROUP_FOLLOWUP_MINUTES_MIN, Math.floor(minutes))
  const hours = Math.floor(safeMinutes / 60)
  const remainingMinutes = safeMinutes % 60

  if (remainingMinutes === 0) {
    return `${hours}h`
  }

  return `${hours}h${String(remainingMinutes).padStart(2, '0')}`
}

function buildReminderMessage(contactName: string, elapsedMinutes: number): string {
  const label = contactName.trim() || 'Cliente'
  return `O cliente *${label}* ficou sem resposta há mais de *${formatGroupFollowupDuration(elapsedMinutes)}*.`
}

async function fetchFollowupCandidates(): Promise<FollowupCandidate[]> {
  const { data: rpcCandidates, error: candidatesError } = await supabaseAdmin.rpc(
    'get_sla_group_followup_candidates'
  )

  if (!candidatesError) {
    return (rpcCandidates ?? []) as FollowupCandidate[]
  }

  if (!isMissingFollowupSchemaError(candidatesError)) {
    throw candidatesError
  }

  warnMissingFollowupSchemaOnce('get_sla_group_followup_candidates', candidatesError)

  const { data: conversations, error: conversationsError } = await supabaseAdmin
    .from('conversations')
    .select('id, squad_id, last_inbound_at, last_outbound_at, contact:contacts(id, name, phone), squad:squads(id, name)')
    .eq('status', 'open')
    .not('last_inbound_at', 'is', null)

  if (conversationsError) {
    throw conversationsError
  }

  return ((conversations ?? []) as unknown as CandidateConversationRow[])
    .filter((conversation) => {
      const phone = conversation.contact?.phone ?? ''
      if (!phone.endsWith('-group') && !/@g\.us$/i.test(phone)) {
        return false
      }

      if (!conversation.contact || !conversation.squad || !conversation.last_inbound_at) {
        return false
      }

      if (!conversation.last_outbound_at) {
        return true
      }

      return (
        new Date(conversation.last_inbound_at).getTime() >
        new Date(conversation.last_outbound_at).getTime()
      )
    })
    .map((conversation) => ({
      id: conversation.id,
      squad_id: conversation.squad_id,
      squad_name: conversation.squad?.name ?? '',
      contact_id: conversation.contact!.id,
      contact_name: conversation.contact!.name,
      contact_phone: conversation.contact!.phone,
      last_inbound_at: conversation.last_inbound_at!,
    }))
}

async function fetchOfficialGroupContacts(): Promise<OfficialGroupContact[]> {
  if (cachedOfficialGroups && cachedOfficialGroups.expiresAt > Date.now()) {
    return cachedOfficialGroups.contacts
  }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone')
    .or('phone.like.%-group,phone.like.%@g.us')

  if (error) {
    throw error
  }

  const contacts = (data ?? [])
    .filter((contact) => typeof contact.name === 'string' && typeof contact.phone === 'string')
    .map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
    }))

  cachedOfficialGroups = {
    expiresAt: Date.now() + OFFICIAL_GROUP_CACHE_TTL_MS,
    contacts,
  }

  return contacts
}

export function pickOfficialGroupContact(
  squadName: string,
  contacts: OfficialGroupContact[]
): OfficialGroupContact | null {
  const configuredNames = OFFICIAL_GROUP_NAMES_BY_SQUAD[squadName]
  if (!configuredNames?.length) {
    return null
  }

  for (const configuredName of configuredNames) {
    const normalizedConfiguredName = normalizeComparableText(configuredName)
    const exactMatch = contacts.find(
      (contact) => normalizeComparableText(contact.name) === normalizedConfiguredName
    )

    if (exactMatch) {
      return exactMatch
    }
  }

  for (const configuredName of configuredNames) {
    const normalizedConfiguredName = normalizeComparableText(configuredName)
    const partialMatch = contacts.find((contact) =>
      normalizeComparableText(contact.name).includes(normalizedConfiguredName)
    )

    if (partialMatch) {
      return partialMatch
    }
  }

  return null
}

async function sendTextToOfficialGroup(phone: string, message: string): Promise<void> {
  const account = getFollowupZapiAccount()
  if (!account) {
    throw new Error('Z-API nao configurada para follow-up automatico.')
  }

  const response = await fetchZapiWithClientTokenFallback(`${getZapiBaseUrl(account)}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getZapiHeaders(account),
    },
    body: JSON.stringify({
      phone: toZapiPhone(phone),
      message,
    }),
  })

  if (response.ok) {
    return
  }

  const rawBody = await response.text().catch(() => '')
  throw new Error(`Falha ao enviar follow-up (${response.status}): ${rawBody}`)
}

export async function resolveSlaGroupFollowups(conversationIds: string[]): Promise<void> {
  if (!isSlaGroupFollowupEnabled()) {
    return
  }

  const uniqueConversationIds = Array.from(new Set(conversationIds.filter(Boolean)))
  if (uniqueConversationIds.length === 0) {
    return
  }

  const updateBuilder = supabaseAdmin
    .from('sla_group_followups')
    .update({ resolved_at: new Date().toISOString() }) as unknown as
    | {
        in?: (column: string, values: string[]) => {
          is?: (column: string, value: null) => Promise<{ error?: unknown }>
        }
      }
    | Promise<{ error?: unknown }>

  if (!updateBuilder || typeof updateBuilder !== 'object' || !('in' in updateBuilder) || typeof updateBuilder.in !== 'function') {
    return
  }

  const filterBuilder = updateBuilder.in('conversation_id', uniqueConversationIds)
  if (!filterBuilder?.is || typeof filterBuilder.is !== 'function') {
    return
  }

  const { error } = await filterBuilder.is('resolved_at', null)

  if (error) {
    if (isMissingFollowupSchemaError(error)) {
      warnMissingFollowupSchemaOnce('resolveSlaGroupFollowups', error)
      return
    }

    console.error('Failed to resolve SLA group follow-ups:', error)
  }
}

async function fetchSystemHealthFollowupRows(
  waitingConversationIds: Set<string>
): Promise<ActiveFollowup[]> {
  if (waitingConversationIds.size === 0) {
    return []
  }

  const { data, error } = await supabaseAdmin
    .from('system_health')
    .select('id, metadata')
    .eq('service', 'sla_group_followup')
    .eq('status', 'connected')
    .order('checked_at', { ascending: false })
    .limit(Math.max(1000, waitingConversationIds.size * 5))

  if (error) {
    console.error('Failed to load fallback SLA group follow-up state:', error)
    return []
  }

  const latestByConversationId = new Map<string, ActiveFollowup>()

  for (const row of data ?? []) {
    const metadata = readSystemHealthFollowupMetadata(row.metadata)
    if (!metadata || !waitingConversationIds.has(metadata.conversationId)) {
      continue
    }

    if (latestByConversationId.has(metadata.conversationId)) {
      continue
    }

    latestByConversationId.set(metadata.conversationId, {
      id: row.id,
      conversation_id: metadata.conversationId,
      squad_id: metadata.squadId,
      official_group_contact_id: metadata.officialGroupContactId,
      tracked_last_inbound_at: metadata.trackedLastInboundAt,
      last_notified_at: metadata.lastNotifiedAt,
      next_threshold_minutes: metadata.nextThresholdMinutes,
      notification_count: metadata.notificationCount,
      resolved_at: null,
    })
  }

  return Array.from(latestByConversationId.values())
}

async function fetchActiveFollowupRows(
  waitingConversationIds: Set<string>
): Promise<{ rows: ActiveFollowup[]; store: FollowupStateStore }> {
  const { data: activeRows, error: activeRowsError } = await supabaseAdmin
    .from('sla_group_followups')
    .select(
      'id, conversation_id, squad_id, official_group_contact_id, tracked_last_inbound_at, last_notified_at, next_threshold_minutes, notification_count, resolved_at'
    )
    .is('resolved_at', null)

  if (!activeRowsError) {
    return {
      rows: (activeRows ?? []) as ActiveFollowup[],
      store: 'table',
    }
  }

  if (!isMissingFollowupSchemaError(activeRowsError)) {
    console.error('Failed to load active SLA group follow-ups:', activeRowsError)
    return { rows: [], store: 'table' }
  }

  warnMissingFollowupSchemaOnce('load-active-followups', activeRowsError)
  return {
    rows: await fetchSystemHealthFollowupRows(waitingConversationIds),
    store: 'system_health',
  }
}

async function resolveStaleFollowupRows(
  store: FollowupStateStore,
  staleFollowupIds: string[],
  now: Date
): Promise<void> {
  if (store !== 'table' || staleFollowupIds.length === 0) {
    return
  }

  await supabaseAdmin
    .from('sla_group_followups')
    .update({ resolved_at: now.toISOString() })
    .in('id', staleFollowupIds)
    .is('resolved_at', null)
}

async function persistFollowupState(
  store: FollowupStateStore,
  active: ActiveFollowup | null,
  candidate: FollowupCandidate,
  officialGroup: OfficialGroupContact,
  values: {
    tracked_last_inbound_at: string
    last_notified_at: string | null
    next_threshold_minutes: number
    notification_count: number
  }
): Promise<void> {
  if (store === 'system_health') {
    const metadata: SystemHealthFollowupMetadata = {
      kind: 'sla_group_followup',
      conversationId: candidate.id,
      squadId: candidate.squad_id,
      officialGroupContactId: officialGroup.id,
      trackedLastInboundAt: values.tracked_last_inbound_at,
      lastNotifiedAt: values.last_notified_at,
      nextThresholdMinutes: values.next_threshold_minutes,
      notificationCount: values.notification_count,
    }

    const { error } = await supabaseAdmin
      .from('system_health')
      .insert({
        service: 'sla_group_followup',
        status: 'connected',
        metadata: metadata as unknown as Json,
      })

    if (error) {
      console.error('Failed to persist fallback SLA group follow-up state:', error)
    }

    return
  }

  if (active) {
    const { error } = await supabaseAdmin
      .from('sla_group_followups')
      .update({
        official_group_contact_id: officialGroup.id,
        tracked_last_inbound_at: values.tracked_last_inbound_at,
        last_notified_at: values.last_notified_at,
        next_threshold_minutes: values.next_threshold_minutes,
        notification_count: values.notification_count,
      })
      .eq('id', active.id)

    if (error) {
      console.error('Failed to update SLA group follow-up state:', error)
    }

    return
  }

  const { error } = await supabaseAdmin
    .from('sla_group_followups')
    .insert({
      conversation_id: candidate.id,
      squad_id: candidate.squad_id,
      official_group_contact_id: officialGroup.id,
      tracked_last_inbound_at: values.tracked_last_inbound_at,
      last_notified_at: values.last_notified_at,
      next_threshold_minutes: values.next_threshold_minutes,
      notification_count: values.notification_count,
    })

  if (error) {
    console.error('Failed to insert SLA group follow-up state:', error)
  }
}

export async function processSlaGroupFollowups(now = new Date()): Promise<void> {
  if (!isSlaGroupFollowupEnabled()) {
    return
  }

  if (!getFollowupZapiAccount()) {
    return
  }

  let normalizedCandidates: FollowupCandidate[]
  try {
    normalizedCandidates = await fetchFollowupCandidates()
  } catch (error) {
    console.error('get_sla_group_followup_candidates RPC error:', error)
    return
  }

  const allOfficialGroupContacts = await fetchOfficialGroupContacts()
  const officialGroupBySquadName = new Map<string, OfficialGroupContact | null>()
  const officialGroupIds = new Set<string>()

  for (const squadName of Object.keys(OFFICIAL_GROUP_NAMES_BY_SQUAD)) {
    const officialGroup = pickOfficialGroupContact(squadName, allOfficialGroupContacts)
    officialGroupBySquadName.set(squadName, officialGroup)

    if (officialGroup) {
      officialGroupIds.add(officialGroup.id)
    }
  }

  const waitingConversationIds = new Set(normalizedCandidates.map((candidate) => candidate.id))
  const { rows: activeRows, store: followupStore } = await fetchActiveFollowupRows(waitingConversationIds)
  const staleFollowupIds = (activeRows ?? [])
    .filter((row) => !waitingConversationIds.has(row.conversation_id))
    .map((row) => row.id)

  await resolveStaleFollowupRows(followupStore, staleFollowupIds, now)

  const activeByConversationId = new Map(
    (activeRows ?? [])
      .filter((row) => waitingConversationIds.has(row.conversation_id))
      .map((row) => [row.conversation_id, row as ActiveFollowup])
  )

  for (const candidate of normalizedCandidates) {
    if (officialGroupIds.has(candidate.contact_id)) {
      continue
    }

    const officialGroup = officialGroupBySquadName.get(candidate.squad_name) ?? null

    if (!officialGroup) {
      continue
    }

    if (officialGroup.id === candidate.contact_id) {
      continue
    }

    const active = activeByConversationId.get(candidate.id)
    const currentInboundAt = candidate.last_inbound_at

    if (active && new Date(currentInboundAt).getTime() > new Date(active.tracked_last_inbound_at).getTime()) {
      const resetThreshold = getDeterministicGroupFollowupMinutes(
        `${candidate.id}:${currentInboundAt}:${active.notification_count}`
      )

      await persistFollowupState(followupStore, active, candidate, officialGroup, {
        tracked_last_inbound_at: currentInboundAt,
        last_notified_at: null,
        next_threshold_minutes: resetThreshold,
        notification_count: active.notification_count,
      })

      continue
    }

    const anchorAt = active?.last_notified_at ?? active?.tracked_last_inbound_at ?? currentInboundAt
    const thresholdMinutes =
      active?.next_threshold_minutes ??
      getDeterministicGroupFollowupMinutes(`${candidate.id}:${currentInboundAt}:0`)

    const elapsedSinceAnchor = calcBusinessMinutes(new Date(anchorAt), now)
    if (elapsedSinceAnchor < thresholdMinutes) {
      continue
    }

    const totalElapsedMinutes = calcBusinessMinutes(new Date(currentInboundAt), now)
    const reminderMessage = buildReminderMessage(
      candidate.contact_name ?? candidate.contact_phone,
      Math.max(totalElapsedMinutes, thresholdMinutes)
    )

    try {
      await sendTextToOfficialGroup(officialGroup.phone, reminderMessage)
    } catch (error) {
      console.error('Failed to send SLA group follow-up message:', {
        conversationId: candidate.id,
        squadId: candidate.squad_id,
        squadName: candidate.squad_name,
        officialGroupPhone: officialGroup.phone,
        error,
      })
      continue
    }

    const notificationCount = (active?.notification_count ?? 0) + 1
    const nextThresholdMinutes = getDeterministicGroupFollowupMinutes(
      `${candidate.id}:${currentInboundAt}:${notificationCount}`
    )

    await persistFollowupState(followupStore, active ?? null, candidate, officialGroup, {
      tracked_last_inbound_at: currentInboundAt,
      last_notified_at: now.toISOString(),
      next_threshold_minutes: nextThresholdMinutes,
      notification_count: notificationCount,
    })
  }
}
