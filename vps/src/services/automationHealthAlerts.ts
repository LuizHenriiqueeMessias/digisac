import { supabaseAdmin } from '../lib/supabase.js'
import {
  fetchZapiWithClientTokenFallback,
  getConfiguredZapiAccounts,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiRuntimeAccount,
} from '../lib/zapiAccounts.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'

type HealthSeverity = 'ok' | 'warning' | 'down'

type SystemHealthRow = {
  service: string
  status: string
  checked_at: string
  metadata: unknown | null
}

type AuditRow = {
  action: string
  status: string
  created_at: string
  entity_id: string | null
  metadata: unknown | null
}

type WebhookEventRow = {
  status: string
  event_type: string | null
  attempts: number | null
  max_attempts: number | null
  created_at: string
  updated_at: string | null
  last_attempt_at: string | null
  last_error: string | null
}

type OutboundJobRow = {
  status: string
  created_at: string
  updated_at: string | null
  processed_at: string | null
  last_attempt_at: string | null
  attempts: number | null
  max_attempts: number | null
  last_error: string | null
  message_payload: unknown | null
  zapi_endpoint_path: string | null
}

type GroupContactRow = {
  name: string | null
  phone: string
}

export type AutomationHealthFinding = {
  service: string
  label: string
  severity: Exclude<HealthSeverity, 'ok'>
  detail: string
  checkedAt: string | null
  fingerprint: string
}

export type AutomationHealthAlertResult = {
  enabled: boolean
  test: boolean
  destinationName: string | null
  destinationPhone: string | null
  findings: AutomationHealthFinding[]
  sent: boolean
  skippedReason: string | null
}

type AlertDestination = {
  name: string
  phone: string
  account: ZapiRuntimeAccount
}

const ALERT_AUDIT_ACTION = 'integration.automation.health_alert'
const DEFAULT_ALERT_GROUP_NAME = 'ELEVATE ECOM | ADSCALE -> Todo Mundo'
const DEFAULT_ALERT_CRON = '*/15 * * * *'
const DEFAULT_WINDOW_HOURS = 24
const DEFAULT_REPEAT_MINUTES = 12 * 60
const ZAPI_STALE_AFTER_MINUTES = 45
const PROCESSING_STALE_AFTER_MINUTES = 10
const QUEUE_STALE_AFTER_MINUTES = 15
const INTERACTION_EXPECTED_AFTER_MINUTES = 8 * 60 + 30
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'

const CONNECTED_STATUSES = new Set(['connected', 'ok', 'ready', 'healthy', 'online'])
const DISCONNECTED_STATUSES = new Set(['disconnected', 'down', 'error', 'failed', 'offline'])
const TOUCH_WEEKDAYS = new Set([1, 3, 5])

const MONDAY_INTERACTION_ACTIONS = [
  'integration.monday.interaction_run',
  'integration.monday.interaction_reprocess',
  'integration.monday.interaction_check',
  'integration.monday.interaction_reprocess_job',
]

const MONDAY_DEMAND_ACTIONS = [
  'integration.monday.command',
  'integration.monday.webhook',
  'integration.monday.overdue_alert',
  'integration.monday.completion_alert',
]

const GROUP_ROUTING_INTEGRITY_ACTIONS = [
  'integration.routing_integrity.audit',
]

export function getAutomationHealthAlertCronExpression(): string {
  return process.env.AUTOMATION_HEALTH_ALERT_CRON?.trim() || DEFAULT_ALERT_CRON
}

export function isAutomationHealthAlertsEnabled(): boolean {
  const value = process.env.ENABLE_AUTOMATION_HEALTH_ALERTS?.trim().toLowerCase()
  if (!value) {
    return true
  }

  return ['1', 'true', 'yes', 'on'].includes(value)
}

function readIntegerEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, Math.trunc(parsed)))
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeStatus(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function getAgeMinutes(value: string | null | undefined, now: Date): number | null {
  if (!value) {
    return null
  }

  const time = Date.parse(value)
  if (!Number.isFinite(time)) {
    return null
  }

  return Math.max(0, Math.floor((now.getTime() - time) / 60000))
}

function getObjectMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function getMetadataText(value: unknown, key: string): string | null {
  const field = getObjectMetadata(value)[key]
  return typeof field === 'string' && field.trim() ? field.trim() : null
}

function getMetadataNumber(value: unknown, key: string): number | null {
  const field = getObjectMetadata(value)[key]
  return typeof field === 'number' && Number.isFinite(field) ? field : null
}

function getSeverityRank(severity: HealthSeverity): number {
  if (severity === 'down') return 2
  if (severity === 'warning') return 1
  return 0
}

function getMinimumAlertSeverity(): Exclude<HealthSeverity, 'ok'> {
  return normalizeStatus(process.env.AUTOMATION_HEALTH_ALERT_MIN_SEVERITY) === 'down'
    ? 'down'
    : 'warning'
}

function shouldAlertSeverity(severity: HealthSeverity): severity is Exclude<HealthSeverity, 'ok'> {
  return getSeverityRank(severity) >= getSeverityRank(getMinimumAlertSeverity())
}

function sortByCreatedAt<T extends { created_at: string }>(rows: T[]): T[] {
  return [...rows].sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
}

function sortSystemHealthRows(rows: SystemHealthRow[]): SystemHealthRow[] {
  return [...rows].sort((left, right) => Date.parse(right.checked_at) - Date.parse(left.checked_at))
}

function getLatestAudit(rows: AuditRow[], actions: string[]): AuditRow | null {
  const actionSet = new Set(actions)
  return sortByCreatedAt(rows).find((row) => actionSet.has(row.action)) ?? null
}

function countByStatus<T extends { status: string }>(rows: T[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const status = normalizeStatus(row.status) || 'unknown'
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

function getSaoPauloDateKey(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SAO_PAULO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

function getSaoPauloMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SAO_PAULO_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    hour12: false,
  }).formatToParts(now)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0') % 24
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return hour * 60 + minute
}

function getSaoPauloWeekday(now: Date): number {
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: SAO_PAULO_TIME_ZONE,
    weekday: 'short',
  }).format(now)
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(label)
}

function formatSaoPauloTimestamp(now: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: SAO_PAULO_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now)
}

function isBeforeStartDate(dateKey: string): boolean {
  const startDate = process.env.MONDAY_INTERACTION_START_DATE?.trim()
  return Boolean(startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && dateKey < startDate)
}

function makeFinding(params: {
  service: string
  label: string
  severity: HealthSeverity
  detail: string
  checkedAt: string | null
}): AutomationHealthFinding | null {
  if (!shouldAlertSeverity(params.severity)) {
    return null
  }

  return {
    service: params.service,
    label: params.label,
    severity: params.severity,
    detail: params.detail,
    checkedAt: params.checkedAt,
    fingerprint: `automation_health:${params.service}:${params.severity}`,
  }
}

async function fetchHealthRows<T>(query: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await query
  if (error) {
    throw error
  }

  return data ?? []
}

