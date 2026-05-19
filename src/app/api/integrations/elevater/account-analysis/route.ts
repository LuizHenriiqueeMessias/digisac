import { createHash, timingSafeEqual } from 'node:crypto'

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { normalizeGroupPhone, isGroupPhone, toZapiPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import {
  buildElevaterAnalysisMessage,
  normalizeElevaterMarketplaceKey,
  normalizeElevaterStatus,
  scoreElevaterGroupCandidate,
  type ElevaterAnalysisStatus,
} from '@/lib/integrations/elevater'
import { getSupportAccountById } from '@/lib/support-accounts'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
} from '@/lib/zapi/accounts'

export const runtime = 'nodejs'

type AdminClient = ReturnType<typeof createAdminClient>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UntypedTable = any

type ContactRow = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
  support_account_id: string | null
}

type ElevaterClientLinkRow = {
  id: string
  elevater_client_id: string
  client_name: string
  marketplace: string | null
  marketplace_key: string
  contact_id: string | null
  group_phone: string | null
  squad_id: string | null
  support_account_id: string | null
  enabled: boolean
}

type ElevaterTeamLinkRow = {
  id: string
  team_id: string
  team_name: string
  marketplace: string | null
  marketplace_key: string
  contact_id: string | null
  group_phone: string | null
  squad_id: string | null
  support_account_id: string | null
  enabled: boolean
}

type MondayInteractionLinkRow = {
  id: string
  contact_id: string
  squad_id: string
  group_name: string | null
  contact?: ContactRow | ContactRow[] | null
  responsible_board?:
    | {
        responsible_name?: string | null
        monday_board_id?: string | null
      }
    | Array<{
        responsible_name?: string | null
        monday_board_id?: string | null
      }>
    | null
}

type ElevaterAlertRow = {
  id: string
  send_status: string
  message_id: string | null
  conversation_id: string | null
}

type NormalizedPayload = {
  eventId: string
  clientId: string
  clientName: string
  teamId: string | null
  teamName: string | null
  marketplace: string | null
  marketplaceKey: string
  status: ElevaterAnalysisStatus
  analysisDate: string
  reason: string
  resolutions: string[]
  metrics: Record<string, unknown>
  groupPhone: string | null
  groupName: string | null
  confidence: number | null
  messageBody: string | null
}

type ResolvedTarget = {
  linkId: string | null
  teamLinkId: string | null
  contact: ContactRow
  squadId: string
  supportAccountId: string
  matchedBy: 'team' | 'link' | 'phone' | 'name'
  responsibleName: string | null
  mondayBoardId: string | null
  score?: number
}

class IntegrationError extends Error {
  code: string
  status: number
  details: unknown

