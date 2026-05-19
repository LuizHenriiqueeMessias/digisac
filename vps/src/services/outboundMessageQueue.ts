import { supabaseAdmin } from '../lib/supabase.js'
import { sendRealtimeBroadcast } from '../lib/realtimeBroadcast.js'
import {
  getConfiguredZapiAccounts,
  getSupportAccountId,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiRuntimeAccount,
} from '../lib/zapiAccounts.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'
import {
  extractZapiMessageId,
  getOutboundRetryDelayMs,
  truncateErrorMessage,
} from './outboundMessageQueueCore.js'

type OutboundJobStatus = 'queued' | 'processing' | 'sent' | 'failed' | 'dead' | 'skipped'

export type OutboundMessageJobRow = {
  id: string
  conversation_id: string
  message_id: string | null
  support_account_id: string | null
  support_account_slug: string | null
  squad_id: string | null
  contact_phone: string
  zapi_endpoint_path: string
  zapi_payload: Record<string, unknown>
  message_payload: Record<string, unknown>
  broadcast_payload: Record<string, unknown>
  actor_user_id: string | null
  actor_email: string | null
  actor_name: string | null
  actor_role: string | null
  status: OutboundJobStatus
  attempts: number
  max_attempts: number
  last_error: string | null
  last_http_status: number | null
  response_body: unknown
  external_id: string | null
  next_attempt_at: string
  last_attempt_at: string | null
  processed_at: string | null
  created_at: string
  updated_at: string
}

type MessageRow = {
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

type RecentDuplicateJobRow = {
  id: string
  actor_user_id: string | null
  status: OutboundJobStatus
  created_at: string
  message_payload:
    | {
        body?: string | null
        media_type?: string | null
        media_url?: string | null
      }
    | null
}

type DbError = { message?: string; code?: string } | null
type DbResult<T> = Promise<{ data: T | null; error: DbError }>
type DbTable = {
  insert: (payload: unknown) => { select: (columns: string) => { single: () => DbResult<unknown> } }
  select: (columns: string) => unknown
  update: (payload: unknown) => unknown
}
type DbClient = {
  from: (table: string) => DbTable
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: DbError }>
}

function getDb(): DbClient {
  return supabaseAdmin as unknown as DbClient
}

function getRows(data: unknown): OutboundMessageJobRow[] {
  if (!data) return []
  return Array.isArray(data) ? data as OutboundMessageJobRow[] : [data as OutboundMessageJobRow]
}

function resolveJobAccount(job: OutboundMessageJobRow): ZapiRuntimeAccount | null {
  const accounts = getConfiguredZapiAccounts()

  if (job.support_account_slug) {
    const bySlug = accounts.find((account) => account.slug === job.support_account_slug)
    if (bySlug) return bySlug
  }

  return null
}

async function readResponseBody(response: Response): Promise<unknown> {
  const rawBody = await response.text()

  try {
    return rawBody ? JSON.parse(rawBody) : null
  } catch {
    return rawBody
  }
}

function normalizeRetryMessageBody(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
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

async function sendWithClientTokenFallback(
  endpoint: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>
): Promise<{ response: Response; responseBody: unknown }> {
  const encodedPayload = JSON.stringify(payload)
  let response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: encodedPayload,
  })
  let responseBody = await readResponseBody(response)

  if (hasClientTokenHeader(headers) && looksLikeClientTokenForbidden(response.status, responseBody)) {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: removeClientTokenHeader(headers),
      body: encodedPayload,
    })
    responseBody = await readResponseBody(response)
  }

  return { response, responseBody }
}

async function findSupersedingDuplicateJob(job: OutboundMessageJobRow): Promise<RecentDuplicateJobRow | null> {
  if (!job.actor_user_id) {
    return null
  }

  const query = getDb()
    .from('outbound_message_jobs')
    .select('id, actor_user_id, status, created_at, message_payload') as {
      eq: (column: string, value: unknown) => {
        eq: (column: string, value: unknown) => {
          in: (column: string, values: unknown[]) => {
            order: (column: string, options?: unknown) => {
              limit: (value: number) => Promise<{ data: unknown; error: DbError }>
            }
          }
        }
      }
    }

  const { data, error } = await query
    .eq('conversation_id', job.conversation_id)
    .eq('actor_user_id', job.actor_user_id)
    .in('status', ['failed', 'processing', 'sent'])
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    throw error
  }

  const referenceCreatedAt = Date.parse(job.created_at)
  if (!Number.isFinite(referenceCreatedAt)) {
    return null
  }

  const normalizedBody = normalizeRetryMessageBody((job.message_payload as { body?: string | null } | null)?.body)
  const mediaType = ((job.message_payload as { media_type?: string | null } | null)?.media_type ?? null)
  const mediaUrl = ((job.message_payload as { media_url?: string | null } | null)?.media_url ?? null)

  for (const candidate of (data ?? []) as RecentDuplicateJobRow[]) {
    if (candidate.id === job.id) {
      continue
    }

    const candidateCreatedAt = Date.parse(candidate.created_at)
    if (!Number.isFinite(candidateCreatedAt) || candidateCreatedAt <= referenceCreatedAt) {
      continue
    }

    if (candidateCreatedAt - referenceCreatedAt > 2 * 60 * 1000) {
      continue
    }

    const candidateBody = normalizeRetryMessageBody(candidate.message_payload?.body)
    const candidateMediaType = candidate.message_payload?.media_type ?? null
    const candidateMediaUrl = candidate.message_payload?.media_url ?? null

    if (
      candidateBody === normalizedBody &&
      candidateMediaType === mediaType &&
      candidateMediaUrl === mediaUrl
    ) {
      return candidate
    }
  }

  return null
}

