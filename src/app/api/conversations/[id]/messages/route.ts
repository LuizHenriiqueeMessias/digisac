import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextRequest, NextResponse } from 'next/server'
import { resolveSlaAlertAction } from '@/actions/sla'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { isGroupPhone, toZapiPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import { getHeadTransferTargetsForEmail, normalizeHeadTransferSquadName } from '@/lib/inbox/head-transfer'
import { formatForwardedMessageBody, stripForwardedMessageSentinel } from '@/lib/inbox/message-format'
import { normalizeMentionAllTransportText } from '@/lib/inbox/mention-compose'
import { sendRealtimeBroadcast } from '@/lib/supabase/realtime-broadcast'
import {
  fetchZapiWithClientTokenFallback,
  getSupportAccountSlugFromRelation,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type SupportAccountRelation,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'
import type { InboxBroadcastPayload } from '@/types/inbox'

type ContactRelation = { name?: string | null; phone: string } | { name?: string | null; phone: string }[] | null
type SquadRelation = { name: string | null } | { name: string | null }[] | null
type UserSquadMembershipRelation = {
  squad?: SquadRelation
  squads?: SquadRelation
}

type ParsedPayload = {
  text: string
  displayText: string
  replyMessageId: string | null
  mentionsAll: boolean
  mediaUrl: string | null
  mediaType: 'image' | 'audio' | 'video' | 'document' | null
  fileName: string | null
  mimeType: string | null
  uploadedFile: File | null
  mentioned: string[]
  forwarded: boolean
}

type PersistedMessage = {
  id: string
  conversation_id: string
  external_id: string | null
  direction: string
  body: string
  sender_name: string | null
  status: string
  created_at: string
  media_type: string | null
  media_url: string | null
}

type OutboundMessageJob = {
  id: string
  attempts: number
  max_attempts: number
}

type RecentOutboundJobCandidate = {
  id: string
  message_id: string | null
  actor_user_id: string | null
  status: string
  created_at: string
  message_payload:
    | {
        body?: string | null
        media_type?: string | null
        media_url?: string | null
      }
    | null
}

type OutboundMessagePayload = {
  conversation_id: string
  external_id: string | null
  direction: 'outbound'
  body: string
  sender_name: string
  support_account_id: string
  media_type?: 'image' | 'audio' | 'video' | 'document'
  media_url?: string | null
}

type ZApiGroupParticipant = {
  phone?: string | null
  lid?: string | null
}

const DOCUMENT_EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/json': 'json',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
}

const MIME_TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  xml: 'application/xml',
  zip: 'application/zip',
  json: 'application/json',
  html: 'text/html',
}

const MAX_OUTBOUND_ATTACHMENT_SIZE_MB = 100
const MAX_OUTBOUND_ATTACHMENT_SIZE = MAX_OUTBOUND_ATTACHMENT_SIZE_MB * 1024 * 1024

const OUTBOUND_MEDIA_UPLOAD_RETRY_DELAYS_MS =
  process.env.NODE_ENV === 'test' ? [0, 1, 1] : [0, 350, 1200]

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

function normalizeComparableOutboundBody(value: string | null | undefined): string {
  return normalizeMentionAllTransportText(stripForwardedMessageSentinel(value ?? '').body).replace(/\s+/g, ' ').trim()
}

function stripOutboundAgentPrefix(
  body: string | null | undefined,
  senderName: string | null | undefined
): string {
  const trimmedBody = body?.trim() ?? ''
  const trimmedSenderName = senderName?.trim() ?? ''

  if (!trimmedBody || !trimmedSenderName) {
    return trimmedBody
  }

  const prefix = `*${trimmedSenderName}:*`

  if (!trimmedBody.startsWith(prefix)) {
    return trimmedBody
  }

  return trimmedBody
    .slice(prefix.length)
    .replace(/^\s+/, '')
}

function areEquivalentOutboundBodies(
  existing: Pick<PersistedMessage, 'body' | 'sender_name'>,
  payload: Pick<PersistedMessage, 'body' | 'sender_name'>
): boolean {
  const normalizedExistingBody = normalizeComparableOutboundBody(existing.body)
  const normalizedPayloadBody = normalizeComparableOutboundBody(payload.body)
  const strippedExistingBody = normalizeComparableOutboundBody(
    stripOutboundAgentPrefix(existing.body, existing.sender_name)
  )
  const strippedPayloadBody = normalizeComparableOutboundBody(
    stripOutboundAgentPrefix(payload.body, payload.sender_name)
  )

  return (
    normalizedExistingBody === normalizedPayloadBody ||
    strippedExistingBody === normalizedPayloadBody ||
    normalizedExistingBody === strippedPayloadBody ||
    strippedExistingBody === strippedPayloadBody
  )
}

function looksLikeWeakWebhookEcho(message: PersistedMessage): boolean {
  return !message.external_id && !message.sender_name?.trim()
}

async function findRecentWeakOutboundEcho(
  admin: ReturnType<typeof createAdminClient>,
  payload: {
    conversation_id: string
    body: string
    sender_name: string
    media_type?: 'image' | 'audio' | 'video' | 'document'
    media_url?: string | null
  }
): Promise<PersistedMessage | null> {
  const table = admin.from('messages') as {
    select?: () => unknown
  }
  const selectQuery = table?.select?.()

  if (
    !selectQuery ||
    typeof selectQuery !== 'object' ||
    !('eq' in selectQuery) ||
    typeof selectQuery.eq !== 'function'
  ) {
    return null
  }

  const baseQuery = (selectQuery as {
    eq: (column: string, value: unknown) => unknown
  }).eq('conversation_id', payload.conversation_id) as {
    eq?: (column: string, value: unknown) => unknown
  }

  if (!baseQuery?.eq) {
    return null
  }

  const directionQuery = baseQuery.eq('direction', 'outbound') as {
    order?: (column: string, options?: unknown) => unknown
  }

  if (!directionQuery?.order) {
    return null
  }

  const orderedQuery = directionQuery.order('created_at', { ascending: false }) as {
    limit?: (value: number) => Promise<{ data?: PersistedMessage[] | null; error?: unknown }>
  }

  if (!orderedQuery?.limit) {
    return null
  }

  const { data, error } = await orderedQuery.limit(20)

  if (error || !data) {
    return null
  }

  const now = Date.now()

  return (
    (data as PersistedMessage[]).find((message) => {
      if (!looksLikeWeakWebhookEcho(message)) {
        return false
      }

      if ((message.media_type ?? null) !== (payload.media_type ?? null)) {
        return false
      }

      if (message.media_type && message.media_url && payload.media_url && message.media_url !== payload.media_url) {
        return false
      }

      const createdAt = Date.parse(message.created_at)
      if (!Number.isFinite(createdAt) || Math.abs(now - createdAt) > 15_000) {
        return false
      }

      return areEquivalentOutboundBodies(message, payload)
    }) ?? null
  )
}