  constructor(code: string, message: string, status = 500, details: unknown = null) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

const RawPayloadSchema = z.object({
  eventId: z.unknown().optional(),
  event_id: z.unknown().optional(),
  clientId: z.unknown().optional(),
  client_id: z.unknown().optional(),
  accountId: z.unknown().optional(),
  account_id: z.unknown().optional(),
  id: z.unknown().optional(),
  clientName: z.unknown().optional(),
  client_name: z.unknown().optional(),
  accountName: z.unknown().optional(),
  account_name: z.unknown().optional(),
  name: z.unknown().optional(),
  teamId: z.unknown().optional(),
  team_id: z.unknown().optional(),
  teamName: z.unknown().optional(),
  team_name: z.unknown().optional(),
  squadId: z.unknown().optional(),
  squad_id: z.unknown().optional(),
  squadName: z.unknown().optional(),
  squad_name: z.unknown().optional(),
  marketplace: z.unknown().optional(),
  channel: z.unknown().optional(),
  status: z.unknown().optional(),
  situation: z.unknown().optional(),
  analysisDate: z.unknown().optional(),
  analysis_date: z.unknown().optional(),
  analyzedAt: z.unknown().optional(),
  analyzed_at: z.unknown().optional(),
  date: z.unknown().optional(),
  reason: z.unknown().optional(),
  motivo: z.unknown().optional(),
  diagnosis: z.unknown().optional(),
  resolucoes: z.unknown().optional(),
  resolutions: z.unknown().optional(),
  recommendations: z.unknown().optional(),
  metrics: z.unknown().optional(),
  groupPhone: z.unknown().optional(),
  group_phone: z.unknown().optional(),
  groupName: z.unknown().optional(),
  group_name: z.unknown().optional(),
  confidence: z.unknown().optional(),
  messageBody: z.unknown().optional(),
  message_body: z.unknown().optional(),
}).passthrough()

const LINK_SELECT = [
  'id',
  'elevater_client_id',
  'client_name',
  'marketplace',
  'marketplace_key',
  'contact_id',
  'group_phone',
  'squad_id',
  'support_account_id',
  'enabled',
].join(', ')

const TEAM_LINK_SELECT = [
  'id',
  'team_id',
  'team_name',
  'marketplace',
  'marketplace_key',
  'contact_id',
  'group_phone',
  'squad_id',
  'support_account_id',
  'enabled',
].join(', ')

const CONTACT_SELECT = 'id, name, phone, default_squad_id, support_account_id'

const MONDAY_INTERACTION_LINK_SELECT = [
  'id',
  'contact_id',
  'squad_id',
  'group_name',
  `contact:contacts(${CONTACT_SELECT})`,
  'responsible_board:monday_interaction_responsible_boards(responsible_name, monday_board_id)',
].join(', ')

const INTEGRATION_ACTOR = {
  userId: null,
  email: 'elevater@integration.local',
  name: 'Elevater',
  role: 'integration',
}

function fromUntyped(admin: AdminClient, tableName: string): UntypedTable {
  return admin.from(tableName as never) as unknown as UntypedTable
}

function readSecret(request: Request): string {
  const authorization = request.headers.get('authorization') ?? ''
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  return bearer || request.headers.get('x-elevater-secret')?.trim() || ''
}

function secureCompare(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left)
  const rightBuffer = Buffer.from(right)

  if (leftBuffer.length !== rightBuffer.length) {
    return false
  }

  return timingSafeEqual(leftBuffer, rightBuffer)
}

function isAuthorized(request: Request): boolean {
  const expectedSecret = process.env.ELEVATER_INTEGRATION_SECRET?.trim() ?? ''
  if (!expectedSecret) {
    throw new IntegrationError(
      'secret_not_configured',
      'ELEVATER_INTEGRATION_SECRET nao esta configurado.',
      503
    )
  }

  return secureCompare(readSecret(request), expectedSecret)
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) return trimmed
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value)
    }
  }

  return ''
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean)
  }

  if (typeof value === 'string') {
    return value
      .split(/\n|;/)
      .map((entry) => entry.trim())
      .filter(Boolean)
  }

  return []
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  return value as Record<string, unknown>
}

function nullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string') {
    const parsed = Number(value.replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : null
  }

  return null
}

function normalizeDate(value: string): string {
  const parsed = value ? new Date(value) : new Date()
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString()
  }

  return parsed.toISOString()
}

function buildSyntheticEventId(payload: Omit<NormalizedPayload, 'eventId'>): string {
  return createHash('sha256')
    .update([
      payload.clientId,
      payload.marketplaceKey,
      payload.status,
      payload.analysisDate,
      payload.reason,
    ].join('|'))
    .digest('hex')
}