async function fetchAutomationHealthInputs(now: Date): Promise<{
  systemRows: SystemHealthRow[]
  auditRows: AuditRow[]
  webhookRows: WebhookEventRow[]
  outboundRows: OutboundJobRow[]
}> {
  const sinceIso = new Date(
    now.getTime() - readIntegerEnv('AUTOMATION_HEALTH_ALERT_WINDOW_HOURS', DEFAULT_WINDOW_HOURS, 1, 168) * 60 * 60 * 1000
  ).toISOString()
  const db = supabaseAdmin as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        in: (column: string, values: string[]) => unknown
        gte: (column: string, value: string) => unknown
        order: (column: string, options?: { ascending?: boolean }) => unknown
        limit: (count: number) => unknown
      }
    }
  }

  const systemQuery = db
    .from('system_health')
    .select('service, status, checked_at, metadata')
    .order('checked_at', { ascending: false }) as {
      limit: (count: number) => PromiseLike<{ data: SystemHealthRow[] | null; error: unknown }>
    }

  const auditQuery = db
    .from('audit_events')
    .select('action, status, created_at, entity_id, metadata')
    .in('action', [
      ...MONDAY_INTERACTION_ACTIONS,
      ...MONDAY_DEMAND_ACTIONS,
      ...GROUP_ROUTING_INTEGRITY_ACTIONS,
      'integration.webhook.message',
      'integration.webhook.status',
      'integration.webhook.error',
    ]) as {
      gte: (column: string, value: string) => {
        order: (column: string, options?: { ascending?: boolean }) => {
          limit: (count: number) => PromiseLike<{ data: AuditRow[] | null; error: unknown }>
        }
      }
    }

  const webhookQuery = db
    .from('webhook_events')
    .select('status, event_type, attempts, max_attempts, created_at, updated_at, last_attempt_at, last_error')
    .gte('created_at', sinceIso) as {
      order: (column: string, options?: { ascending?: boolean }) => {
        limit: (count: number) => PromiseLike<{ data: WebhookEventRow[] | null; error: unknown }>
      }
    }

  const outboundQuery = db
    .from('outbound_message_jobs')
    .select('status, created_at, updated_at, processed_at, last_attempt_at, attempts, max_attempts, last_error, message_payload, zapi_endpoint_path')
    .gte('created_at', sinceIso) as {
      order: (column: string, options?: { ascending?: boolean }) => {
        limit: (count: number) => PromiseLike<{ data: OutboundJobRow[] | null; error: unknown }>
      }
    }

  const [systemRows, auditRows, webhookRows, outboundRows] = await Promise.all([
    fetchHealthRows(systemQuery.limit(120)),
    fetchHealthRows(auditQuery.gte('created_at', sinceIso).order('created_at', { ascending: false }).limit(400)),
    fetchHealthRows(webhookQuery.order('created_at', { ascending: false }).limit(400)),
    fetchHealthRows(outboundQuery.order('created_at', { ascending: false }).limit(400)),
  ])

  return { systemRows, auditRows, webhookRows, outboundRows }
}

function buildZapiFindings(rows: SystemHealthRow[], now: Date): AutomationHealthFinding[] {
  const latestByService = new Map<string, SystemHealthRow>()
  for (const row of sortSystemHealthRows(rows)) {
    if ((row.service === 'zapi' || /^zapi:[^:]+$/.test(row.service)) && !latestByService.has(row.service)) {
      latestByService.set(row.service, row)
    }
  }

  if (latestByService.size === 0) {
    const finding = makeFinding({
      service: 'zapi',
      label: 'WhatsApp / Z-API',
      severity: 'warning',
      detail: 'A VPS ainda nao registrou leitura de saude da Z-API.',
      checkedAt: null,
    })
    return finding ? [finding] : []
  }

  const failingAccounts: string[] = []
  const warningAccounts: string[] = []
  let latestCheckedAt: string | null = null

  for (const row of latestByService.values()) {
    latestCheckedAt = !latestCheckedAt || Date.parse(row.checked_at) > Date.parse(latestCheckedAt)
      ? row.checked_at
      : latestCheckedAt
    const age = getAgeMinutes(row.checked_at, now)
    const metadata = getObjectMetadata(row.metadata)
    const label = typeof metadata.accountName === 'string' && metadata.accountName.trim()
      ? metadata.accountName.trim()
      : row.service.replace(/^zapi:/, '') || 'Principal'
    const status = normalizeStatus(row.status)

    if (DISCONNECTED_STATUSES.has(status) || metadata.connected === false || metadata.smartphoneConnected === false) {
      failingAccounts.push(label)
    } else if (!CONNECTED_STATUSES.has(status) || age === null || age > ZAPI_STALE_AFTER_MINUTES) {
      warningAccounts.push(label)
    }
  }

  if (failingAccounts.length > 0) {
    const finding = makeFinding({
      service: 'zapi',
      label: 'WhatsApp / Z-API',
      severity: 'down',
      detail: `Contas com falha: ${failingAccounts.join(', ')}.`,
      checkedAt: latestCheckedAt,
    })
    return finding ? [finding] : []
  }

  if (warningAccounts.length > 0) {
    const finding = makeFinding({
      service: 'zapi',
      label: 'WhatsApp / Z-API',
      severity: 'warning',
      detail: `Contas com atencao: ${warningAccounts.join(', ')}.`,
      checkedAt: latestCheckedAt,
    })
    return finding ? [finding] : []
  }

  return []
}