function extractContactPhone(contact: ContactRelation): string | null {
  if (!contact) return null
  if (Array.isArray(contact)) return contact[0]?.phone ?? null
  return contact.phone ?? null
}

function extractContactName(contact: ContactRelation): string | null {
  if (!contact) return null
  const name = Array.isArray(contact) ? contact[0]?.name : contact.name
  return name?.trim() || null
}

function extractSquadName(squad: SquadRelation): string | null {
  if (!squad) return null
  const squadName = Array.isArray(squad) ? squad[0]?.name : squad.name
  return squadName?.trim() || null
}

function normalizeAgentDisplayName(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function normalizeAgentDisplayComparison(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*-\s*/g, ' / ')
    .replace(/[^\p{L}\p{N}/]+/gu, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .trim()
    .replace(/\s+/g, ' ')
}

function getAuthMetadataAgentName(user: { email?: string | null; user_metadata?: Record<string, unknown> | null }): string | null {
  const metadataName =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : typeof user.user_metadata?.name === 'string'
        ? user.user_metadata.name
        : null
  const normalizedMetadataName = normalizeAgentDisplayName(metadataName)
  if (normalizedMetadataName) {
    return normalizedMetadataName
  }

  const emailName = user.email?.split('@')[0]?.replace(/[._-]+/g, ' ')
  return normalizeAgentDisplayName(emailName) || null
}

function resolveAgentName(
  profileName: string | null | undefined,
  user: { email?: string | null; user_metadata?: Record<string, unknown> | null }
): string {
  const normalizedProfileName = normalizeAgentDisplayName(profileName)
  const lowerProfileName = normalizedProfileName.toLowerCase()
  const isGenericTeamName =
    lowerProfileName === 'time operacional' ||
    lowerProfileName === 'operacional' ||
    lowerProfileName === 'time de atendimento' ||
    lowerProfileName === 'atendimento'

  if (normalizedProfileName && !isGenericTeamName) {
    return normalizedProfileName
  }

  return getAuthMetadataAgentName(user) || normalizedProfileName || 'Agente'
}

function buildAgentDisplayName(agentName: string, squadName: string | null): string {
  if (!squadName) {
    return agentName
  }

  const normalizedAgentName = normalizeAgentDisplayComparison(agentName)
  const normalizedSquadName = normalizeAgentDisplayComparison(squadName)
  if (
    normalizedAgentName === normalizedSquadName ||
    normalizedAgentName.endsWith(` / ${normalizedSquadName}`)
  ) {
    return agentName
  }

  return `${agentName} / ${squadName}`
}

function extractMembershipSquadName(membership: UserSquadMembershipRelation): string | null {
  return extractSquadName((membership.squad ?? membership.squads ?? null) as SquadRelation)
}

async function resolveAgentOwnSquadName(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  userEmail: string | null | undefined
): Promise<string | null> {
  const headTransferSquadNames = getHeadTransferTargetsForEmail(userEmail)
    .map((target) => target.squadName.trim())
    .filter(Boolean)

  if (headTransferSquadNames.length === 1) {
    return headTransferSquadNames[0]
  }

  const membershipQuery = admin
    .from('squad_members')
    .select('squad:squads(name)')
    .eq('user_id', userId) as unknown as Promise<{ data?: UserSquadMembershipRelation[] | null; error?: unknown }>

  const membershipResponse = await membershipQuery
  const membershipSquadNames = Array.from(
    new Map(
      (membershipResponse.data ?? [])
        .map(extractMembershipSquadName)
        .filter((name): name is string => Boolean(name))
        .map((name) => [normalizeHeadTransferSquadName(name), name])
    ).values()
  )

  if (membershipSquadNames.length === 1) {
    return membershipSquadNames[0]
  }

  if (headTransferSquadNames.length > 0) {
    return headTransferSquadNames[0]
  }

  return null
}

function normalizeMentionedPhone(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed || /@lid$/i.test(trimmed)) {
    return null
  }

  const digits = trimmed
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/\D/g, '')

  return digits.length >= 10 ? digits : null
}

function sanitizeMentionedPhones(values: unknown[]): string[] {
  const mentionedPhones = new Set<string>()

  for (const value of values) {
    if (typeof value !== 'string') continue

    const normalized = normalizeMentionedPhone(value)
    if (normalized) {
      mentionedPhones.add(normalized)
    }
  }

  return Array.from(mentionedPhones)
}

async function readZapiResponseBody(
  response: Response | { text?: () => Promise<string>; json?: () => Promise<unknown> }
): Promise<unknown> {
  if (typeof response.text === 'function') {
    const rawBody = await response.text()
    try {
      return rawBody ? JSON.parse(rawBody) : null
    } catch {
      return rawBody
    }
  }

  if (typeof response.json === 'function') {
    return response.json()
  }

  return null
}

function removeClientTokenHeader(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== 'client-token')
  )
}

function hasClientTokenHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === 'client-token')
}

function looksLikeClientTokenForbidden(status: number, body: unknown): boolean {
  if (status !== 401 && status !== 403) {
    return false
  }

  const searchableBody =
    typeof body === 'string'
      ? body
      : body && typeof body === 'object'
        ? JSON.stringify(body)
        : ''

  return /client-token/i.test(searchableBody) && /not allowed/i.test(searchableBody)
}

async function sendZapiRequestWithClientTokenFallback(options: {
  endpoint: string
  headers: Record<string, string>
  payload: Record<string, unknown>
}): Promise<{ response: Response; body: unknown }> {
  const encodedPayload = JSON.stringify(options.payload)
  let response = await fetch(options.endpoint, {
    method: 'POST',
    headers: options.headers,
    body: encodedPayload,
  })
  let body = await readZapiResponseBody(response)

  if (hasClientTokenHeader(options.headers) && looksLikeClientTokenForbidden(response.status, body)) {
    response = await fetch(options.endpoint, {
      method: 'POST',
      headers: removeClientTokenHeader(options.headers),
      body: encodedPayload,
    })
    body = await readZapiResponseBody(response)
  }

  return { response, body }
}