function normalizePayload(rawBody: unknown): NormalizedPayload {
  const parsed = RawPayloadSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw new IntegrationError('invalid_payload', 'Payload invalido.', 400, parsed.error.flatten())
  }

  const raw = parsed.data
  const clientId = firstString(raw.clientId, raw.client_id, raw.accountId, raw.account_id, raw.id)
  const clientName = firstString(raw.clientName, raw.client_name, raw.accountName, raw.account_name, raw.name)
  const teamId = firstString(raw.teamId, raw.team_id, raw.squadId, raw.squad_id) || null
  const teamName = firstString(raw.teamName, raw.team_name, raw.squadName, raw.squad_name) || null
  const marketplace = firstString(raw.marketplace, raw.channel) || null
  const marketplaceKey = normalizeElevaterMarketplaceKey(marketplace)
  const status = normalizeElevaterStatus(firstString(raw.status, raw.situation))
  const analysisDate = normalizeDate(firstString(raw.analysisDate, raw.analysis_date, raw.analyzedAt, raw.analyzed_at, raw.date))
  const reason = firstString(raw.reason, raw.motivo, raw.diagnosis)
  const normalizedWithoutEvent = {
    clientId,
    clientName,
    teamId,
    teamName,
    marketplace,
    marketplaceKey,
    status,
    analysisDate,
    reason,
    resolutions: stringArray(raw.resolutions ?? raw.resolucoes ?? raw.recommendations),
    metrics: objectRecord(raw.metrics),
    groupPhone: firstString(raw.groupPhone, raw.group_phone) || null,
    groupName: firstString(raw.groupName, raw.group_name) || null,
    confidence: nullableNumber(raw.confidence),
    messageBody: firstString(raw.messageBody, raw.message_body) || null,
  }
  const eventId = firstString(raw.eventId, raw.event_id) || buildSyntheticEventId(normalizedWithoutEvent)

  if (!clientId) {
    throw new IntegrationError('client_id_required', 'clientId e obrigatorio.', 400)
  }

  if (!clientName) {
    throw new IntegrationError('client_name_required', 'clientName e obrigatorio.', 400)
  }

  if (!reason) {
    throw new IntegrationError('reason_required', 'reason e obrigatorio.', 400)
  }

  return {
    eventId,
    ...normalizedWithoutEvent,
  }
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function supportAccountIdFor(contact: ContactRow, fallback: string | null | undefined): string {
  return getSupportAccountById(contact.support_account_id ?? fallback ?? DEFAULT_SUPPORT_ACCOUNT_ID).id
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505')
}

async function findClientLink(
  admin: AdminClient,
  clientId: string,
  marketplaceKey: string
): Promise<ElevaterClientLinkRow | null> {
  const exact = await fromUntyped(admin, 'elevater_client_links')
    .select(LINK_SELECT)
    .eq('elevater_client_id', clientId)
    .eq('marketplace_key', marketplaceKey)
    .eq('enabled', true)
    .maybeSingle()

  if (exact.error) {
    throw exact.error
  }

  if (exact.data) {
    return exact.data as ElevaterClientLinkRow
  }

  if (!marketplaceKey) {
    return null
  }

  const generic = await fromUntyped(admin, 'elevater_client_links')
    .select(LINK_SELECT)
    .eq('elevater_client_id', clientId)
    .eq('marketplace_key', '')
    .eq('enabled', true)
    .maybeSingle()

  if (generic.error) {
    throw generic.error
  }

  return (generic.data as ElevaterClientLinkRow | null) ?? null
}

async function findContactById(admin: AdminClient, contactId: string): Promise<ContactRow | null> {
  const { data, error } = await admin
    .from('contacts')
    .select(CONTACT_SELECT)
    .eq('id', contactId)
    .maybeSingle()

  if (error) {
    throw error
  }

  return (data as ContactRow | null) ?? null
}

async function findInteractionLinkForContact(
  admin: AdminClient,
  contactId: string,
  squadId: string | null = null
): Promise<MondayInteractionLinkRow | null> {
  async function query(preferredSquadId: string | null) {
    let builder = fromUntyped(admin, 'monday_interaction_group_links')
      .select(MONDAY_INTERACTION_LINK_SELECT)
      .eq('contact_id', contactId)
      .eq('enabled', true)
      .order('updated_at', { ascending: false })
      .limit(1)

    if (preferredSquadId) {
      builder = builder.eq('squad_id', preferredSquadId)
    }

    const { data, error } = await builder.maybeSingle()
    if (error) throw error
    return (data as MondayInteractionLinkRow | null) ?? null
  }

  return (await query(squadId)) ?? (squadId ? await query(null) : null)
}