function buildMondayInteractionFinding(rows: AuditRow[], now: Date): AutomationHealthFinding[] {
  const latestRun = getLatestAudit(rows, ['integration.monday.interaction_run'])
  const latestAny = getLatestAudit(rows, MONDAY_INTERACTION_ACTIONS)
  const todayKey = getSaoPauloDateKey(now)
  const expectedToday =
    TOUCH_WEEKDAYS.has(getSaoPauloWeekday(now)) &&
    getSaoPauloMinutes(now) >= INTERACTION_EXPECTED_AFTER_MINUTES &&
    !isBeforeStartDate(todayKey)

  if (latestRun && normalizeStatus(latestRun.status) === 'failure') {
    const failures = getMetadataNumber(latestRun.metadata, 'failures') ?? 0
    const finding = makeFinding({
      service: 'monday_interactions',
      label: 'Monday / Interacoes',
      severity: 'down',
      detail: `Ultima rotina registrou ${failures} falha(s).`,
      checkedAt: latestRun.created_at,
    })
    return finding ? [finding] : []
  }

  const latestRunDateKey = latestRun ? getMetadataText(latestRun.metadata, 'dateKey') : null
  if (expectedToday && latestRunDateKey !== todayKey) {
    const finding = makeFinding({
      service: 'monday_interactions',
      label: 'Monday / Interacoes',
      severity: 'warning',
      detail: `Rotina de interacoes ainda nao rodou para ${todayKey}.`,
      checkedAt: latestRun?.created_at ?? null,
    })
    return finding ? [finding] : []
  }

  if (latestAny && normalizeStatus(latestAny.status) === 'failure') {
    const reason = getMetadataText(latestAny.metadata, 'reason')
    const finding = makeFinding({
      service: 'monday_interactions',
      label: 'Monday / Interacoes',
      severity: 'warning',
      detail: `Ultimo registro de interacao falhou${reason ? `: ${reason}` : '.'}`,
      checkedAt: latestAny.created_at,
    })
    return finding ? [finding] : []
  }

  return []
}

function buildMondayDemandFinding(rows: AuditRow[]): AutomationHealthFinding[] {
  const latest = getLatestAudit(rows, MONDAY_DEMAND_ACTIONS)
  if (!latest || normalizeStatus(latest.status) !== 'failure') {
    return []
  }

  const reason = getMetadataText(latest.metadata, 'reason')
  const client = getMetadataText(latest.metadata, 'client')
  const finding = makeFinding({
    service: 'monday_demands',
    label: 'Monday / Demandas',
    severity: 'warning',
    detail: `Ultima demanda falhou${client ? ` para ${client}` : ''}${reason ? `: ${reason}` : '.'}`,
    checkedAt: latest.created_at,
  })
  return finding ? [finding] : []
}

function buildGroupRoutingIntegrityFinding(rows: AuditRow[]): AutomationHealthFinding[] {
  const latest = getLatestAudit(rows, GROUP_ROUTING_INTEGRITY_ACTIONS)
  if (!latest || normalizeStatus(latest.status) !== 'failure') {
    return []
  }

  const issueCount = getMetadataNumber(latest.metadata, 'issueCount') ?? 0
  const groupWithoutSquad = getMetadataNumber(latest.metadata, 'groupWithoutSquad') ?? 0
  const shopeeOutsideJaguar = getMetadataNumber(latest.metadata, 'shopeeOutsideJaguar') ?? 0
  const tiktokOutsideFox = getMetadataNumber(latest.metadata, 'tiktokOutsideFox') ?? 0
  const adscaleOutsideAdscale = getMetadataNumber(latest.metadata, 'adscaleOutsideAdscale') ?? 0
  const meliInsideShopeeOrFox = getMetadataNumber(latest.metadata, 'meliInsideShopeeOrFox') ?? 0
  const squadWithoutSupervisor = getMetadataNumber(latest.metadata, 'squadWithoutSupervisor') ?? 0
  const criticalIssueCount =
    shopeeOutsideJaguar +
    tiktokOutsideFox +
    adscaleOutsideAdscale +
    meliInsideShopeeOrFox +
    squadWithoutSupervisor

  if (criticalIssueCount === 0) {
    return []
  }

  const detail = [
    `${criticalIssueCount} problema(s) critico(s) de roteamento`,
    `${shopeeOutsideJaguar} Shopee fora da Jaguar`,
    `${tiktokOutsideFox} TikTok fora da Fox`,
    `${adscaleOutsideAdscale} ADSCALE fora do ADSCALE`,
    `${meliInsideShopeeOrFox} Mercado Livre/Meli em Jaguar ou Fox`,
    `${squadWithoutSupervisor} squad(s) sem supervisor`,
    `${groupWithoutSquad} grupo(s) sem squad no painel`,
    `${issueCount} pendencia(s) total(is)`,
  ].join(', ')

  const finding = makeFinding({
    service: 'routing_integrity',
    label: 'Roteamento / Squads',
    severity: 'warning',
    detail: `${detail}.`,
    checkedAt: latest.created_at,
  })

  return finding ? [finding] : []
}