async function findRecentRetryableDuplicateMessage(
  admin: ReturnType<typeof createAdminClient>,
  params: {
    conversationId: string
    actorUserId: string
    body: string
    mediaType: string | null
    mediaUrl: string | null
    supportAccountId: string
  }
): Promise<PersistedMessage | null> {
  const { data, error } = await admin
    .from('outbound_message_jobs')
    .select('id, message_id, actor_user_id, status, created_at, message_payload')
    .eq('conversation_id', params.conversationId)
    .eq('actor_user_id', params.actorUserId)
    .eq('support_account_id', params.supportAccountId)
    .eq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    throw error
  }

  const normalizedTargetBody = normalizeComparableOutboundBody(params.body)
  const now = Date.now()

  for (const candidate of (data ?? []) as RecentOutboundJobCandidate[]) {
    if (!candidate.message_id) {
      continue
    }

    const createdAt = Date.parse(candidate.created_at)
    if (!Number.isFinite(createdAt) || now - createdAt > 2 * 60 * 1000) {
      continue
    }

    const candidatePayload = candidate.message_payload ?? null
    const candidateBody = normalizeComparableOutboundBody(candidatePayload?.body)
    const candidateMediaType = candidatePayload?.media_type ?? null
    const candidateMediaUrl = candidatePayload?.media_url ?? null

    if (
      candidateBody !== normalizedTargetBody ||
      candidateMediaType !== params.mediaType ||
      candidateMediaUrl !== params.mediaUrl
    ) {
      continue
    }

    const { data: linkedMessage, error: linkedMessageError } = await admin
      .from('messages')
      .select('id, conversation_id, external_id, direction, body, sender_name, status, created_at, media_type, media_url')
      .eq('id', candidate.message_id)
      .eq('support_account_id', params.supportAccountId)
      .maybeSingle()

    if (linkedMessageError) {
      throw linkedMessageError
    }

    if ((linkedMessage as PersistedMessage | null)?.status === 'failed') {
      return linkedMessage as PersistedMessage
    }
  }

  return null
}

async function markSupersededFailedDuplicateJobs(
  admin: ReturnType<typeof createAdminClient>,
  params: {
    conversationId: string
    actorUserId: string
    body: string
    mediaType: string | null
    mediaUrl: string | null
    supportAccountId: string
    supersedingJobId: string
  }
): Promise<void> {
  const { data, error } = await admin
    .from('outbound_message_jobs')
    .select('id, message_id, actor_user_id, status, created_at, message_payload')
    .eq('conversation_id', params.conversationId)
    .eq('actor_user_id', params.actorUserId)
    .eq('support_account_id', params.supportAccountId)
    .eq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    throw error
  }

  const normalizedTargetBody = normalizeComparableOutboundBody(params.body)
  const now = Date.now()
  const duplicateJobIds = ((data ?? []) as RecentOutboundJobCandidate[])
    .filter((candidate) => {
      const createdAt = Date.parse(candidate.created_at)
      if (!Number.isFinite(createdAt) || now - createdAt > 10 * 60 * 1000) {
        return false
      }

      const candidatePayload = candidate.message_payload ?? null
      return (
        normalizeComparableOutboundBody(candidatePayload?.body) === normalizedTargetBody &&
        (candidatePayload?.media_type ?? null) === params.mediaType &&
        (candidatePayload?.media_url ?? null) === params.mediaUrl
      )
    })
    .map((candidate) => candidate.id)

  if (duplicateJobIds.length === 0) {
    return
  }

  const supersededAt = new Date().toISOString()
  const { error: updateError } = await admin
    .from('outbound_message_jobs')
    .update({
      status: 'dead',
      processed_at: supersededAt,
      next_attempt_at: supersededAt,
      last_error: `superseded_by_successful_send:${params.supersedingJobId}`,
    })
    .in('id', duplicateJobIds)

  if (updateError) {
    throw updateError
  }
}

function getOutboundRetryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(6, Math.trunc(attempt || 1)))
  return Math.min(60 * 60 * 1000, 2 ** (safeAttempt - 1) * 60 * 1000)
}

function getZapiEndpointPath(zapiEndpoint: string, zapiBase: string): string {
  return zapiEndpoint.startsWith(zapiBase)
    ? zapiEndpoint.slice(zapiBase.length)
    : new URL(zapiEndpoint).pathname.replace(/^\/instances\/[^/]+\/token\/[^/]+/, '')
}

function buildRetryableZapiPayload(params: {
  mediaType: ParsedPayload['mediaType']
  mediaUrl: string | null
  zapiPayload: Record<string, unknown>
}): Record<string, unknown> {
  const payload = { ...params.zapiPayload }
  const mediaUrl = params.mediaUrl?.trim()

  if (!mediaUrl) {
    return payload
  }

  if (params.mediaType === 'image') {
    payload.image = mediaUrl
    payload.imageUrl = mediaUrl
  } else if (params.mediaType === 'audio') {
    payload.audio = mediaUrl
    payload.audioUrl = mediaUrl
  } else if (params.mediaType === 'video') {
    payload.video = mediaUrl
    payload.async = true
  } else if (params.mediaType === 'document') {
    payload.document = mediaUrl
  }

  return payload
}

async function recordOutboundMessageJob(
  admin: ReturnType<typeof createAdminClient>,
  payload: {
    conversation_id: string
    support_account_id: string
    support_account_slug: string
    squad_id: string
    contact_phone: string
    zapi_endpoint_path: string
    zapi_payload: Record<string, unknown>
    message_payload: OutboundMessagePayload
    broadcast_payload: Record<string, unknown>
    actor_user_id: string
    actor_email: string | null | undefined
    actor_name: string
    actor_role: string
  }
): Promise<OutboundMessageJob> {
  const { data, error } = await admin
    .from('outbound_message_jobs')
    .insert({
      ...payload,
      status: 'processing',
      attempts: 1,
      last_attempt_at: new Date().toISOString(),
      next_attempt_at: new Date().toISOString(),
    })
    .select('id, attempts, max_attempts')
    .single()

  if (error || !data) {
    throw error ?? new Error('Failed to record outbound message job')
  }

  return data as OutboundMessageJob
}

async function markOutboundMessageJobSent(
  admin: ReturnType<typeof createAdminClient>,
  jobId: string,
  params: {
    messageId: string | null
    externalId: string | null
    responseBody: unknown
  }
): Promise<void> {
  const { error } = await admin
    .from('outbound_message_jobs')
    .update({
      status: 'sent',
      message_id: params.messageId,
      external_id: params.externalId,
      response_body: params.responseBody ?? null,
      last_error: null,
      processed_at: new Date().toISOString(),
    })
    .eq('id', jobId)

  if (error) {
    console.error('[messages] failed to mark outbound job as sent', { jobId, error })
  }
}

async function markOutboundMessageJobFailed(
  admin: ReturnType<typeof createAdminClient>,
  job: OutboundMessageJob,
  params: {
    messageId: string | null
    zapiStatus: number
    responseBody: unknown
  }
): Promise<void> {
  const nextAttemptAt = new Date(Date.now() + getOutboundRetryDelayMs(job.attempts)).toISOString()
  const isDead = job.attempts >= job.max_attempts
  const { error } = await admin
    .from('outbound_message_jobs')
    .update({
      status: isDead ? 'dead' : 'failed',
      message_id: params.messageId,
      last_http_status: params.zapiStatus,
      response_body: params.responseBody ?? null,
      last_error: `zapi_http_${params.zapiStatus}`,
      next_attempt_at: nextAttemptAt,
      processed_at: null,
    })
    .eq('id', job.id)

  if (error) {
    console.error('[messages] failed to mark outbound job as failed', { jobId: job.id, error })
  }
}