function targetFromContactAndInteractionLink(params: {
  contact: ContactRow
  interactionLink: MondayInteractionLinkRow | null
  configuredLink?: ElevaterClientLinkRow | null
  teamLink?: ElevaterTeamLinkRow | null
  matchedBy: ResolvedTarget['matchedBy']
  linkId: string | null
  teamLinkId?: string | null
  score?: number
}): ResolvedTarget | null {
  if (!isGroupPhone(params.contact.phone)) {
    return null
  }

  const squadId =
    params.teamLink?.squad_id ??
    params.configuredLink?.squad_id ??
    params.interactionLink?.squad_id ??
    params.contact.default_squad_id

  if (!squadId) {
    return null
  }

  const responsibleBoard = one(params.interactionLink?.responsible_board)

  return {
    linkId: params.linkId,
    teamLinkId: params.teamLinkId ?? params.teamLink?.id ?? null,
    contact: params.contact,
    squadId,
    supportAccountId: supportAccountIdFor(
      params.contact,
      params.teamLink?.support_account_id ?? params.configuredLink?.support_account_id
    ),
    matchedBy: params.matchedBy,
    responsibleName: responsibleBoard?.responsible_name ?? null,
    mondayBoardId: responsibleBoard?.monday_board_id ?? null,
    score: params.score,
  }
}

async function findTeamLink(
  admin: AdminClient,
  teamId: string,
  marketplaceKey: string
): Promise<ElevaterTeamLinkRow | null> {
  const exact = await fromUntyped(admin, 'elevater_team_links')
    .select(TEAM_LINK_SELECT)
    .eq('team_id', teamId)
    .eq('marketplace_key', marketplaceKey)
    .eq('enabled', true)
    .maybeSingle()

  if (exact.error) {
    throw exact.error
  }

  if (exact.data) {
    return exact.data as ElevaterTeamLinkRow
  }

  if (!marketplaceKey) {
    return null
  }

  // Generic (no marketplace) team mapping — covers cross-marketplace squads.
  const generic = await fromUntyped(admin, 'elevater_team_links')
    .select(TEAM_LINK_SELECT)
    .eq('team_id', teamId)
    .eq('marketplace_key', '')
    .eq('enabled', true)
    .maybeSingle()

  if (generic.error) {
    throw generic.error
  }

  return (generic.data as ElevaterTeamLinkRow | null) ?? null
}

async function resolveTargetFromTeamLink(
  admin: AdminClient,
  link: ElevaterTeamLinkRow
): Promise<ResolvedTarget | null> {
  let contact = link.contact_id ? await findContactById(admin, link.contact_id) : null

  if (!contact && link.group_phone) {
    contact = await findContactByPhone(admin, link.group_phone, link.support_account_id)
  }

  if (!contact) {
    return null
  }

  const interactionLink = await findInteractionLinkForContact(admin, contact.id, link.squad_id)
  return targetFromContactAndInteractionLink({
    contact,
    interactionLink,
    teamLink: link,
    matchedBy: 'team',
    linkId: null,
    teamLinkId: link.id,
  })
}

async function upsertClientLink(
  admin: AdminClient,
  payload: NormalizedPayload,
  target: {
    contact: ContactRow | null
    squadId: string | null
    supportAccountId: string | null
    resolver: 'auto_phone' | 'auto_name' | 'unmapped'
    enabled: boolean
  }
): Promise<string | null> {
  const now = new Date().toISOString()
  const { data, error } = await fromUntyped(admin, 'elevater_client_links')
    .upsert({
      elevater_client_id: payload.clientId,
      client_name: payload.clientName,
      marketplace: payload.marketplace,
      marketplace_key: payload.marketplaceKey,
      contact_id: target.contact?.id ?? null,
      group_phone: target.contact?.phone ?? normalizeGroupPhone(payload.groupPhone),
      squad_id: target.squadId,
      support_account_id: target.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID,
      resolver: target.resolver,
      enabled: target.enabled,
      last_resolved_at: target.enabled ? now : null,
      updated_at: now,
    }, {
      onConflict: 'elevater_client_id,marketplace_key',
    })
    .select('id')
    .maybeSingle()

  if (error) {
    console.warn('[elevater] failed to upsert client link', {
      clientId: payload.clientId,
      marketplaceKey: payload.marketplaceKey,
      error,
    })
    return null
  }

  return typeof data?.id === 'string' ? data.id : null
}

async function resolveTargetFromConfiguredLink(
  admin: AdminClient,
  link: ElevaterClientLinkRow
): Promise<ResolvedTarget | null> {
  let contact = link.contact_id ? await findContactById(admin, link.contact_id) : null

  if (!contact && link.group_phone) {
    contact = await findContactByPhone(admin, link.group_phone, link.support_account_id)
  }

  if (!contact) {
    return null
  }

  const interactionLink = await findInteractionLinkForContact(admin, contact.id, link.squad_id)
  return targetFromContactAndInteractionLink({
    contact,
    interactionLink,
    configuredLink: link,
    matchedBy: 'link',
    linkId: link.id,
  })
}

