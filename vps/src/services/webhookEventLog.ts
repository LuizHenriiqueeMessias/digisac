import { supabaseAdmin } from '../lib/supabase.js'
import {
  getConfiguredZapiAccounts,
  getSupportAccountId,
  type ZapiRuntimeAccount,
} from '../lib/zapiAccounts.js'
import type { ZApiMessagePayload, ZApiStatusPayload } from '../types/zapi.js'
import { processWebhookMessage } from './message.js'
import { processStatusUpdate } from './messageStatus.js'
import {
  buildWebhookEventKey,
  getWebhookExternalId,
  getWebhookRetryDelayMs,
  sanitizeWebhookHeaders,
  type WebhookEventType,
} from './webhookEventCore.js'

export type { WebhookEventType } from './webhookEventCore.js'

export type WebhookEventRow = {
  id: string
  event_key: string
  event_type: WebhookEventType
  support_account_id: string | null
  support_account_slug: string | null
  external_id: string | null
  instance_id: string | null
  phone: string | null
  payload: unknown
  request_headers: Record<string, unknown>
  status: 'received' | 'processing' | 'processed' | 'skipped' | 'failed' | 'dead'
  attempts: number
  max_attempts: number
  last_error: string | null
  next_attempt_at: string
  last_attempt_at: string | null
  processed_at: string | null
  created_at: string
  updated_at: string
}

type RecordWebhookEventOptions = {
  eventType: WebhookEventType
  payload: ZApiMessagePayload | ZApiStatusPayload
  account: ZapiRuntimeAccount | null
  headers: Record<string, string | string[] | number | undefined>
}

type ProcessWebhookEventResult = {
  claimed: boolean
  status?: WebhookEventRow['status']
}

type WebhookDbError = { message?: string; code?: string } | null
type WebhookQueryResult<T> = Promise<{ data: T | null; error: WebhookDbError }>
type WebhookSingleSelect = { single: () => WebhookQueryResult<unknown> }
type WebhookMaybeSingleSelect = { maybeSingle: () => WebhookQueryResult<unknown> }
type WebhookSelectBuilder = {
  single?: () => WebhookQueryResult<unknown>
  eq: (column: string, value: unknown) => WebhookSelectBuilder & WebhookMaybeSingleSelect
  maybeSingle: () => WebhookQueryResult<unknown>
}
type WebhookUpdateBuilder = {
  eq: (column: string, value: unknown) => Promise<{ error: WebhookDbError }>
}
type WebhookEventsTable = {
  insert: (payload: unknown) => { select: (columns: string) => WebhookSingleSelect }
  select: (columns: string) => WebhookSelectBuilder
  update: (payload: unknown) => WebhookUpdateBuilder
}
type WebhookSupabaseClient = {
  from: (table: 'webhook_events') => WebhookEventsTable
  rpc: (
    name: 'claim_webhook_event' | 'claim_retryable_webhook_events',
    args: Record<string, unknown>
  ) => Promise<{
    data: WebhookEventRow[] | WebhookEventRow | null
    error: WebhookDbError
  }>
}

function getWebhookSupabase() {
  return supabaseAdmin as unknown as WebhookSupabaseClient
}

function getWebhookEventsTable() {
  return getWebhookSupabase().from('webhook_events')
}

function callWebhookRpc(
  name: 'claim_webhook_event' | 'claim_retryable_webhook_events',
  args: Record<string, unknown>
) {
  return getWebhookSupabase().rpc(name, args)
}

function resolveStoredEventAccount(event: WebhookEventRow): ZapiRuntimeAccount | null {
  const accounts = getConfiguredZapiAccounts()

  if (event.support_account_slug) {
    const bySlug = accounts.find((account) => account.slug === event.support_account_slug)
    if (bySlug) return bySlug
  }

  if (event.instance_id) {
    const byInstance = accounts.find((account) => account.instanceId === event.instance_id)
    if (byInstance) return byInstance
  }

  return null
}

function getRows(data: WebhookEventRow[] | WebhookEventRow | null): WebhookEventRow[] {
  if (!data) return []
  return Array.isArray(data) ? data : [data]
}

function truncateErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 2000)
}