async function fetchGroupMentionedPhones(
  zapiBase: string,
  groupPhone: string,
  zapiAccount: ZapiAccountConfig
): Promise<string[]> {
  try {
    const response = await fetchZapiWithClientTokenFallback(`${zapiBase}/group-metadata/${encodeURIComponent(groupPhone)}`, {
      headers: getZapiHeaders(zapiAccount),
      cache: 'no-store',
    })

    if (!response.ok) {
      return []
    }

    const data = await response.json() as { participants?: ZApiGroupParticipant[] }
    const participants = Array.isArray(data.participants) ? data.participants : []
    return sanitizeMentionedPhones(participants.map((participant) => participant.phone ?? participant.lid ?? ''))
  } catch {
    return []
  }
}

async function parsePayload(request: NextRequest): Promise<ParsedPayload> {
  const contentType = request.headers?.get?.('content-type') ?? ''

  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData()
    const uploadedFile = formData.get('file')
    const rawText = typeof formData.get('text') === 'string'
      ? String(formData.get('text'))
      : ''
    const rawDisplayText = typeof formData.get('displayText') === 'string'
      ? String(formData.get('displayText'))
      : ''
    const replyMessageId =
      typeof formData.get('replyMessageId') === 'string'
        ? String(formData.get('replyMessageId')).trim() || null
        : null
    const text = rawText
      ? normalizeMentionAllTransportText(rawText)
      : ''
    const displayText = rawDisplayText
      ? rawDisplayText.trim()
      : text
    const mentionsAll = /@todos\b/i.test(rawText) || /@todos\b/i.test(rawDisplayText)

    if (!(uploadedFile instanceof File)) {
      return {
        text,
        displayText,
        replyMessageId,
        mentionsAll,
        mediaUrl: null,
        mediaType: null,
        fileName: null,
        mimeType: null,
        uploadedFile: null,
        mentioned: [],
        forwarded: false,
      }
    }

    if (uploadedFile.size > MAX_OUTBOUND_ATTACHMENT_SIZE) {
      throw new Error('FILE_TOO_LARGE')
    }

    const rawMentioned = formData.get('mentioned')
    const mentioned = rawMentioned && typeof rawMentioned === 'string'
      ? (() => {
          try {
            return sanitizeMentionedPhones(JSON.parse(rawMentioned) as unknown[])
          } catch {
            return []
          }
        })()
      : []

    const mediaType = uploadedFile.type.startsWith('image/')
      ? 'image'
      : uploadedFile.type.startsWith('audio/')
        ? 'audio'
        : uploadedFile.type.startsWith('video/')
          ? 'video'
          : 'document'

    return {
      text,
      displayText,
      replyMessageId,
      mentionsAll,
      mediaUrl: null,
      mediaType,
      fileName: uploadedFile.name.trim() || null,
      mimeType: uploadedFile.type || null,
      uploadedFile,
      mentioned,
      forwarded: false,
    }
  }

  const body = await request.json() as {
    text?: unknown
    displayText?: unknown
    mediaUrl?: unknown
    mediaType?: unknown
    fileName?: unknown
    mimeType?: unknown
    caption?: unknown
    replyMessageId?: unknown
    mentioned?: unknown
    forwarded?: unknown
  }

  const rawText = typeof body.text === 'string' ? body.text : ''
  const rawDisplayText = typeof body.displayText === 'string' ? body.displayText : ''
  const replyMessageId = typeof body.replyMessageId === 'string'
    ? body.replyMessageId.trim() || null
    : null
  let text = rawText ? normalizeMentionAllTransportText(rawText) : ''
  let displayText = rawDisplayText ? rawDisplayText.trim() : text
  let mentionsAll = /@todos\b/i.test(rawText) || /@todos\b/i.test(rawDisplayText)
  const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl : null
  const mediaType =
    body.mediaType === 'image' ||
    body.mediaType === 'audio' ||
    body.mediaType === 'video' ||
    body.mediaType === 'document'
      ? body.mediaType
      : null
  const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : null
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : null
  const mentioned = Array.isArray(body.mentioned)
    ? sanitizeMentionedPhones(body.mentioned as unknown[])
    : []
  const forwarded = body.forwarded === true

  if (mediaUrl && typeof body.caption === 'string') {
    text = body.caption.trim()
    displayText = text
    mentionsAll = /@todos\b/i.test(body.caption)
  }

  return {
    text,
    displayText,
    replyMessageId,
    mentionsAll,
    mediaUrl,
    mediaType,
    fileName,
    mimeType,
    uploadedFile: null,
    mentioned,
    forwarded,
  }
}

function prefixAgentBody(agentName: string, body: string): string {
  const trimmedBody = body.trim()
  if (!trimmedBody) {
    return ''
  }

  const separator = trimmedBody.includes('\n') || trimmedBody.startsWith('>') ? '\n' : ' '
  return `*${agentName}:*${separator}${trimmedBody}`
}

function getFileNameExtension(fileName: string | null | undefined): string | null {
  const trimmed = fileName?.trim() ?? ''
  if (!trimmed.includes('.')) {
    return null
  }

  const extension = trimmed.split('.').pop()?.trim().toLowerCase() ?? ''
  return extension || null
}

function getUrlExtension(mediaUrl: string | null | undefined): string | null {
  const trimmed = mediaUrl?.trim() ?? ''
  if (!trimmed) {
    return null
  }

  try {
    const pathname = new URL(trimmed).pathname
    const extension = pathname.split('.').pop()?.trim().toLowerCase() ?? ''
    return extension || null
  } catch {
    const extension = trimmed.split('.').pop()?.trim().toLowerCase() ?? ''
    return extension || null
  }
}

function getDocumentExtension(params: {
  fileName: string | null
  mimeType: string | null
  mediaUrl: string | null
}): string {
  return (
    getFileNameExtension(params.fileName) ??
    (params.mimeType ? DOCUMENT_EXTENSION_BY_MIME_TYPE[params.mimeType.toLowerCase()] : null) ??
    getUrlExtension(params.mediaUrl) ??
    'bin'
  )
}

function getDocumentTransportFileName(fileName: string | null | undefined, extension: string): string {
  const trimmed = fileName?.trim() ?? ''

  if (!trimmed) {
    return 'arquivo'
  }

  const normalizedExtension = extension.trim().toLowerCase()
  if (!normalizedExtension) {
    return trimmed
  }

  const suffix = `.${normalizedExtension}`
  if (trimmed.toLowerCase().endsWith(suffix)) {
    const baseName = trimmed.slice(0, -suffix.length).trim()
    return baseName || trimmed
  }

  return trimmed
}