async function findContactByPhone(
  admin: AdminClient,
  phone: string | null | undefined,
  supportAccountId?: string | null
): Promise<ContactRow | null> {
  const phoneVariants = getGroupPhoneVariants(phone)
  if (phoneVariants.length === 0) {
    return null
  }

  let query = admin
    .from('contacts')
    .select(CONTACT_SELECT)
    .in('phone', phoneVariants)
    .order('updated_at', { ascending: false })
    .limit(5)

  if (supportAccountId) {
    query = query.eq('support_account_id', supportAccountId)
  }

  const { data, error } = await query

  if (error) {
    throw error
  }

  return ((data ?? []) as ContactRow[]).find((contact) => isGroupPhone(contact.phone)) ?? null
}

async function resolveTargetFromPhone(
  admin: AdminClient,
  payload: NormalizedPayload
): Promise<ResolvedTarget | null> {
  const contact = await findContactByPhone(admin, payload.groupPhone)
  if (!contact) {
    return null
  }

  const interactionLink = await findInteractionLinkForContact(admin, contact.id)
  const target = targetFromContactAndInteractionLink({
    contact,
    interactionLink,
    matchedBy: 'phone',
    linkId: null,
  })

  if (!target) {
    return null
  }

  const linkId = await upsertClientLink(admin, payload, {
    contact,
    squadId: target.squadId,
    supportAccountId: target.supportAccountId,
    resolver: 'auto_phone',
    enabled: true,
  })

  return { ...target, linkId }
}

async function resolveTargetFromName(
  admin: AdminClient,
  payload: NormalizedPayload
): Promise<ResolvedTarget | null> {
  const { data, error } = await fromUntyped(admin, 'monday_interaction_group_links')
    .select(MONDAY_INTERACTION_LINK_SELECT)
    .eq('enabled', true)
    .limit(2000)

  if (error) {
    throw error
  }

  const candidates = ((data ?? []) as MondayInteractionLinkRow[])
    .map((row) => {
      const contact = one(row.contact)
      if (!contact || !isGroupPhone(contact.phone)) {
        return null
      }

      const score = scoreElevaterGroupCandidate({
        clientName: payload.clientName,
        marketplace: payload.marketplace,
        groupName: row.group_name,
        contactName: contact.name,
      })

      return { row, contact, score }
    })
    .filter((candidate): candidate is { row: MondayInteractionLinkRow; contact: ContactRow; score: number } =>
      Boolean(candidate && candidate.score >= 55)
    )
    .sort((left, right) => right.score - left.score)

  const best = candidates[0]
  if (!best) {
    return null
  }

  const second = candidates[1]
  if (second && best.score - second.score < 8) {
    return null
  }

  const target = targetFromContactAndInteractionLink({
    contact: best.contact,
    interactionLink: best.row,
    matchedBy: 'name',
    linkId: null,
    score: best.score,
  })

  if (!target) {
    return null
  }

  const linkId = await upsertClientLink(admin, payload, {
    contact: best.contact,
    squadId: target.squadId,
    supportAccountId: target.supportAccountId,
    resolver: 'auto_name',
    enabled: true,
  })

  return { ...target, linkId }
}

async function resolveTarget(
  admin: AdminClient,
  payload: NormalizedPayload
): Promise<ResolvedTarget | null> {
  // 1) Team-level routing first (Phase 31.2 — Elevater sends teamId+teamName).
  if (payload.teamId) {
    const teamLink = await findTeamLink(admin, payload.teamId, payload.marketplaceKey)
    if (teamLink) {
      const target = await resolveTargetFromTeamLink(admin, teamLink)
      if (target) {
        return target
      }
    }
  }

  // 2) Legacy client-level mapping fallback.
  const configuredLink = await findClientLink(admin, payload.clientId, payload.marketplaceKey)
  if (configuredLink) {
    const target = await resolveTargetFromConfiguredLink(admin, configuredLink)
    if (target) {
      return target
    }
  }

  // 3) Heuristic fallbacks (phone + name).
  return (
    (payload.groupPhone ? await resolveTargetFromPhone(admin, payload) : null) ??
    await resolveTargetFromName(admin, payload)
  )
}

