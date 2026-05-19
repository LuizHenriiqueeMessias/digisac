import { supabaseAdmin } from '../lib/supabase.js'
import {
  getConfiguredZapiAccounts,
  getSupportAccountId,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiRuntimeAccount,
} from '../lib/zapiAccounts.js'
import { processWebhookMessage } from './message.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'
import {
  buildQueueMessagePayload,
  detectChatActivityDrift,
  extractChats,
  extractQueuePage,
  filterRecentChats,
  getZapiPhoneVariants,
  shouldSyncEmptyConversationActivity,
  type ZapiChatRecord,
} from './zapiReconciliationCore.js'

type ReconciliationRunRow = {
  id: string
}

type ContactRow = {
  id: string
  name: string | null
  phone: string
  default_squad_id: string | null
}

type ConversationRow = {
  id: string
  contact_id: string
  squad_id: string
  updated_at: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
}

type MessageRow = {
  conversation_id: string
  created_at: string
}

type DbError = { message?: string; code?: string } | null
type DbResult<T> = { data: T | null; error: DbError }
type DbInsertBuilder = PromiseLike<{ error: DbError }> & {
  select: (columns: string) => { single: () => Promise<DbResult<unknown>> }
}
type DbUpdateBuilder = {
  eq: (column: string, value: unknown) => Promise<{ error: DbError }>
}
type DbSelectBuilder = PromiseLike<DbResult<unknown[]>> & {
  eq: (column: string, value: unknown) => DbSelectBuilder
  in: (column: string, values: unknown[]) => DbSelectBuilder
  order: (column: string, options: { ascending: boolean }) => DbSelectBuilder
  limit: (count: number) => DbSelectBuilder
}
type DbTable = {
  insert: (payload: unknown) => DbInsertBuilder
  update: (payload: unknown) => DbUpdateBuilder
  select: (columns: string) => DbSelectBuilder
}
type DbClient = {
  from: (table: string) => DbTable
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: DbError }>
}

type AccountStats = {
  supportAccountSlug: string
  supportAccountId: string | null
  queueSeen: number
  queueProcessed: number
  queueSkipped: number
  queueFailed: number
  chatsSeen: number
  findingsCount: number
}

export type ZapiReconciliationResult = {
  accounts: AccountStats[]
  startedAt: string
  finishedAt: string
}

const DEFAULT_CHAT_PAGE_SIZE = 100
const DEFAULT_CHAT_PAGE_LIMIT = 2
const DEFAULT_QUEUE_PAGE_SIZE = 30
const DEFAULT_QUEUE_PAGE_LIMIT = 3
const DEFAULT_CHAT_LOOKBACK_DAYS = 14
const CHAT_DRIFT_THRESHOLD_MS = 2 * 60 * 1000
const CRITICAL_CHAT_DRIFT_MS = 10 * 60 * 1000
const QUERY_CHUNK_SIZE = 100

function chunkArray<T>(values: T[], size = QUERY_CHUNK_SIZE): T[][] {
  const chunks: T[][] = []

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size))
  }

  return chunks
}

function getDb(): DbClient {
  return supabaseAdmin as unknown as DbClient
}

function getIntegerEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function readJson(response: Response): Promise<unknown> {
  const rawBody = await response.text()

  try {
    return rawBody ? JSON.parse(rawBody) : null
  } catch {
    return rawBody
  }
}

function getZapiHeaderAttempts(account: ZapiRuntimeAccount): Record<string, string>[] {
  const primaryHeaders = getZapiHeaders(account)
  const attempts = [primaryHeaders]

  if ('Client-Token' in primaryHeaders) {
    const withoutClientToken = { ...primaryHeaders }
    delete withoutClientToken['Client-Token']
    attempts.push(withoutClientToken)
  }

  attempts.push({})

  return attempts.filter((headers, index, allHeaders) => {
    const serialized = JSON.stringify(headers)
    return allHeaders.findIndex((candidate) => JSON.stringify(candidate) === serialized) === index
  })
}