export async function recordWebhookEvent({
  eventType,
  payload,
  account,
  headers,
}: RecordWebhookEventOptions): Promise<WebhookEventRow> {
  const supportAccountId = account ? await getSupportAccountId(account.slug) : null
  const eventKey = buildWebhookEventKey({
    eventType,
    payload,
    supportAccountId,
    supportAccountSlug: account?.slug ?? null,
  })
  const externalId = getWebhookExternalId(eventType, payload)
  const insertPayload = {
    event_key: eventKey,
    event_type: eventType,
    support_account_id: supportAccountId,
    support_account_slug: account?.slug ?? null,
    external_id: externalId,
    instance_id: payload.instanceId ?? null,
    phone: 'phone' in payload ? payload.phone ?? null : null,
    payload,
    request_headers: sanitizeWebhookHeaders(headers),
    status: 'received',
    next_attempt_at: new Date().toISOString(),
  }

  const { data, error } = await getWebhookEventsTable()
    .insert(insertPayload)
    .select('*')
    .single()

  if (!error && data) {
    return data as WebhookEventRow
  }

  const duplicateKey =
    error &&
    'code' in error &&
    String(error.code) === '23505'

  if (!duplicateKey) {
    throw error ?? new Error('Failed to record webhook event')
  }

  const { data: existing, error: existingError } = await getWebhookEventsTable()
    .select('*')
    .eq('event_key', eventKey)
    .maybeSingle()

  if (existingError || !existing) {
    throw existingError ?? new Error('Failed to load duplicated webhook event')
  }

  return existing as WebhookEventRow
}

export async function markWebhookEventSkipped(
  eventId: string,
  reason: string
): Promise<void> {
  await getWebhookEventsTable()
    .update({
      status: 'skipped',
      last_error: reason,
      processed_at: new Date().toISOString(),
    })
    .eq('id', eventId)
}

async function markWebhookEventProcessed(eventId: string): Promise<void> {
  await getWebhookEventsTable()
    .update({
      status: 'processed',
      last_error: null,
      processed_at: new Date().toISOString(),
    })
    .eq('id', eventId)
}

async function markWebhookEventFailed(
  event: WebhookEventRow,
  error: unknown
): Promise<void> {
  const isDead = event.attempts >= event.max_attempts
  const nextAttemptAt = new Date(Date.now() + getWebhookRetryDelayMs(event.attempts)).toISOString()

  await getWebhookEventsTable()
    .update({
      status: isDead ? 'dead' : 'failed',
      last_error: truncateErrorMessage(error),
      next_attempt_at: nextAttemptAt,
      processed_at: null,
    })
    .eq('id', event.id)
}

async function claimWebhookEvent(eventId: string): Promise<WebhookEventRow | null> {
  const { data, error } = await callWebhookRpc('claim_webhook_event', {
    target_event_id: eventId,
  })

  if (error) {
    throw error
  }

  return getRows(data)[0] ?? null
}

async function claimRetryableWebhookEvents(limit: number): Promise<WebhookEventRow[]> {
  const { data, error } = await callWebhookRpc('claim_retryable_webhook_events', {
    batch_limit: limit,
  })

  if (error) {
    throw error
  }

  return getRows(data)
}

async function processClaimedWebhookEvent(event: WebhookEventRow): Promise<void> {
  const account = resolveStoredEventAccount(event)

  if (!account) {
    await markWebhookEventSkipped(event.id, 'unknown_zapi_account')
    return
  }

  try {
    if (event.event_type === 'message') {
      const payload = event.payload as ZApiMessagePayload
      if (!payload.messageId || !payload.phone) {
        await markWebhookEventSkipped(event.id, 'missing_required_fields')
        return
      }

      await processWebhookMessage(payload, account)
      await markWebhookEventProcessed(event.id)
      return
    }

    const payload = event.payload as ZApiStatusPayload
    if (payload.type !== 'MessageStatusCallback') {
      await markWebhookEventSkipped(event.id, 'ignored_status_type')
      return
    }

    if (!Array.isArray(payload.ids) || payload.ids.length === 0) {
      await markWebhookEventSkipped(event.id, 'missing_status_ids')
      return
    }

    await processStatusUpdate(payload, account)
    await markWebhookEventProcessed(event.id)
  } catch (error) {
    await markWebhookEventFailed(event, error)
    throw error
  }
}

export async function processWebhookEvent(eventId: string): Promise<ProcessWebhookEventResult> {
  const claimed = await claimWebhookEvent(eventId)
  if (!claimed) {
    return { claimed: false }
  }

  await processClaimedWebhookEvent(claimed)
  return { claimed: true, status: 'processed' }
}

export async function processRetryableWebhookEvents(limit = 25): Promise<{
  claimed: number
  processed: number
  failed: number
}> {
  const events = await claimRetryableWebhookEvents(limit)
  let processed = 0
  let failed = 0

  for (const event of events) {
    try {
      await processClaimedWebhookEvent(event)
      processed += 1
    } catch {
      failed += 1
    }
  }

  return {
    claimed: events.length,
    processed,
    failed,
  }
}