async function claimAlert(
  admin: AdminClient,
  payload: NormalizedPayload,
  rawPayload: unknown
): Promise<{ alert: ElevaterAlertRow; duplicate: boolean }> {
  const { data, error } = await fromUntyped(admin, 'elevater_analysis_alerts')
    .insert({
      event_id: payload.eventId,
      elevater_client_id: payload.clientId,
      client_name: payload.clientName,
      team_id: payload.teamId,
      team_name: payload.teamName,
      marketplace: payload.marketplace,
      marketplace_key: payload.marketplaceKey,
      status: payload.status,
      analysis_date: payload.analysisDate,
      reason: payload.reason,
      resolutions: payload.resolutions,
      metrics: payload.metrics,
      raw_payload: rawPayload,
      send_status: 'pending',
    })
    .select('id, send_status, message_id, conversation_id')
    .single()

  if (!error && data) {
    return { alert: data as ElevaterAlertRow, duplicate: false }
  }

  if (!isUniqueViolation(error)) {
    throw error
  }

  const existing = await fromUntyped(admin, 'elevater_analysis_alerts')
    .select('id, send_status, message_id, conversation_id')
    .eq('event_id', payload.eventId)
    .maybeSingle()

  if (existing.error || !existing.data) {
    throw existing.error ?? new Error('Failed to load duplicate Elevater alert')
  }

  return { alert: existing.data as ElevaterAlertRow, duplicate: true }
}

async function updateAlert(
  admin: AdminClient,
  alertId: string,
  updates: Record<string, unknown>
): Promise<void> {
  const { error } = await fromUntyped(admin, 'elevater_analysis_alerts')
    .update(updates)
    .eq('id', alertId)

  if (error) {
    console.error('[elevater] failed to update alert', { alertId, error })
  }
}

async function ensureConversation(
  admin: AdminClient,
  target: ResolvedTarget
): Promise<{ id: string }> {
  const { data: existingOpen, error: openError } = await admin
    .from('conversations')
    .select('id, status')
    .eq('contact_id', target.contact.id)
    .eq('squad_id', target.squadId)
    .eq('support_account_id', target.supportAccountId)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (openError) {
    throw openError
  }

  if (existingOpen?.id) {
    return { id: existingOpen.id as string }
  }

  const { data: existingAny, error: anyError } = await admin
    .from('conversations')
    .select('id, status')
    .eq('contact_id', target.contact.id)
    .eq('squad_id', target.squadId)
    .eq('support_account_id', target.supportAccountId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (anyError) {
    throw anyError
  }

  if (existingAny?.id) {
    const { error: reopenError } = await admin
      .from('conversations')
      .update({ status: 'open', updated_at: new Date().toISOString() })
      .eq('id', existingAny.id)

    if (reopenError) {
      throw reopenError
    }

    return { id: existingAny.id as string }
  }

  const now = new Date().toISOString()
  const { data, error } = await admin
    .from('conversations')
    .insert({
      contact_id: target.contact.id,
      squad_id: target.squadId,
      support_account_id: target.supportAccountId,
      status: 'open',
      last_outbound_at: now,
      updated_at: now,
    })
    .select('id')
    .single()

  if (error || !data?.id) {
    throw error ?? new Error('Failed to create Elevater alert conversation')
  }

  return { id: data.id as string }
}

async function persistMessage(
  admin: AdminClient,
  params: {
    conversationId: string
    supportAccountId: string
    externalId: string | null
    body: string
    status: 'sent' | 'failed'
  }
): Promise<string | null> {
  async function insert(externalId: string | null) {
    return admin
      .from('messages')
      .insert({
        conversation_id: params.conversationId,
        external_id: externalId,
        direction: 'outbound',
        body: params.body,
        sender_name: 'Elevater',
        status: params.status,
        support_account_id: params.supportAccountId,
      })
      .select('id')
      .single()
  }

  let result = await insert(params.externalId)
  if (result.error && params.externalId) {
    result = await insert(null)
  }

  if (result.error || !result.data?.id) {
    console.error('[elevater] failed to persist outbound alert message', {
      conversationId: params.conversationId,
      error: result.error,
    })
    return null
  }

  const now = new Date().toISOString()
  await admin
    .from('conversations')
    .update({
      last_outbound_at: params.status === 'sent' ? now : undefined,
      updated_at: now,
    })
    .eq('id', params.conversationId)

  return result.data.id as string
}

async function readResponseBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text()
    try {
      return text ? JSON.parse(text) : null
    } catch {
      return text
    }
  } catch {
    return null
  }
}