async function fetchZapiJsonWithHeaderFallback(
  account: ZapiRuntimeAccount,
  url: URL,
  init: RequestInit = {}
): Promise<{ response: Response; body: unknown }> {
  let lastResponse: Response | null = null
  let lastBody: unknown = null
  let authFailureResponse: Response | null = null
  let authFailureBody: unknown = null

  for (const headers of getZapiHeaderAttempts(account)) {
    const mergedHeaders = init.headers
      ? { ...headers, ...(init.headers as Record<string, string>) }
      : headers
    const response = await fetch(url, {
      ...init,
      headers: mergedHeaders,
      cache: 'no-store',
    })
    const body = await readJson(response)

    if (response.ok) {
      return { response, body }
    }

    lastResponse = response
    lastBody = body

    if ('Client-Token' in headers && (response.status === 401 || response.status === 403)) {
      authFailureResponse ??= response
      authFailureBody ??= body
    }

    if (response.status !== 401 && response.status !== 403) {
      break
    }
  }

  const finalBodyText = typeof lastBody === 'string' ? lastBody : JSON.stringify(lastBody ?? '')
  if (
    authFailureResponse &&
    lastResponse?.status === 400 &&
    /client-token/i.test(finalBodyText)
  ) {
    return {
      response: authFailureResponse,
      body: authFailureBody,
    }
  }

  return {
    response: lastResponse ?? new Response(null, { status: 599 }),
    body: lastBody,
  }
}

function redactSensitiveText(value: string): string {
  return value
    .replace(/[A-Fa-f0-9]{24,}S?/g, '[redacted]')
    .replace(/token\/[^/"\s]+/gi, 'token/[redacted]')
}

function truncateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return redactSensitiveText(message).slice(0, 2000)
}

function toDateMs(value: string | null | undefined): number | null {
  if (!value) {
    return null
  }

  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

function isMissingRelationError(error: DbError): boolean {
  return Boolean(
    error &&
      (
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        /relation .* does not exist/i.test(error.message ?? '')
      )
  )
}

async function createRun(
  account: ZapiRuntimeAccount,
  supportAccountId: string | null
): Promise<string | null> {
  const { data, error } = await getDb()
    .from('zapi_reconciliation_runs')
    .insert({
      support_account_id: supportAccountId,
      support_account_slug: account.slug,
      status: 'running',
      metadata: {
        accountName: account.name,
        instanceId: account.instanceId,
      },
    })
    .select('id')
    .single()

  if (error || !data) {
    if (isMissingRelationError(error)) {
      console.warn('[zapi-reconciliation] run table is not available yet; using health/audit fallback')
      return null
    }

    throw error ?? new Error('Failed to create Z-API reconciliation run')
  }

  return (data as ReconciliationRunRow).id
}

async function updateRun(
  runId: string | null,
  payload: Record<string, unknown>
): Promise<void> {
  if (!runId) {
    return
  }

  const { error } = await getDb()
    .from('zapi_reconciliation_runs')
    .update(payload)
    .eq('id', runId)

  if (error) {
    if (isMissingRelationError(error)) {
      return
    }

    throw error
  }
}

async function recordFinding(
  options: {
    runId: string | null
    account: ZapiRuntimeAccount
    supportAccountId: string | null
    findingType: string
    severity?: 'info' | 'warning' | 'critical'
    phone?: string | null
    externalId?: string | null
    conversationId?: string | null
    metadata?: Record<string, unknown>
  }
): Promise<void> {
  if (!options.runId) {
    return
  }

  const { error } = await getDb()
    .from('zapi_reconciliation_findings')
    .insert({
      run_id: options.runId,
      support_account_id: options.supportAccountId,
      support_account_slug: options.account.slug,
      finding_type: options.findingType,
      severity: options.severity ?? 'warning',
      phone: options.phone ?? null,
      external_id: options.externalId ?? null,
      conversation_id: options.conversationId ?? null,
      metadata: options.metadata ?? {},
    })

  if (error) {
    if (isMissingRelationError(error)) {
      return
    }

    throw error
  }
}

async function insertHealthRow(
  account: ZapiRuntimeAccount,
  status: 'ok' | 'warning' | 'down',
  metadata: Record<string, unknown>
): Promise<void> {
  await supabaseAdmin
    .from('system_health')
    .insert({
      service: `zapi:reconciliation:${account.slug}`,
      status,
      metadata: {
        supportAccount: account.slug,
        accountName: account.name,
        instanceId: account.instanceId,
        ...metadata,
      },
    })
}

async function fetchQueuePages(account: ZapiRuntimeAccount): Promise<Record<string, unknown>[]> {
  const pageLimit = getIntegerEnv('ZAPI_RECONCILE_QUEUE_PAGES', DEFAULT_QUEUE_PAGE_LIMIT, 1, 10)
  const pageSize = getIntegerEnv('ZAPI_RECONCILE_QUEUE_PAGE_SIZE', DEFAULT_QUEUE_PAGE_SIZE, 1, 30)
  const messages: Record<string, unknown>[] = []
  let pagingState: string | null = null

  for (let page = 0; page < pageLimit; page += 1) {
    const url = new URL(`${getZapiBaseUrl(account)}/queue`)
    const { response, body } = await fetchZapiJsonWithHeaderFallback(account, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageSize,
        ...(pagingState ? { pagingState } : {}),
      }),
    })

    if (!response.ok) {
      throw new Error(`Z-API queue returned ${response.status}: ${redactSensitiveText(JSON.stringify(body)).slice(0, 300)}`)
    }

    const pageResult = extractQueuePage(body)
    messages.push(...pageResult.messages)

    if (!pageResult.hasMore || !pageResult.pagingState) {
      break
    }

    pagingState = pageResult.pagingState
  }

  return messages
}