function getFileMimeType(file: File, fallback = 'application/octet-stream'): string {
  const explicitType = file.type.trim()
  if (explicitType) {
    return explicitType
  }

  const inferredType = MIME_TYPE_BY_EXTENSION[getFileNameExtension(file.name) ?? '']
  return inferredType ?? fallback
}

function isAlreadyExistsStorageError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message?.toLowerCase().includes('already exists'))
}

async function uploadOutboundMedia(conversationId: string, file: File): Promise<string | null> {
  const ext = getFileNameExtension(file.name) ?? file.type.split('/')[1]?.split(';')[0] ?? 'bin'
  const storagePath = `outbound/${conversationId}/${crypto.randomUUID()}.${ext}`
  const adminClient = createAdminClient()
  const arrayBuffer = await file.arrayBuffer()
  let lastError: unknown = null

  for (const [index, delayMs] of OUTBOUND_MEDIA_UPLOAD_RETRY_DELAYS_MS.entries()) {
    if (delayMs > 0) {
      await wait(delayMs)
    }

    try {
      const { error: uploadError } = await adminClient.storage
        .from('media')
        .upload(storagePath, arrayBuffer, { contentType: getFileMimeType(file), upsert: false })

      if (!uploadError || isAlreadyExistsStorageError(uploadError)) {
        const { data } = adminClient.storage.from('media').getPublicUrl(storagePath)
        return data.publicUrl
      }

      lastError = uploadError
    } catch (error) {
      lastError = error
    }

    const isLastAttempt = index === OUTBOUND_MEDIA_UPLOAD_RETRY_DELAYS_MS.length - 1
    if (!isLastAttempt) {
      console.warn('[messages] outbound media upload failed; retrying', {
        storagePath,
        attempt: index + 1,
        error: lastError,
      })
    }
  }

  console.error('[messages] outbound media upload failed after retries; sending media via Z-API payload only', {
    storagePath,
    error: lastError,
  })
  return null
}

async function broadcastConversationMessage(
  admin: ReturnType<typeof createAdminClient>,
  squadIds: string[],
  payload: InboxBroadcastPayload
) {
  const uniqueSquadIds = Array.from(new Set(squadIds))

  await Promise.all(
    uniqueSquadIds.map(async (squadId) => {
      const channel = admin.channel(`squad:${squadId}`)
      await sendRealtimeBroadcast(channel, 'new_message', payload).catch(() => {
        // Non-critical: the message is already stored and will still arrive via DB sync/fetch.
      })
      await admin.removeChannel(channel)
    })
  )
}

async function fetchGroupBroadcastSquadIds(
  admin: ReturnType<typeof createAdminClient>,
  current: {
    contact_id: string | null
    squad_id: string
    support_account_id: string
  },
  contactPhone: string
): Promise<string[]> {
  const squadIds = new Set([current.squad_id])

  if (!isGroupPhone(contactPhone) || !current.contact_id) {
    return Array.from(squadIds)
  }

  const phoneVariants = getGroupPhoneVariants(contactPhone)
  if (phoneVariants.length === 0) {
    return Array.from(squadIds)
  }

  const relatedContactsQuery = admin
    .from('contacts')
    .select('id')
    .in('phone', phoneVariants)

  const scopedRelatedContactsQuery =
    relatedContactsQuery &&
    typeof relatedContactsQuery === 'object' &&
    'eq' in relatedContactsQuery &&
    typeof relatedContactsQuery.eq === 'function'
      ? relatedContactsQuery.eq('support_account_id', current.support_account_id)
      : relatedContactsQuery

  const { data: relatedContacts, error: relatedContactsError } = await scopedRelatedContactsQuery

  if (relatedContactsError) {
    throw relatedContactsError
  }

  const relatedContactIds = Array.from(
    new Set([
      current.contact_id,
      ...((relatedContacts ?? [])
        .map((contact) => contact.id)
        .filter((contactId): contactId is string => Boolean(contactId))),
    ])
  )

  if (relatedContactIds.length === 0) {
    return Array.from(squadIds)
  }

  const relatedQuery = admin
    .from('conversations')
    .select('squad_id')
    .in('contact_id', relatedContactIds)

  const accountFilteredQuery =
    relatedQuery && typeof relatedQuery === 'object' && 'eq' in relatedQuery && typeof relatedQuery.eq === 'function'
      ? relatedQuery.eq('support_account_id', current.support_account_id)
      : relatedQuery

  const statusFilteredQuery =
    accountFilteredQuery &&
    typeof accountFilteredQuery === 'object' &&
    'eq' in accountFilteredQuery &&
    typeof accountFilteredQuery.eq === 'function'
      ? accountFilteredQuery.eq('status', 'open')
      : accountFilteredQuery

  const limitedQuery =
    statusFilteredQuery &&
    typeof statusFilteredQuery === 'object' &&
    'limit' in statusFilteredQuery &&
    typeof statusFilteredQuery.limit === 'function'
      ? statusFilteredQuery.limit(200)
      : statusFilteredQuery

  const { data: relatedConversations, error: relatedConversationsError } = await limitedQuery

  if (relatedConversationsError) {
    throw relatedConversationsError
  }

  for (const relatedConversation of relatedConversations ?? []) {
    if (relatedConversation.squad_id) {
      squadIds.add(relatedConversation.squad_id)
    }
  }

  return Array.from(squadIds)
}