async function claimRetryableOutboundJobs(limit: number): Promise<OutboundMessageJobRow[]> {
  const { data, error } = await getDb().rpc('claim_retryable_outbound_message_jobs', {
    batch_limit: limit,
  })

  if (error) {
    throw error
  }

  return getRows(data)
}

async function updateJob(
  jobId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const query = getDb().from('outbound_message_jobs').update(payload) as {
    eq: (column: string, value: unknown) => Promise<{ error: DbError }>
  }
  const { error } = await query.eq('id', jobId)
  if (error) throw error
}

async function getLinkedMessage(messageId: string): Promise<MessageRow | null> {
  const query = getDb()
    .from('messages')
    .select('id, conversation_id, external_id, direction, body, sender_name, status, created_at, media_type, media_url') as {
      eq: (column: string, value: unknown) => { maybeSingle: () => DbResult<unknown> }
    }
  const { data, error } = await query.eq('id', messageId).maybeSingle()
  if (error) throw error
  return data as MessageRow | null
}

async function updateMessageSent(
  messageId: string,
  externalId: string | null
): Promise<MessageRow | null> {
  const updatePayload = externalId
    ? { status: 'sent', external_id: externalId }
    : { status: 'sent' }
  const firstResult = await updateMessage(messageId, updatePayload)

  if (!firstResult.error) {
    return getLinkedMessage(messageId)
  }

  if (!externalId) {
    throw firstResult.error
  }

  const fallbackResult = await updateMessage(messageId, { status: 'sent' })
  if (fallbackResult.error) {
    throw fallbackResult.error
  }

  return getLinkedMessage(messageId)
}

async function updateMessage(
  messageId: string,
  payload: Record<string, unknown>
): Promise<{ error: DbError }> {
  const query = getDb().from('messages').update(payload) as {
    eq: (column: string, value: unknown) => Promise<{ error: DbError }>
  }
  return query.eq('id', messageId)
}

function buildMessageInsertPayload(
  job: OutboundMessageJobRow,
  externalId: string | null
): Record<string, unknown> {
  return {
    ...job.message_payload,
    conversation_id: job.conversation_id,
    external_id: externalId,
    direction: 'outbound',
    status: 'sent',
    support_account_id: job.support_account_id,
  }
}

async function insertSentMessage(
  job: OutboundMessageJobRow,
  externalId: string | null
): Promise<MessageRow> {
  const payload = buildMessageInsertPayload(job, externalId)
  const firstResult = await insertMessage(payload)

  if (!firstResult.error && firstResult.data) {
    return firstResult.data
  }

  if (!externalId) {
    throw firstResult.error ?? new Error('Failed to persist outbound retry message')
  }

  const fallbackResult = await insertMessage({
    ...payload,
    external_id: null,
  })

  if (fallbackResult.error || !fallbackResult.data) {
    throw fallbackResult.error ?? firstResult.error ?? new Error('Failed to persist outbound retry message')
  }

  return fallbackResult.data
}

async function insertMessage(payload: Record<string, unknown>): Promise<{
  data: MessageRow | null
  error: DbError
}> {
  const { data, error } = await getDb()
    .from('messages')
    .insert(payload)
    .select('id, conversation_id, external_id, direction, body, sender_name, status, created_at, media_type, media_url')
    .single()

  return {
    data: data as MessageRow | null,
    error,
  }
}

async function updateConversationAnswered(job: OutboundMessageJobRow): Promise<void> {
  const now = new Date().toISOString()
  const query = getDb().from('conversations').update({
    last_outbound_at: now,
    updated_at: now,
  }) as {
    eq: (column: string, value: unknown) => Promise<{ error: DbError }>
  }
  const { error } = await query.eq('id', job.conversation_id)
  if (error) throw error
}

async function markJobFailed(
  job: OutboundMessageJobRow,
  error: unknown,
  options: { httpStatus?: number | null; responseBody?: unknown } = {}
): Promise<void> {
  const isDead = job.attempts >= job.max_attempts
  await updateJob(job.id, {
    status: isDead ? 'dead' : 'failed',
    last_error: truncateErrorMessage(error),
    last_http_status: options.httpStatus ?? null,
    response_body: options.responseBody ?? null,
    next_attempt_at: new Date(Date.now() + getOutboundRetryDelayMs(job.attempts)).toISOString(),
    processed_at: null,
  })
}