async function fetchChats(account: ZapiRuntimeAccount): Promise<ZapiChatRecord[]> {
  const pageLimit = getIntegerEnv('ZAPI_RECONCILE_CHAT_PAGES', DEFAULT_CHAT_PAGE_LIMIT, 1, 10)
  const pageSize = getIntegerEnv('ZAPI_RECONCILE_CHAT_PAGE_SIZE', DEFAULT_CHAT_PAGE_SIZE, 20, 200)
  const chats: ZapiChatRecord[] = []

  for (let page = 1; page <= pageLimit; page += 1) {
    const url = new URL(`${getZapiBaseUrl(account)}/chats`)
    url.searchParams.set('page', String(page))
    url.searchParams.set('pageSize', String(pageSize))

    const { response, body } = await fetchZapiJsonWithHeaderFallback(account, url)

    if (!response.ok) {
      throw new Error(`Z-API chats returned ${response.status}: ${redactSensitiveText(JSON.stringify(body)).slice(0, 300)}`)
    }

    const pageChats = extractChats(body)
    chats.push(...pageChats)

    if (pageChats.length < pageSize) {
      break
    }
  }

  return chats
}

async function getContactsByChatPhone(
  supportAccountId: string,
  chats: ZapiChatRecord[]
): Promise<Map<string, ContactRow[]>> {
  const chatKeysByPhoneVariant = new Map<string, Set<string>>()
  const contactsByChatPhone = new Map<string, ContactRow[]>()

  for (const chat of chats) {
    contactsByChatPhone.set(chat.phone, [])

    for (const variant of getZapiPhoneVariants(chat.phone, chat.isGroup)) {
      const chatKeys = chatKeysByPhoneVariant.get(variant) ?? new Set<string>()
      chatKeys.add(chat.phone)
      chatKeysByPhoneVariant.set(variant, chatKeys)
    }
  }

  const phoneVariants = Array.from(chatKeysByPhoneVariant.keys())
  if (phoneVariants.length === 0) {
    return contactsByChatPhone
  }

  for (const chunk of chunkArray(phoneVariants)) {
    const { data, error } = await getDb()
      .from('contacts')
      .select('id, name, phone, default_squad_id')
      .eq('support_account_id', supportAccountId)
      .in('phone', chunk)
      .limit(chunk.length * 5)

    if (error) {
      throw error
    }

    for (const contact of (data ?? []) as ContactRow[]) {
      const chatKeys = contact.phone ? chatKeysByPhoneVariant.get(contact.phone) : null
      if (!chatKeys) {
        continue
      }

      for (const chatKey of chatKeys) {
        contactsByChatPhone.set(chatKey, [...(contactsByChatPhone.get(chatKey) ?? []), contact])
      }
    }
  }

  return contactsByChatPhone
}