async function persistOutboundMessage(
  admin: ReturnType<typeof createAdminClient>,
  payload: {
    conversation_id: string
    external_id: string | null
    direction: 'outbound'
    body: string
    sender_name: string
    status: 'sent' | 'failed'
    support_account_id: string
    media_type?: 'image' | 'audio' | 'video' | 'document'
    media_url?: string | null
  }
): Promise<{ message: PersistedMessage | null; error: unknown }> {
  const weakWebhookEcho = await findRecentWeakOutboundEcho(admin, payload)

  if (weakWebhookEcho) {
    const updateResult = await admin
      .from('messages')
      .update({
        body: payload.body,
        sender_name: payload.sender_name,
        status: payload.status,
        external_id: payload.external_id ?? weakWebhookEcho.external_id,
        media_type: payload.media_type ?? weakWebhookEcho.media_type,
        media_url: payload.media_url ?? weakWebhookEcho.media_url,
      })
      .eq('id', weakWebhookEcho.id)
      .select()
      .single()

    if (!updateResult.error && updateResult.data) {
      return {
        message: updateResult.data as PersistedMessage,
        error: null,
      }
    }
  }

  const insertResult = await admin
    .from('messages')
    .insert(payload)
    .select()
    .single()

  if (!insertResult.error || !payload.external_id) {
    return {
      message: insertResult.data as PersistedMessage | null,
      error: insertResult.error,
    }
  }

  const existingResult = await admin
    .from('messages')
    .select()
    .eq('external_id', payload.external_id)
    .eq('support_account_id', payload.support_account_id)
    .maybeSingle()

  const retryWithoutExternalId = await admin
    .from('messages')
    .insert({
      ...payload,
      external_id: null,
    })
    .select()
    .single()

  if (!retryWithoutExternalId.error) {
    console.warn('[messages] external_id conflict; persisted outbound message without external_id', {
      conversationId: payload.conversation_id,
      externalId: payload.external_id,
      conflictingMessageId: existingResult.data?.id ?? null,
      conflictingConversationId: existingResult.data?.conversation_id ?? null,
      conflictingDirection: existingResult.data?.direction ?? null,
    })

    return {
      message: retryWithoutExternalId.data as PersistedMessage | null,
      error: null,
    }
  }

  return {
    message: null,
    error: retryWithoutExternalId.error ?? insertResult.error,
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: conversationId } = await params

  let parsedPayload: ParsedPayload
  try {
    parsedPayload = await parsePayload(request)
  } catch (error) {
    if (error instanceof Error && error.message === 'FILE_TOO_LARGE') {
      return NextResponse.json({ error: 'Arquivo muito grande. Tamanho maximo: 100MB' }, { status: 400 })
    }
    if (error instanceof Error && error.message === 'INVALID_FILE_TYPE') {
      return NextResponse.json({ error: 'Tipo de arquivo nao suportado.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Mensagem invalida' }, { status: 400 })
  }

  const {
    text,
    displayText,
    replyMessageId,
    mentionsAll,
    mediaType,
    fileName,
    mimeType,
    uploadedFile,
    mentioned,
    forwarded,
  } = parsedPayload
  let { mediaUrl } = parsedPayload

  if (!text && !mediaUrl && !uploadedFile) {
    return NextResponse.json({ error: 'Mensagem vazia' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()

  const { data: conversation, error: convError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, support_account_id, support_account:support_accounts(slug, name), contact:contacts(name, phone), squad:squads(name)')
    .eq('id', conversationId)
    .single()

  if (convError || !conversation) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: agentProfile } = await admin
    .from('profiles')
    .select('full_name, role')
    .eq('user_id', user.id)
    .single()

  const userRole = resolveAppRole(agentProfile?.role, user.email)
  const hasAccess = await userHasConversationAccess(admin, user.id, userRole, conversation)
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const squadName = extractSquadName(conversation.squad as SquadRelation)
  const agentName = resolveAgentName(agentProfile?.full_name, user)
  const agentOwnSquadName = await resolveAgentOwnSquadName(admin, user.id, user.email)
  const agentDisplayName = buildAgentDisplayName(agentName, agentOwnSquadName ?? squadName)
  const rawTransportBody = text.trim()
  const rawDisplayBody = displayText.trim()
  const displayBodyToPersist = forwarded
    ? formatForwardedMessageBody(rawDisplayBody)
    : rawDisplayBody
  const prefixedTransportBody = prefixAgentBody(agentName, rawTransportBody)
  const prefixedDisplayBody = prefixAgentBody(agentDisplayName, displayBodyToPersist)

  const contactPhone = extractContactPhone(conversation.contact as ContactRelation)
  if (!contactPhone) {
    return NextResponse.json({ error: 'Contact phone not found' }, { status: 500 })
  }
  const contactName = extractContactName(conversation.contact as ContactRelation) ?? contactPhone

  const supportAccountSlug = getSupportAccountSlugFromRelation(
    conversation.support_account as SupportAccountRelation
  )
  const zapiAccount = getZapiAccountConfig(supportAccountSlug)

  if (!zapiAccount) {
    return NextResponse.json(
      { error: `Conta de mensagens ${supportAccountSlug} nao configurada.` },
      { status: 500 }
    )
  }

  const zapiBase = getZapiBaseUrl(zapiAccount)
  const zapiPhone = toZapiPhone(contactPhone)
  const zapiMentioned =
    mentionsAll && mentioned.length === 0 && isGroupPhone(contactPhone)
      ? await fetchGroupMentionedPhones(zapiBase, zapiPhone, zapiAccount)
      : mentioned

  let uploadedMediaBuffer: Buffer | null = null
  if (uploadedFile) {
    uploadedMediaBuffer = Buffer.from(await uploadedFile.arrayBuffer())
    mediaUrl = await uploadOutboundMedia(conversationId, uploadedFile)
  }

  let zapiEndpoint: string
  let zapiPayload: Record<string, unknown>

  if (mediaType === 'image') {
    zapiEndpoint = `${zapiBase}/send-image`
    let imageValue = mediaUrl!

    if (uploadedMediaBuffer) {
      imageValue = `data:${uploadedFile?.type ?? 'image/jpeg'};base64,${uploadedMediaBuffer.toString('base64')}`
    } else if (mediaUrl) {
      try {
        const imageResponse = await fetch(mediaUrl)
        if (imageResponse.ok) {
          const buffer = await imageResponse.arrayBuffer()
          imageValue = `data:image/jpeg;base64,${Buffer.from(buffer).toString('base64')}`
        }
      } catch {
        // Keep the public URL if the re-download fails.
      }
    }

    zapiPayload = {
      phone: zapiPhone,
      image: imageValue,
      ...(mediaUrl && { imageUrl: mediaUrl }),
      ...(prefixedTransportBody && { caption: prefixedTransportBody }),
      ...(replyMessageId && { messageId: replyMessageId }),
      ...(zapiMentioned.length > 0 && { mentioned: zapiMentioned }),
    }
  } else if (mediaType === 'audio') {
    zapiEndpoint = `${zapiBase}/send-audio`
    const audioMimeType =
      uploadedFile
        ? getFileMimeType(uploadedFile, mimeType ?? 'audio/ogg')
        : mimeType || 'audio/ogg'
    const audioValue = uploadedMediaBuffer
      ? `data:${audioMimeType};base64,${uploadedMediaBuffer.toString('base64')}`
      : mediaUrl

    zapiPayload = {
      phone: zapiPhone,
      audio: audioValue,
      ...(mediaUrl && { audioUrl: mediaUrl }),
      ...(mimeType && { mimeType }),
      ...(replyMessageId && { messageId: replyMessageId }),
    }
  } else if (mediaType === 'video') {
    zapiEndpoint = `${zapiBase}/send-video`
    const videoMimeType =
      uploadedFile
        ? getFileMimeType(uploadedFile, mimeType ?? 'video/mp4')
        : mimeType || 'video/mp4'
    const videoValue = uploadedMediaBuffer
      ? `data:${videoMimeType};base64,${uploadedMediaBuffer.toString('base64')}`
      : mediaUrl
    const shouldSendAsyncVideoUrl = Boolean(!uploadedMediaBuffer && mediaUrl)

    zapiPayload = {
      phone: zapiPhone,
      video: videoValue,
      ...(prefixedTransportBody && { caption: prefixedTransportBody }),
      ...(replyMessageId && { messageId: replyMessageId }),
      ...(shouldSendAsyncVideoUrl && { async: true }),
      ...(zapiMentioned.length > 0 && { mentioned: zapiMentioned }),
    }
  } else if (mediaType === 'document') {
    const resolvedFileName = fileName ?? uploadedFile?.name ?? 'arquivo'
    const documentExtension = getDocumentExtension({
      fileName: resolvedFileName,
      mimeType: mimeType ?? uploadedFile?.type ?? null,
      mediaUrl,
    })
    const documentMimeType = uploadedFile
      ? getFileMimeType(uploadedFile, mimeType ?? 'application/octet-stream')
      : mimeType || 'application/octet-stream'
    const documentTransportFileName = getDocumentTransportFileName(
      resolvedFileName,
      documentExtension
    )
    const documentValue = uploadedMediaBuffer
      ? `data:${documentMimeType};base64,${uploadedMediaBuffer.toString('base64')}`
      : mediaUrl

    zapiEndpoint = `${zapiBase}/send-document/${documentExtension}`
    zapiPayload = {
      phone: zapiPhone,
      document: documentValue,
      fileName: documentTransportFileName,
      ...(prefixedTransportBody && { caption: prefixedTransportBody }),
      ...(replyMessageId && { messageId: replyMessageId }),
      ...(zapiMentioned.length > 0 && { mentioned: zapiMentioned }),
    }
  } else {
    zapiEndpoint = `${zapiBase}/send-text`
    zapiPayload = {
      phone: zapiPhone,
      message: prefixedTransportBody || text,
      ...(replyMessageId && { messageId: replyMessageId }),
      ...(zapiMentioned.length > 0 && { mentioned: zapiMentioned }),
    }
  }

  // The persisted body is the agent's caption (with display prefix) or
  // plain display text — never the file name. The file name lives inside
  // `media_url` / the rendered document card; storing it again in `body`
  // surfaced as a duplicated "Processing_result.xlsx" caption below the
  // document and broke the conversation-list preview ("📷 IMAGEM
  // arquivo.xlsx"). For media-only messages the row keeps body='' and
  // the renderer falls back to the localized "Imagem" / "Arquivo" label.
  const outboundMessagePayload: OutboundMessagePayload = {
    conversation_id: conversationId,
    external_id: null,
    direction: 'outbound',
    body: prefixedDisplayBody || displayBodyToPersist || '',
    sender_name: agentDisplayName,
    support_account_id: conversation.support_account_id,
    ...(mediaType && { media_type: mediaType, media_url: mediaUrl }),
  }
  const outboundBroadcastPayload = {
    conversation_id: conversationId,
    squad_id: conversation.squad_id,
    contact_name: contactName,
    contact_phone: contactPhone,
    body: outboundMessagePayload.body,
    direction: 'outbound',
    sender_name: agentDisplayName,
    media_type: mediaType,
    media_url: mediaUrl,
  }
  const retryableZapiPayload = buildRetryableZapiPayload({
    mediaType,
    mediaUrl,
    zapiPayload,
  })

  try {
    const duplicateFailedMessage = await findRecentRetryableDuplicateMessage(admin, {
      conversationId,
      actorUserId: user.id,
      body: outboundMessagePayload.body,
      mediaType,
      mediaUrl,
      supportAccountId: conversation.support_account_id,
    })

    if (duplicateFailedMessage) {
      return NextResponse.json(
        {
          error: 'Essa mensagem ja esta aguardando reenvio automatico. Evite enviar de novo agora.',
          message: duplicateFailedMessage,
        },
        { status: 409 }
      )
    }
  } catch (duplicateLookupError) {
    console.error('[messages] failed to inspect duplicate failed outbound message', {
      conversationId,
      error: duplicateLookupError,
    })
  }

  let outboundJob: OutboundMessageJob
  try {
    outboundJob = await recordOutboundMessageJob(admin, {
      conversation_id: conversationId,
      support_account_id: conversation.support_account_id,
      support_account_slug: supportAccountSlug,
      squad_id: conversation.squad_id,
      contact_phone: contactPhone,
      zapi_endpoint_path: getZapiEndpointPath(zapiEndpoint, zapiBase),
      zapi_payload: retryableZapiPayload,
      message_payload: outboundMessagePayload,
      broadcast_payload: outboundBroadcastPayload,
      actor_user_id: user.id,
      actor_email: user.email,
      actor_name: agentName,
      actor_role: userRole,
    })
  } catch (error) {
    console.error('[messages] failed to record outbound job before zapi send', {
      conversationId,
      error,
    })
    return NextResponse.json(
      { error: 'Nao foi possivel registrar o envio. Tente novamente em instantes.' },
      { status: 503 }
    )
  }

  let zapiRes: Response
  let zapiBody: unknown
  try {
    const sendResult = await sendZapiRequestWithClientTokenFallback({
      endpoint: zapiEndpoint,
      headers: {
        'Content-Type': 'application/json',
        ...getZapiHeaders(zapiAccount),
      },
      payload: zapiPayload,
    })
    zapiRes = sendResult.response
    zapiBody = sendResult.body
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    console.error('[messages] zapi send request failed', {
      conversationId,
      zapiEndpoint,
      contactPhone,
      zapiPhone,
      error: errorMessage,
    })

    const { message: failedMessage, error: failedPersistError } = await persistOutboundMessage(admin, {
      ...outboundMessagePayload,
      status: 'failed',
    })

    await markOutboundMessageJobFailed(admin, outboundJob, {
      messageId: failedMessage?.id ?? null,
      zapiStatus: 0,
      responseBody: { error: errorMessage },
    })

    if (failedPersistError || !failedMessage) {
      console.error('[messages] failed to persist zapi request failure message', {
        conversationId,
        failedPersistError,
      })
    } else {
      const failedAt = new Date().toISOString()
      await admin
        .from('conversations')
        .update({ updated_at: failedAt })
        .eq('id', conversationId)

      await writeAuditEvent(admin, {
        actor: {
          userId: user.id,
          email: user.email,
          name: agentName,
          role: userRole,
        },
        action: 'message.sent',
        entityType: 'message',
        entityId: failedMessage.id,
        conversationId,
        squadId: conversation.squad_id,
        status: 'failure',
        metadata: {
          contactPhone,
          mediaType,
          hasMedia: Boolean(mediaUrl),
          mentionsAll,
          mentionedCount: zapiMentioned.length,
          forwarded,
          reason: 'zapi_request_failed',
        },
        request: getAuditRequestContext(request),
      })

      await broadcastConversationMessage(admin, [conversation.squad_id], {
        conversation_id: conversationId,
        message_id: failedMessage.id,
        external_id: failedMessage.external_id,
        squad_id: conversation.squad_id,
        contact_name: contactName,
        contact_phone: contactPhone,
        body: failedMessage.body,
        direction: 'outbound',
        created_at: failedMessage.created_at,
        sender_name: failedMessage.sender_name,
        status: failedMessage.status,
        media_type: failedMessage.media_type as 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
        media_url: failedMessage.media_url,
      })
    }

    return NextResponse.json(
      {
        error: 'Falha ao enviar mensagem. O sistema vai tentar novamente automaticamente.',
        message: failedMessage,
      },
      { status: 502 }
    )
  }

  if (!zapiRes.ok) {
    console.error('[messages] zapi send failed', {
      conversationId,
      zapiEndpoint,
      contactPhone,
      zapiPhone,
      zapiStatus: zapiRes.status,
      zapiBody,
    })

    const { message: failedMessage, error: failedPersistError } = await persistOutboundMessage(admin, {
      ...outboundMessagePayload,
      status: 'failed',
    })

    await markOutboundMessageJobFailed(admin, outboundJob, {
      messageId: failedMessage?.id ?? null,
      zapiStatus: zapiRes.status,
      responseBody: zapiBody,
    })

    if (failedPersistError || !failedMessage) {
      console.error('[messages] failed to persist zapi failure message', {
        conversationId,
        failedPersistError,
      })
    } else {
      const failedAt = new Date().toISOString()
      await admin
        .from('conversations')
        .update({ updated_at: failedAt })
        .eq('id', conversationId)

      await writeAuditEvent(admin, {
        actor: {
          userId: user.id,
          email: user.email,
          name: agentName,
          role: userRole,
        },
        action: 'message.sent',
        entityType: 'message',
        entityId: failedMessage.id,
        conversationId,
        squadId: conversation.squad_id,
        status: 'failure',
        metadata: {
          contactPhone,
          mediaType,
          hasMedia: Boolean(mediaUrl),
          mentionsAll,
          mentionedCount: zapiMentioned.length,
          forwarded,
          zapiStatus: zapiRes.status,
        },
        request: getAuditRequestContext(request),
      })

      await broadcastConversationMessage(admin, [conversation.squad_id], {
        conversation_id: conversationId,
        message_id: failedMessage.id,
        external_id: failedMessage.external_id,
        squad_id: conversation.squad_id,
        contact_name: contactName,
        contact_phone: contactPhone,
        body: failedMessage.body,
        direction: 'outbound',
        created_at: failedMessage.created_at,
        sender_name: failedMessage.sender_name,
        status: failedMessage.status,
        media_type: failedMessage.media_type as 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
        media_url: failedMessage.media_url,
      })
    }

    return NextResponse.json(
      {
        error: 'Falha ao enviar mensagem. Tente novamente em instantes.',
        zapiStatus: zapiRes.status,
        zapiBody,
        message: failedMessage,
      },
      { status: 502 }
    )
  }

  const zapiResponse = (zapiBody ?? {}) as { messageId?: string; zaapId?: string; id?: string }
  const externalId = zapiResponse.messageId ?? zapiResponse.zaapId ?? zapiResponse.id ?? null

  if (!externalId) {
    console.warn('[messages] zapi response without message id', {
      conversationId,
      zapiEndpoint,
      contactPhone,
      zapiPhone,
      zapiStatus: zapiRes.status,
      zapiBody,
    })
  }

  const { message, error: msgError } = await persistOutboundMessage(admin, {
    ...outboundMessagePayload,
    external_id: externalId,
    status: 'sent',
  })

  if (msgError || !message) {
    console.error('[messages] failed to persist outbound message', {
      conversationId,
      externalId,
      msgError,
    })
    await markOutboundMessageJobSent(admin, outboundJob.id, {
      messageId: null,
      externalId,
      responseBody: zapiBody,
    })
    return NextResponse.json({ error: 'Erro ao salvar mensagem', detail: msgError }, { status: 500 })
  }

  await markOutboundMessageJobSent(admin, outboundJob.id, {
    messageId: message.id,
    externalId,
    responseBody: zapiBody,
  })

  try {
    await markSupersededFailedDuplicateJobs(admin, {
      conversationId,
      actorUserId: user.id,
      body: outboundMessagePayload.body,
      mediaType,
      mediaUrl,
      supportAccountId: conversation.support_account_id,
      supersedingJobId: outboundJob.id,
    })
  } catch (supersedeError) {
    console.error('[messages] failed to supersede duplicate failed outbound jobs', {
      conversationId,
      outboundJobId: outboundJob.id,
      error: supersedeError,
    })
  }

  await writeAuditEvent(admin, {
    actor: {
      userId: user.id,
      email: user.email,
      name: agentName,
      role: userRole,
    },
    action: 'message.sent',
    entityType: 'message',
    entityId: message.id,
    conversationId,
    squadId: conversation.squad_id,
    metadata: {
      contactPhone,
      mediaType,
      hasMedia: Boolean(mediaUrl),
      mentionsAll,
      mentionedCount: zapiMentioned.length,
      forwarded,
    },
    request: getAuditRequestContext(request),
  })

  const lastOutboundAt = new Date().toISOString()
  await admin
    .from('conversations')
    .update({ last_outbound_at: lastOutboundAt, updated_at: lastOutboundAt })
    .eq('id', conversationId)

  let broadcastSquadIds = [conversation.squad_id]
  try {
    broadcastSquadIds = await fetchGroupBroadcastSquadIds(admin, {
      contact_id: conversation.contact_id,
      squad_id: conversation.squad_id,
      support_account_id: conversation.support_account_id,
    }, contactPhone)
  } catch (error) {
    console.warn('[messages] failed to resolve group broadcast squads', {
      conversationId,
      error,
    })
  }

  await broadcastConversationMessage(admin, broadcastSquadIds, {
    conversation_id: conversationId,
    message_id: message.id,
    external_id: message.external_id,
    squad_id: conversation.squad_id,
    contact_name: contactName,
    contact_phone: contactPhone,
    body: message.body,
    direction: 'outbound',
    created_at: message.created_at,
    sender_name: message.sender_name,
    status: message.status,
    media_type: message.media_type as 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
    media_url: message.media_url,
  })

  resolveSlaAlertAction([conversationId], conversation.squad_id).catch(console.error)

  return NextResponse.json(message, { status: 201 })
}