function extractZapiMessageId(body: unknown): string | null {
  if (!body || typeof body !== 'object') {
    return null
  }

  const record = body as Record<string, unknown>
  return firstString(record.messageId, record.zaapId, record.id) || null
}

async function sendWhatsAppAlert(
  target: ResolvedTarget,
  message: string
): Promise<{ zapiMessageId: string | null; responseBody: unknown }> {
  const supportAccount = getSupportAccountById(target.supportAccountId)
  const zapiAccount = getZapiAccountConfig(supportAccount.slug)

  if (!zapiAccount) {
    throw new IntegrationError(
      'zapi_account_not_configured',
      `Conta Z-API ${supportAccount.slug} nao configurada.`,
      503
    )
  }

  const response = await fetchZapiWithClientTokenFallback(`${getZapiBaseUrl(zapiAccount)}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getZapiHeaders(zapiAccount),
    },
    body: JSON.stringify({
      phone: toZapiPhone(target.contact.phone),
      message,
    }),
    cache: 'no-store',
  })
  const responseBody = await readResponseBody(response)

  if (!response.ok) {
    throw new IntegrationError(
      'zapi_send_failed',
      `Z-API respondeu HTTP ${response.status}.`,
      502,
      { status: response.status, body: responseBody }
    )
  }

  return {
    zapiMessageId: extractZapiMessageId(responseBody),
    responseBody,
  }
}

async function writeIntegrationAudit(
  admin: AdminClient,
  request: Request,
  params: {
    alertId: string
    payload: NormalizedPayload
    target?: ResolvedTarget | null
    conversationId?: string | null
    messageId?: string | null
    status: 'success' | 'failure'
    reason?: string | null
  }
): Promise<void> {
  await writeAuditEvent(admin, {
    actor: INTEGRATION_ACTOR,
    action: 'integration.elevater.account_analysis',
    entityType: 'elevater_analysis_alert',
    entityId: params.alertId,
    conversationId: params.conversationId ?? null,
    squadId: params.target?.squadId ?? null,
    status: params.status,
    metadata: {
      clientId: params.payload.clientId,
      clientName: params.payload.clientName,
      teamId: params.payload.teamId,
      teamName: params.payload.teamName,
      marketplace: params.payload.marketplace,
      marketplaceKey: params.payload.marketplaceKey,
      analysisStatus: params.payload.status,
      matchedBy: params.target?.matchedBy,
      contactId: params.target?.contact.id,
      messageId: params.messageId,
      reason: params.reason ?? undefined,
    },
    request: getAuditRequestContext(request),
  })
}

export async function POST(request: Request) {
  try {
    if (!isAuthorized(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  } catch (error) {
    if (error instanceof IntegrationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }

    throw error
  }

  let rawBody: unknown
  let payload: NormalizedPayload

  try {
    rawBody = await request.json()
    payload = normalizePayload(rawBody)
  } catch (error) {
    if (error instanceof IntegrationError) {
      return NextResponse.json(
        { error: error.message, code: error.code, details: error.details },
        { status: error.status }
      )
    }

    return NextResponse.json({ error: 'JSON invalido.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { alert, duplicate } = await claimAlert(admin, payload, rawBody)

  if (duplicate) {
    // Already delivered to WhatsApp — stay idempotent, never re-send.
    if (alert.send_status === 'sent') {
      return NextResponse.json({
        ok: true,
        duplicate: true,
        sent: true,
        alertId: alert.id,
        sendStatus: alert.send_status,
        messageId: alert.message_id,
        conversationId: alert.conversation_id,
      })
    }

    // Previously unmapped / failed / stuck-pending: refresh the alert from the
    // incoming payload and re-attempt resolution + delivery. This lets a stale
    // alert self-heal once a missing mapping is added on the Elevax side, without
    // the Elevater having to mint a brand-new event id.
    await updateAlert(admin, alert.id, {
      team_id: payload.teamId,
      team_name: payload.teamName,
      marketplace: payload.marketplace,
      marketplace_key: payload.marketplaceKey,
      status: payload.status,
      analysis_date: payload.analysisDate,
      reason: payload.reason,
      resolutions: payload.resolutions,
      metrics: payload.metrics,
      raw_payload: rawBody,
      send_status: 'pending',
      error: null,
    })

    return deliverElevaterAlert(admin, request, { ...alert, send_status: 'pending' }, payload, { duplicate: true })
  }

  return deliverElevaterAlert(admin, request, alert, payload, { duplicate: false })
}

async function deliverElevaterAlert(
  admin: AdminClient,
  request: Request,
  alert: ElevaterAlertRow,
  payload: NormalizedPayload,
  { duplicate }: { duplicate: boolean }
): Promise<NextResponse> {
  const messageBody = payload.messageBody ?? buildElevaterAnalysisMessage(payload)

  try {
    const target = await resolveTarget(admin, payload)

    if (!target) {
      const linkId = await upsertClientLink(admin, payload, {
        contact: null,
        squadId: null,
        supportAccountId: null,
        resolver: 'unmapped',
        enabled: false,
      })

      await updateAlert(admin, alert.id, {
        link_id: linkId,
        send_status: 'unmapped',
        error: 'Nenhum grupo vinculado ao cliente no Elevax.',
      })
      await writeIntegrationAudit(admin, request, {
        alertId: alert.id,
        payload,
        target: null,
        status: 'failure',
        reason: 'unmapped_client',
      })

      return NextResponse.json({
        ok: true,
        sent: false,
        needsMapping: true,
        duplicate,
        alertId: alert.id,
        reason: 'Cliente sem grupo vinculado no Elevax.',
      }, { status: 202 })
    }

    const conversation = await ensureConversation(admin, target)
    const sendResult = await sendWhatsAppAlert(target, messageBody)
    const messageId = await persistMessage(admin, {
      conversationId: conversation.id,
      supportAccountId: target.supportAccountId,
      externalId: sendResult.zapiMessageId,
      body: messageBody,
      status: 'sent',
    })

    await updateAlert(admin, alert.id, {
      link_id: target.linkId,
      team_link_id: target.teamLinkId,
      contact_id: target.contact.id,
      squad_id: target.squadId,
      support_account_id: target.supportAccountId,
      conversation_id: conversation.id,
      message_id: messageId,
      zapi_message_id: sendResult.zapiMessageId,
      send_status: 'sent',
      error: null,
    })
    await writeIntegrationAudit(admin, request, {
      alertId: alert.id,
      payload,
      target,
      conversationId: conversation.id,
      messageId,
      status: 'success',
    })

    return NextResponse.json({
      ok: true,
      sent: true,
      duplicate,
      alertId: alert.id,
      conversationId: conversation.id,
      messageId,
      zapiMessageId: sendResult.zapiMessageId,
      matchedBy: target.matchedBy,
      groupName: target.contact.name,
      responsibleName: target.responsibleName,
      mondayBoardId: target.mondayBoardId,
    }, { status: 201 })
  } catch (error) {
    const integrationError = error instanceof IntegrationError
      ? error
      : new IntegrationError(
          'internal_error',
          error instanceof Error ? error.message : 'Erro interno na integracao Elevater.',
          500
        )

    console.error('[elevater] account analysis alert failed', {
      eventId: payload.eventId,
      clientId: payload.clientId,
      code: integrationError.code,
      details: integrationError.details,
    })

    await updateAlert(admin, alert.id, {
      send_status: 'failed',
      error: integrationError.message,
    })
    await writeIntegrationAudit(admin, request, {
      alertId: alert.id,
      payload,
      status: 'failure',
      reason: integrationError.code,
    })

    return NextResponse.json({
      ok: false,
      sent: false,
      duplicate,
      alertId: alert.id,
      error: integrationError.message,
      code: integrationError.code,
      details: integrationError.details,
    }, { status: integrationError.status })
  }
}