async function getOpenConversationsByContactId(
  supportAccountId: string,
  contactIds: string[]
): Promise<Map<string, ConversationRow[]>> {
  const conversationsByContactId = new Map<string, ConversationRow[]>()
  const uniqueContactIds = Array.from(new Set(contactIds))

  for (const contactId of uniqueContactIds) {
    conversationsByContactId.set(contactId, [])
  }

  if (uniqueContactIds.length === 0) {
    return conversationsByContactId
  }

  for (const chunk of chunkArray(uniqueContactIds)) {
    const { data, error } = await getDb()
      .from('conversations')
      .select('id, contact_id, squad_id, updated_at, last_inbound_at, last_outbound_at')
      .eq('support_account_id', supportAccountId)
      .eq('status', 'open')
      .in('contact_id', chunk)
      .order('updated_at', { ascending: false })

    if (error) {
      throw error
    }

    for (const conversation of (data ?? []) as ConversationRow[]) {
      conversationsByContactId.set(conversation.contact_id, [
        ...(conversationsByContactId.get(conversation.contact_id) ?? []),
        conversation,
      ])
    }
  }

  return conversationsByContactId
}

async function getLatestMessageAtMsByConversationId(
  supportAccountId: string,
  conversationIds: string[]
): Promise<Map<string, number>> {
  const latestMessageAtByConversationId = new Map<string, number>()
  const uniqueConversationIds = Array.from(new Set(conversationIds))

  if (uniqueConversationIds.length === 0) {
    return latestMessageAtByConversationId
  }

  for (const chunk of chunkArray(uniqueConversationIds)) {
    const { data, error } = await getDb()
      .from('messages')
      .select('conversation_id, created_at')
      .eq('support_account_id', supportAccountId)
      .in('conversation_id', chunk)
      .order('created_at', { ascending: false })
      .limit(Math.max(chunk.length * 10, 100))

    if (error) {
      throw error
    }

    for (const message of (data ?? []) as MessageRow[]) {
      if (latestMessageAtByConversationId.has(message.conversation_id)) {
        continue
      }

      const createdAtMs = toDateMs(message.created_at)
      if (createdAtMs !== null) {
        latestMessageAtByConversationId.set(message.conversation_id, createdAtMs)
      }
    }
  }

  return latestMessageAtByConversationId
}

function getFallbackConversationActivityMs(conversations: ConversationRow[]): number | null {
  let latest: number | null = null

  for (const conversation of conversations) {
    for (const value of [
      conversation.last_inbound_at,
      conversation.last_outbound_at,
      conversation.updated_at,
    ]) {
      const time = toDateMs(value)
      if (time !== null && (latest === null || time > latest)) {
        latest = time
      }
    }
  }

  return latest
}