function isProcessingStale(row: { status: string; last_attempt_at?: string | null; updated_at?: string | null; created_at: string }, now: Date): boolean {
  const status = normalizeStatus(row.status)
  if (status !== 'processing' && status !== 'queued' && status !== 'received') {
    return false
  }

  const threshold = status === 'queued' || status === 'received'
    ? QUEUE_STALE_AFTER_MINUTES
    : PROCESSING_STALE_AFTER_MINUTES
  const age = getAgeMinutes(row.last_attempt_at ?? row.updated_at ?? row.created_at, now)
  return age === null || age > threshold
}

function buildWebhookFinding(rows: WebhookEventRow[], now: Date): AutomationHealthFinding[] {
  const counts = countByStatus(rows)
  const dead = counts.dead ?? 0
  const failed = counts.failed ?? 0
  const received = counts.received ?? 0
  const processing = counts.processing ?? 0
  const stale = rows.filter((row) => isProcessingStale(row, now)).length
  const latest = sortByCreatedAt(rows)[0] ?? null

  if (dead > 0) {
    const finding = makeFinding({
      service: 'webhook_inbox',
      label: 'Webhooks WhatsApp',
      severity: 'down',
      detail: `${dead} webhook(s) chegaram ao limite de retentativas.`,
      checkedAt: latest?.created_at ?? null,
    })
    return finding ? [finding] : []
  }

  if (failed > 0 || stale > 0) {
    const finding = makeFinding({
      service: 'webhook_inbox',
      label: 'Webhooks WhatsApp',
      severity: 'warning',
      detail: `${failed} falha(s), ${stale} preso(s), ${received + processing} pendente(s).`,
      checkedAt: latest?.created_at ?? null,
    })
    return finding ? [finding] : []
  }

  return []
}

function getMediaType(row: OutboundJobRow): string | null {
  const payload = getObjectMetadata(row.message_payload)
  const mediaType = typeof payload.media_type === 'string' ? payload.media_type.trim() : ''
  if (mediaType) return mediaType

  const endpoint = (row.zapi_endpoint_path ?? '').toLowerCase()
  if (endpoint.includes('image')) return 'image'
  if (endpoint.includes('video')) return 'video'
  if (endpoint.includes('audio')) return 'audio'
  if (endpoint.includes('document')) return 'document'
  return null
}

function buildOutboundFinding(rows: OutboundJobRow[], now: Date, onlyMedia: boolean): AutomationHealthFinding[] {
  const scopedRows = onlyMedia ? rows.filter((row) => Boolean(getMediaType(row))) : rows
  const counts = countByStatus(scopedRows)
  const dead = counts.dead ?? 0
  const failed = counts.failed ?? 0
  const queued = counts.queued ?? 0
  const processing = counts.processing ?? 0
  const stale = scopedRows.filter((row) => isProcessingStale(row, now)).length
  const latest = sortByCreatedAt(scopedRows)[0] ?? null
  const service = onlyMedia ? 'media_delivery' : 'outbound_queue'
  const label = onlyMedia ? 'Midias' : 'Fila de envio'

  if (dead > 0) {
    const finding = makeFinding({
      service,
      label,
      severity: 'down',
      detail: `${dead} item(ns) chegaram ao limite de retentativas.`,
      checkedAt: latest?.created_at ?? null,
    })
    return finding ? [finding] : []
  }

  if (failed > 0 || stale > 0) {
    const finding = makeFinding({
      service,
      label,
      severity: 'warning',
      detail: `${failed} falha(s), ${stale} atrasado(s), ${queued + processing} pendente(s).`,
      checkedAt: latest?.created_at ?? null,
    })
    return finding ? [finding] : []
  }

  return []
}