async function markJobSent(
  job: OutboundMessageJobRow,
  message: MessageRow | null,
  externalId: string | null,
  responseBody: unknown
): Promise<void> {
  await updateJob(job.id, {
    status: 'sent',
    message_id: message?.id ?? job.message_id,
    external_id: externalId,
    response_body: responseBody ?? null,
    last_error: null,
    processed_at: new Date().toISOString(),
  })
}

async function broadcastRetryResult(job: OutboundMessageJobRow, message: MessageRow): Promise<void> {
  if (!job.squad_id) return

  const channel = supabaseAdmin.channel(`squad:${job.squad_id}`)
  try {
    if (job.message_id) {
      await sendRealtimeBroadcast(channel, 'message_status', {
        message_id: message.id,
        status: message.status,
      })
      return
    }

    await sendRealtimeBroadcast(channel, 'new_message', {
      ...job.broadcast_payload,
      conversation_id: job.conversation_id,
      message_id: message.id,
      external_id: message.external_id,
      squad_id: job.squad_id,
      body: message.body,
      direction: 'outbound',
      created_at: message.created_at,
      sender_name: message.sender_name,
      status: message.status,
      media_type: message.media_type,
      media_url: message.media_url,
    })
  } catch {
    // Non-critical: the retry result is already persisted and the UI can resync.
  } finally {
    await supabaseAdmin.removeChannel(channel)
  }
}

async function skipIfAlreadySent(job: OutboundMessageJobRow): Promise<boolean> {
  if (!job.message_id) {
    return false
  }

  const message = await getLinkedMessage(job.message_id)
  if (!message || message.status === 'failed') {
    return false
  }

  await markJobSent(job, message, message.external_id, {
    skipped: 'linked_message_already_sent',
  })
  return true
}

async function processOutboundJob(job: OutboundMessageJobRow): Promise<void> {
  if (await skipIfAlreadySent(job)) {
    return
  }

  const supersedingDuplicate = await findSupersedingDuplicateJob(job)
  if (supersedingDuplicate) {
    await updateJob(job.id, {
      status: 'skipped',
      last_error: `duplicate_superseded_by_${supersedingDuplicate.id}`,
      processed_at: new Date().toISOString(),
    })
    return
  }

  const account = resolveJobAccount(job)
  if (!account) {
    await updateJob(job.id, {
      status: 'skipped',
      last_error: 'unknown_zapi_account',
      processed_at: new Date().toISOString(),
    })
    return
  }

  const { response, responseBody } = await sendWithClientTokenFallback(
    `${getZapiBaseUrl(account)}${job.zapi_endpoint_path}`,
    {
      'Content-Type': 'application/json',
      ...getZapiHeaders(account),
    },
    job.zapi_payload,
  )

  if (!response.ok) {
    await markJobFailed(job, `zapi_http_${response.status}`, {
      httpStatus: response.status,
      responseBody,
    })
    await recordIntegrationAuditEvent({
      action: 'integration.outbound.retry',
      status: 'failure',
      entityType: 'outbound_message_job',
      entityId: job.id,
      conversationId: job.conversation_id,
      squadId: job.squad_id,
      metadata: {
        zapiStatus: response.status,
        endpoint: job.zapi_endpoint_path,
        messageId: job.message_id,
      },
    })
    return
  }

  const externalId = extractZapiMessageId(responseBody)
  const message = job.message_id
    ? await updateMessageSent(job.message_id, externalId)
    : await insertSentMessage(job, externalId)

  if (!message) {
    throw new Error('Outbound retry succeeded but message was not persisted')
  }

  await updateConversationAnswered(job)
  await markJobSent(job, message, externalId, responseBody)
  await broadcastRetryResult(job, message)
  await recordIntegrationAuditEvent({
    action: 'integration.outbound.retry',
    entityType: 'outbound_message_job',
    entityId: job.id,
    conversationId: job.conversation_id,
    squadId: job.squad_id,
    metadata: {
      externalId,
      endpoint: job.zapi_endpoint_path,
      messageId: message.id,
    },
  })

  if (job.support_account_slug) {
    await getSupportAccountId(job.support_account_slug).catch(() => null)
  }
}

export async function processRetryableOutboundMessageJobs(limit = 25): Promise<{
  claimed: number
  processed: number
  failed: number
}> {
  const jobs = await claimRetryableOutboundJobs(limit)
  let processed = 0
  let failed = 0

  for (const job of jobs) {
    try {
      await processOutboundJob(job)
      processed += 1
    } catch (error) {
      failed += 1
      await markJobFailed(job, error).catch((markError) => {
        console.error('Failed to mark outbound retry job as failed:', markError)
      })
    }
  }

  return {
    claimed: jobs.length,
    processed,
    failed,
  }
}