async function syncEmptyConversationActivityFromChat(
  options: {
    runId: string | null
    account: ZapiRuntimeAccount
    supportAccountId: string
    chat: ZapiChatRecord
    zapiLastMessageAtMs: number
    conversations: ConversationRow[]
    latestMessageAtByConversationId: Map<string, number>
  }
): Promise<number> {
  const zapiLastMessageAt = new Date(options.zapiLastMessageAtMs).toISOString()
  let syncedCount = 0

  for (const conversation of options.conversations) {
    if (!shouldSyncEmptyConversationActivity({
      zapiLastMessageAtMs: options.zapiLastMessageAtMs,
      latestMessageAtMs: options.latestMessageAtByConversationId.get(conversation.id) ?? null,
      lastInboundAtMs: toDateMs(conversation.last_inbound_at),
      lastOutboundAtMs: toDateMs(conversation.last_outbound_at),
    })) {
      continue
    }

    const { error } = await supabaseAdmin
      .from('conversations')
      .update({
        last_inbound_at: zapiLastMessageAt,
        updated_at: zapiLastMessageAt,
      })
      .eq('id', conversation.id)
      .is('last_inbound_at', null)
      .is('last_outbound_at', null)

    if (error) {
      throw error
    }

    conversation.last_inbound_at = zapiLastMessageAt
    conversation.updated_at = zapiLastMessageAt
    syncedCount += 1

    await recordFinding({
      runId: options.runId,
      account: options.account,
      supportAccountId: options.supportAccountId,
      findingType: 'chat_activity_drift',
      severity: 'info',
      phone: options.chat.phone,
      conversationId: conversation.id,
      metadata: {
        reason: 'empty_conversation_activity_synced',
        name: options.chat.name,
        isGroup: options.chat.isGroup,
        zapiLastMessageAt,
      },
    })
  }

  return syncedCount
}

async function reconcileQueue(
  runId: string | null,
  account: ZapiRuntimeAccount,
  supportAccountId: string | null,
  stats: AccountStats
): Promise<void> {
  let queueItems: Record<string, unknown>[] = []
  try {
    queueItems = await fetchQueuePages(account)
  } catch (error) {
    stats.queueFailed += 1
    stats.findingsCount += 1
    await recordFinding({
      runId,
      account,
      supportAccountId,
      findingType: 'queue_failed',
      severity: 'warning',
      metadata: {
        stage: 'fetch_queue',
        error: truncateError(error),
      },
    })
    return
  }

  stats.queueSeen = queueItems.length

  for (const item of queueItems) {
    const payload = buildQueueMessagePayload(item, account)

    if (!payload) {
      stats.queueSkipped += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'queue_skipped',
        severity: 'info',
        metadata: { reason: 'missing_required_fields' },
      })
      continue
    }

    try {
      await processWebhookMessage(payload, account)
      stats.queueProcessed += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'queue_processed',
        severity: 'info',
        phone: payload.phone,
        externalId: payload.messageId,
      })
    } catch (error) {
      stats.queueFailed += 1
      stats.findingsCount += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'queue_failed',
        severity: 'warning',
        phone: payload.phone,
        externalId: payload.messageId,
        metadata: { error: truncateError(error) },
      })
    }
  }
}