export async function buildAutomationHealthFindings(now = new Date()): Promise<AutomationHealthFinding[]> {
  const inputs = await fetchAutomationHealthInputs(now)
  return [
    ...buildZapiFindings(inputs.systemRows, now),
    ...buildMondayInteractionFinding(inputs.auditRows, now),
    ...buildMondayDemandFinding(inputs.auditRows),
    ...buildGroupRoutingIntegrityFinding(inputs.auditRows),
    ...buildWebhookFinding(inputs.webhookRows, now),
    ...buildOutboundFinding(inputs.outboundRows, now, false),
    ...buildOutboundFinding(inputs.outboundRows, now, true),
  ]
}

function resolveAlertAccount(): ZapiRuntimeAccount | null {
  const accountSlug = normalizeText(process.env.AUTOMATION_HEALTH_ALERT_SUPPORT_ACCOUNT ?? 'elevax')
  const accounts = getConfiguredZapiAccounts()
  return accounts.find((account) => normalizeText(account.slug) === accountSlug) ?? accounts[0] ?? null
}

async function resolveAlertDestination(): Promise<AlertDestination | null> {
  const account = resolveAlertAccount()
  if (!account) {
    return null
  }

  const phone = process.env.AUTOMATION_HEALTH_ALERT_GROUP_PHONE?.trim()
  if (phone) {
    return {
      name: process.env.AUTOMATION_HEALTH_ALERT_GROUP_NAME?.trim() || DEFAULT_ALERT_GROUP_NAME,
      phone,
      account,
    }
  }

  const groupName = process.env.AUTOMATION_HEALTH_ALERT_GROUP_NAME?.trim() || DEFAULT_ALERT_GROUP_NAME
  const targetName = normalizeText(groupName)
  const db = supabaseAdmin as unknown as {
    from: (table: 'contacts') => {
      select: (columns: string) => {
        or: (filters: string) => {
          limit: (count: number) => PromiseLike<{ data: GroupContactRow[] | null; error: unknown }>
        }
      }
    }
  }
  const { data, error } = await db
    .from('contacts')
    .select('name, phone')
    .or('phone.like.%-group,phone.like.%@g.us')
    .limit(1500)

  if (error) {
    throw error
  }

  const match = (data ?? []).find((contact) => normalizeText(contact.name) === targetName)
  if (!match) {
    return null
  }

  return {
    name: match.name ?? groupName,
    phone: match.phone,
    account,
  }
}

async function getRecentlyAlertedFingerprints(fingerprints: string[], now: Date): Promise<Set<string>> {
  if (fingerprints.length === 0) {
    return new Set()
  }

  const repeatMinutes = readIntegerEnv(
    'AUTOMATION_HEALTH_ALERT_REPEAT_MINUTES',
    DEFAULT_REPEAT_MINUTES,
    15,
    24 * 60
  )
  const sinceIso = new Date(now.getTime() - repeatMinutes * 60 * 1000).toISOString()
  const db = supabaseAdmin as unknown as {
    from: (table: 'audit_events') => {
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            gte: (column: string, value: string) => {
              in: (column: string, values: string[]) => PromiseLike<{ data: Array<{ entity_id: string | null }> | null; error: unknown }>
            }
          }
        }
      }
    }
  }
  const { data, error } = await db
    .from('audit_events')
    .select('entity_id')
    .eq('action', ALERT_AUDIT_ACTION)
    .eq('status', 'success')
    .gte('created_at', sinceIso)
    .in('entity_id', fingerprints)

  if (error) {
    throw error
  }

  return new Set((data ?? []).map((row) => row.entity_id).filter((value): value is string => Boolean(value)))
}