async function reconcileChats(
  runId: string | null,
  account: ZapiRuntimeAccount,
  supportAccountId: string,
  stats: AccountStats
): Promise<void> {
  let chats: ZapiChatRecord[] = []
  try {
    chats = await fetchChats(account)
  } catch (error) {
    stats.findingsCount += 1
    await recordFinding({
      runId,
      account,
      supportAccountId,
      findingType: 'chat_activity_drift',
      severity: 'warning',
      metadata: {
        stage: 'fetch_chats',
        error: truncateError(error),
      },
    })
    return
  }

  stats.chatsSeen = chats.length
  const lookbackDays = getIntegerEnv('ZAPI_RECONCILE_CHAT_LOOKBACK_DAYS', DEFAULT_CHAT_LOOKBACK_DAYS, 1, 90)
  const recentChats = filterRecentChats(
    chats,
    lookbackDays * 24 * 60 * 60 * 1000
  )
  const contactsByChatPhone = await getContactsByChatPhone(supportAccountId, recentChats)
  const contactIds = Array.from(
    new Set(
      Array.from(contactsByChatPhone.values())
        .flat()
        .map((contact) => contact.id)
    )
  )
  const conversationsByContactId = await getOpenConversationsByContactId(supportAccountId, contactIds)
  const conversationIds = Array.from(
    new Set(
      Array.from(conversationsByContactId.values())
        .flat()
        .map((conversation) => conversation.id)
    )
  )
  const latestMessageAtByConversationId = await getLatestMessageAtMsByConversationId(
    supportAccountId,
    conversationIds
  )

  for (const chat of recentChats) {
    const zapiLastMessageAtMs = chat.lastMessageAtMs
    if (zapiLastMessageAtMs === null) {
      continue
    }

    const contacts = contactsByChatPhone.get(chat.phone) ?? []

    if (contacts.length === 0) {
      stats.findingsCount += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'chat_missing_contact',
        severity: 'warning',
        phone: chat.phone,
        metadata: {
          name: chat.name,
          isGroup: chat.isGroup,
          zapiLastMessageAt: new Date(zapiLastMessageAtMs).toISOString(),
        },
      })
      continue
    }

    const conversations = contacts.flatMap((contact) =>
      conversationsByContactId.get(contact.id) ?? []
    )

    if (conversations.length === 0) {
      stats.findingsCount += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'chat_missing_conversation',
        severity: 'warning',
        phone: chat.phone,
        metadata: {
          name: chat.name,
          contactIds: contacts.map((contact) => contact.id),
          zapiLastMessageAt: new Date(zapiLastMessageAtMs).toISOString(),
        },
      })
      continue
    }

    stats.findingsCount += await syncEmptyConversationActivityFromChat({
      runId,
      account,
      supportAccountId,
      chat,
      zapiLastMessageAtMs,
      conversations,
      latestMessageAtByConversationId,
    })

    const latestMessageAtMs =
      conversations.reduce<number | null>((latest, conversation) => {
        const messageTime = latestMessageAtByConversationId.get(conversation.id) ?? null
        return messageTime !== null && (latest === null || messageTime > latest)
          ? messageTime
          : latest
      }, null) ?? getFallbackConversationActivityMs(conversations)
    const drift = detectChatActivityDrift(
      zapiLastMessageAtMs,
      latestMessageAtMs,
      CHAT_DRIFT_THRESHOLD_MS
    )

    if (!drift.isAhead) {
      continue
    }

    stats.findingsCount += 1
    await recordFinding({
      runId,
      account,
      supportAccountId,
      findingType: 'chat_activity_drift',
      severity: drift.driftMs >= CRITICAL_CHAT_DRIFT_MS ? 'critical' : 'warning',
      phone: chat.phone,
      conversationId: conversations[0]?.id ?? null,
      metadata: {
        name: chat.name,
        isGroup: chat.isGroup,
        zapiLastMessageAt: new Date(zapiLastMessageAtMs).toISOString(),
        databaseLastMessageAt: latestMessageAtMs ? new Date(latestMessageAtMs).toISOString() : null,
        driftMinutes: Math.round(drift.driftMs / 60000),
        conversationIds: conversations.map((conversation) => conversation.id),
      },
    })
  }
}

async function runRepairRpcs(): Promise<Record<string, unknown>> {
  const callRpcSafely = async (name: string, args?: Record<string, unknown>) => {
    try {
      return await getDb().rpc(name, args)
    } catch (error) {
      return { data: null, error: { message: truncateError(error) } }
    }
  }

  const [activityRepair, assigneeRepair] = await Promise.all([
    callRpcSafely('repair_open_conversation_activity', { batch_limit: 1000 }),
    callRpcSafely('repair_conversation_assignee_integrity'),
  ])

  return {
    activityRepair: activityRepair.error ? { error: truncateError(activityRepair.error) } : activityRepair.data,
    assigneeRepair: assigneeRepair.error ? { error: truncateError(assigneeRepair.error) } : assigneeRepair.data,
  }
}

async function reconcileAccount(account: ZapiRuntimeAccount): Promise<AccountStats> {
  const supportAccountId = await getSupportAccountId(account.slug)
  const runId = await createRun(account, supportAccountId)
  const stats: AccountStats = {
    supportAccountSlug: account.slug,
    supportAccountId,
    queueSeen: 0,
    queueProcessed: 0,
    queueSkipped: 0,
    queueFailed: 0,
    chatsSeen: 0,
    findingsCount: 0,
  }
  const repairMetadata = await runRepairRpcs()

  try {
    await reconcileQueue(runId, account, supportAccountId, stats)

    if (supportAccountId) {
      await reconcileChats(runId, account, supportAccountId, stats)
    } else {
      stats.findingsCount += 1
      await recordFinding({
        runId,
        account,
        supportAccountId,
        findingType: 'chat_missing_contact',
        severity: 'critical',
        metadata: { reason: 'support_account_id_not_found' },
      })
    }

    await updateRun(runId, {
      status: 'completed',
      queue_seen: stats.queueSeen,
      queue_processed: stats.queueProcessed,
      queue_skipped: stats.queueSkipped,
      queue_failed: stats.queueFailed,
      chats_seen: stats.chatsSeen,
      findings_count: stats.findingsCount,
      metadata: {
        repair: repairMetadata,
      },
      finished_at: new Date().toISOString(),
    })

    await insertHealthRow(account, stats.findingsCount > 0 || stats.queueFailed > 0 ? 'warning' : 'ok', {
      queueSeen: stats.queueSeen,
      queueProcessed: stats.queueProcessed,
      queueSkipped: stats.queueSkipped,
      queueFailed: stats.queueFailed,
      chatsSeen: stats.chatsSeen,
      findingsCount: stats.findingsCount,
    })

    await recordIntegrationAuditEvent({
      action: 'integration.zapi.reconciliation',
      status: stats.findingsCount > 0 || stats.queueFailed > 0 ? 'failure' : 'success',
      entityType: 'zapi_reconciliation_run',
      entityId: runId,
      metadata: {
        supportAccount: account.slug,
        queueSeen: stats.queueSeen,
        queueProcessed: stats.queueProcessed,
        queueSkipped: stats.queueSkipped,
        queueFailed: stats.queueFailed,
        chatsSeen: stats.chatsSeen,
        findingsCount: stats.findingsCount,
      },
    })

    return stats
  } catch (error) {
    await updateRun(runId, {
      status: 'failed',
      last_error: truncateError(error),
      queue_seen: stats.queueSeen,
      queue_processed: stats.queueProcessed,
      queue_skipped: stats.queueSkipped,
      queue_failed: stats.queueFailed,
      chats_seen: stats.chatsSeen,
      findings_count: stats.findingsCount,
      metadata: {
        repair: repairMetadata,
      },
      finished_at: new Date().toISOString(),
    }).catch((updateError) => {
      console.error('[zapi-reconciliation] failed to mark run failed', updateError)
    })

    await insertHealthRow(account, 'down', {
      error: truncateError(error),
      queueSeen: stats.queueSeen,
      chatsSeen: stats.chatsSeen,
    }).catch((healthError) => {
      console.error('[zapi-reconciliation] failed to record health', healthError)
    })

    await recordIntegrationAuditEvent({
      action: 'integration.zapi.reconciliation',
      status: 'failure',
      entityType: 'zapi_reconciliation_run',
      entityId: runId,
      metadata: {
        supportAccount: account.slug,
        error: truncateError(error),
      },
    })

    throw error
  }
}

export async function runZapiReconciliation(): Promise<ZapiReconciliationResult> {
  const startedAt = new Date().toISOString()
  const accounts = getConfiguredZapiAccounts()
  const results: AccountStats[] = []

  for (const account of accounts) {
    results.push(await reconcileAccount(account))
  }

  return {
    accounts: results,
    startedAt,
    finishedAt: new Date().toISOString(),
  }
}