function buildAlertMessage(params: {
  findings: AutomationHealthFinding[]
  destination: AlertDestination
  now: Date
  test: boolean
}): string {
  const hasDown = params.findings.some((finding) => finding.severity === 'down')
  const statusLabel = hasDown ? 'FALHA' : 'ATENCAO'
  const lines = [
    params.test ? 'Elevax - teste de alerta operacional' : 'Elevax - alerta operacional',
    '',
    `Status: ${params.findings.length > 0 ? statusLabel : 'OK'}`,
    `Horario: ${formatSaoPauloTimestamp(params.now)}`,
    `Destino: ${params.destination.name}`,
    '',
  ]

  if (params.findings.length === 0) {
    lines.push('Nenhuma falha critica detectada agora.')
  } else {
    lines.push('Servicos:')
    for (const finding of params.findings.slice(0, 6)) {
      lines.push(`- ${finding.label}: ${finding.severity === 'down' ? 'Falha' : 'Atencao'}`)
      lines.push(`  ${finding.detail}`)
    }

    if (params.findings.length > 6) {
      lines.push(`- Mais ${params.findings.length - 6} alerta(s) no painel.`)
    }
  }

  lines.push('', 'Verifique em Configuracoes > Saude operacional.')
  return lines.join('\n')
}

async function sendAlertMessage(destination: AlertDestination, message: string): Promise<void> {
  const response = await fetchZapiWithClientTokenFallback(`${getZapiBaseUrl(destination.account)}/send-text`, {
    method: 'POST',
    headers: {
      ...getZapiHeaders(destination.account),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      phone: destination.phone,
      message,
    }),
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Z-API retornou HTTP ${response.status}${body ? `: ${body.slice(0, 300)}` : ''}`)
  }
}

async function recordAlertAudits(params: {
  findings: AutomationHealthFinding[]
  destination: AlertDestination
  test: boolean
  status: 'success' | 'failure'
  reason?: string
}): Promise<void> {
  const findings = params.findings.length > 0
    ? params.findings
    : [{
        service: 'automation_health_test',
        label: 'Teste de alerta',
        severity: 'warning' as const,
        detail: 'Teste manual enviado.',
        checkedAt: new Date().toISOString(),
        fingerprint: 'automation_health:test',
      }]

  await Promise.all(findings.map((finding) =>
    recordIntegrationAuditEvent({
      action: ALERT_AUDIT_ACTION,
      status: params.status,
      entityType: 'automation_health_alert',
      entityId: params.test ? `${finding.fingerprint}:test` : finding.fingerprint,
      metadata: {
        test: params.test,
        service: finding.service,
        label: finding.label,
        severity: finding.severity,
        detail: finding.detail,
        destinationName: params.destination.name,
        destinationPhone: params.destination.phone,
        reason: params.reason,
      },
    })
  ))
}

export async function processAutomationHealthAlerts(options: {
  test?: boolean
  now?: Date
} = {}): Promise<AutomationHealthAlertResult> {
  const now = options.now ?? new Date()
  const enabled = isAutomationHealthAlertsEnabled()
  const test = options.test === true

  if (!enabled && !test) {
    return {
      enabled,
      test,
      destinationName: null,
      destinationPhone: null,
      findings: [],
      sent: false,
      skippedReason: 'disabled',
    }
  }

  const [destination, findings] = await Promise.all([
    resolveAlertDestination(),
    buildAutomationHealthFindings(now),
  ])

  if (!destination) {
    return {
      enabled,
      test,
      destinationName: null,
      destinationPhone: null,
      findings,
      sent: false,
      skippedReason: 'destination_not_found',
    }
  }

  const fingerprints = findings.map((finding) => finding.fingerprint)
  const recentlyAlerted = test ? new Set<string>() : await getRecentlyAlertedFingerprints(fingerprints, now)
  const findingsToSend = test
    ? findings
    : findings.filter((finding) => !recentlyAlerted.has(finding.fingerprint))

  if (!test && findingsToSend.length === 0) {
    return {
      enabled,
      test,
      destinationName: destination.name,
      destinationPhone: destination.phone,
      findings,
      sent: false,
      skippedReason: findings.length === 0 ? 'no_findings' : 'recently_alerted',
    }
  }

  const message = buildAlertMessage({
    findings: findingsToSend,
    destination,
    now,
    test,
  })

  try {
    await sendAlertMessage(destination, message)
    await recordAlertAudits({
      findings: findingsToSend,
      destination,
      test,
      status: 'success',
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    await recordAlertAudits({
      findings: findingsToSend,
      destination,
      test,
      status: 'failure',
      reason,
    })
    throw error
  }

  return {
    enabled,
    test,
    destinationName: destination.name,
    destinationPhone: destination.phone,
    findings,
    sent: true,
    skippedReason: null,
  }
}

export const automationHealthAlertInternals = {
  buildGroupRoutingIntegrityFinding,
}
