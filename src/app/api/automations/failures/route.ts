import { NextRequest, NextResponse } from 'next/server'
import { canViewOperations, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const FAILURE_WINDOW_HOURS = 72
const DEFAULT_LIMIT = 80
const MAX_LIMIT = 160

const AUTOMATION_AUDIT_ACTIONS = [
  'integration.monday.interaction_run',
  'integration.monday.interaction_reprocess',
  'integration.monday.interaction_check',
  'integration.monday.interaction_reprocess_job',
  'integration.monday.command',
  'integration.monday.webhook',
  'integration.monday.overdue_alert',
  'integration.monday.completion_alert',
  'integration.routing_integrity.audit',
  'integration.webhook.message',
  'integration.webhook.status',
  'integration.webhook.error',
]

type FailureSource = 'audit' | 'webhook' | 'outbound'

type AutomationFailure = {
  id: string
  source: FailureSource
  service: string
  title: string
  status: string
  createdAt: string
  updatedAt: string | null
  entityType: string | null
  entityId: string | null
  detail: string | null
  attempts: number | null
  maxAttempts: number | null
  nextAttemptAt: string | null
  actionHint: string
}

type FailureCounts = {
  total: number
  audit: number
  webhook: number
  outbound: number
  failed: number
  dead: number
}

type AuditFailureRow = {
  id: string
  action: string
  status: string
  created_at: string
  entity_type: string | null
  entity_id: string | null
  metadata: unknown | null
}

type WebhookFailureRow = {
  id: string
  status: string
  event_type: string | null
  attempts: number | null
  max_attempts: number | null
  created_at: string
  updated_at: string | null
  last_attempt_at: string | null
  next_attempt_at: string | null
  last_error: string | null
}

type OutboundFailureRow = {
  id: string
  status: string
  created_at: string
  updated_at: string | null
  processed_at: string | null
  next_attempt_at: string | null
  last_attempt_at: string | null
  attempts: number | null
  max_attempts: number | null
  last_error: string | null
  message_id: string | null
  conversation_id: string | null
  squad_id: string | null
  contact_phone: string | null
  zapi_endpoint_path: string | null
  message_payload: unknown | null
}

type QueryResult<T> = {
  data: T[] | null
  error: { message?: string } | null
}

type FailureQuery<T> = PromiseLike<QueryResult<T>> & {
  eq(column: string, value: unknown): FailureQuery<T>
  gte(column: string, value: unknown): FailureQuery<T>
  in(column: string, values: readonly unknown[]): FailureQuery<T>
  order(column: string, options?: { ascending?: boolean }): FailureQuery<T>
  limit(count: number): FailureQuery<T>
}

type FailureSelect<T> = {
  select(columns: string): FailureQuery<T>
}

type FailureClient = {
  from(table: 'audit_events'): FailureSelect<AuditFailureRow>
  from(table: 'webhook_events'): FailureSelect<WebhookFailureRow>
  from(table: 'outbound_message_jobs'): FailureSelect<OutboundFailureRow>
}

function normalizeLimit(value: string | null): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_LIMIT
  }

  return Math.min(MAX_LIMIT, Math.floor(parsed))
}

function normalizeStatus(status: string | null | undefined): string {
  return (status ?? '').trim().toLowerCase() || 'unknown'
}

function getMetadataObject(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {}
}

function getMetadataText(metadata: unknown, key: string): string | null {
  const value = getMetadataObject(metadata)[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function truncate(value: string | null, maxLength = 190): string | null {
  if (!value) {
    return null
  }

  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}...` : value
}

function getAuditService(action: string): string {
  if (action.startsWith('integration.monday.interaction')) {
    return 'Monday / Interacoes'
  }

  if (action === 'integration.monday.command') {
    return 'Monday / Demandas'
  }

  if (action.startsWith('integration.monday.')) {
    return 'Monday'
  }

  if (action.startsWith('integration.webhook.')) {
    return 'Webhooks WhatsApp'
  }

  if (action === 'integration.routing_integrity.audit') {
    return 'Roteamento / Squads'
  }

  return 'Automacao'
}

function getAuditTitle(row: AuditFailureRow): string {
  if (row.action === 'integration.monday.command') {
    return 'Comando /monday falhou'
  }

  if (row.action === 'integration.monday.interaction_reprocess_job') {
    return 'Reprocessamento de interacoes falhou'
  }

  if (row.action.startsWith('integration.monday.interaction')) {
    return 'Contabilizacao de interacoes falhou'
  }

  if (row.action.startsWith('integration.webhook.')) {
    return 'Webhook registrou falha'
  }

  if (row.action === 'integration.routing_integrity.audit') {
    return 'Auditoria de roteamento apontou problema'
  }

  return row.action
}

function buildAuditDetail(row: AuditFailureRow): string | null {
  const reason = getMetadataText(row.metadata, 'reason') ?? getMetadataText(row.metadata, 'error')
  const groupName = getMetadataText(row.metadata, 'groupName')
  const client = getMetadataText(row.metadata, 'client')
  const personName = getMetadataText(row.metadata, 'personName')

  const parts = [
    reason,
    groupName ? `Grupo: ${groupName}` : null,
    client ? `Cliente: ${client}` : null,
    personName ? `Pessoa: ${personName}` : null,
  ].filter((item): item is string => Boolean(item))

  return truncate(parts.join(' - ') || null)
}

function buildAuditFailure(row: AuditFailureRow): AutomationFailure {
  return {
    id: row.id,
    source: 'audit',
    service: getAuditService(row.action),
    title: getAuditTitle(row),
    status: normalizeStatus(row.status),
    createdAt: row.created_at,
    updatedAt: null,
    entityType: row.entity_type,
    entityId: row.entity_id,
    detail: buildAuditDetail(row),
    attempts: null,
    maxAttempts: null,
    nextAttemptAt: null,
    actionHint: row.action === 'integration.monday.command'
      ? 'Conferir logs do /monday e reenviar o comando se necessario.'
      : 'Conferir saude operacional e usar reprocessamento quando aplicavel.',
  }
}

function buildWebhookFailure(row: WebhookFailureRow): AutomationFailure {
  return {
    id: row.id,
    source: 'webhook',
    service: 'Webhooks WhatsApp',
    title: row.event_type === 'status' ? 'Webhook de status falhou' : 'Webhook de mensagem falhou',
    status: normalizeStatus(row.status),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entityType: 'webhook_event',
    entityId: row.id,
    detail: truncate(row.last_error),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: row.next_attempt_at,
    actionHint: row.status === 'dead'
      ? 'Evento chegou ao limite de tentativas; conferir payload na VPS.'
      : 'A VPS deve tentar novamente quando a fila de webhook rodar.',
  }
}

function getOutboundTitle(row: OutboundFailureRow): string {
  const endpoint = (row.zapi_endpoint_path ?? '').toLowerCase()
  if (endpoint.includes('video')) return 'Envio de video falhou'
  if (endpoint.includes('image')) return 'Envio de imagem falhou'
  if (endpoint.includes('audio')) return 'Envio de audio falhou'
  if (endpoint.includes('document')) return 'Envio de documento falhou'
  return 'Envio WhatsApp falhou'
}

function buildOutboundDetail(row: OutboundFailureRow): string | null {
  const parts = [
    row.last_error,
    row.contact_phone ? `Contato: ${row.contact_phone}` : null,
    row.zapi_endpoint_path ? `Endpoint: ${row.zapi_endpoint_path}` : null,
  ].filter((item): item is string => Boolean(item))

  return truncate(parts.join(' - ') || null)
}

function buildOutboundFailure(row: OutboundFailureRow): AutomationFailure {
  return {
    id: row.id,
    source: 'outbound',
    service: 'Fila de envio',
    title: getOutboundTitle(row),
    status: normalizeStatus(row.status),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.processed_at,
    entityType: 'outbound_message_job',
    entityId: row.message_id ?? row.conversation_id ?? row.id,
    detail: buildOutboundDetail(row),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: row.next_attempt_at,
    actionHint: row.status === 'dead'
      ? 'Abrir Operacoes para avaliar reenvio manual ou corrigir a conversa.'
      : 'A fila automatica deve tentar reenviar no proximo ciclo.',
  }
}

function sortFailures(failures: AutomationFailure[]): AutomationFailure[] {
  return [...failures].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt)
    const rightTime = Date.parse(right.createdAt)
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
  })
}

function countFailures(failures: AutomationFailure[]): FailureCounts {
  return failures.reduce<FailureCounts>(
    (counts, failure) => {
      counts.total += 1
      counts[failure.source] += 1
      if (failure.status === 'dead') {
        counts.dead += 1
      }
      if (failure.status === 'failed' || failure.status === 'failure') {
        counts.failed += 1
      }
      return counts
    },
    {
      total: 0,
      audit: 0,
      webhook: 0,
      outbound: 0,
      failed: 0,
      dead: 0,
    }
  )
}

async function runFailureQuery<T>(
  label: string,
  query: PromiseLike<QueryResult<T>>
): Promise<{ data: T[]; error: string | null }> {
  try {
    const { data, error } = await query
    if (error) {
      return { data: [], error: `${label}: ${error.message ?? 'erro desconhecido'}` }
    }

    return { data: data ?? [], error: null }
  } catch (error) {
    return {
      data: [],
      error: `${label}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

async function resolveAuthorizedRequest() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const actorRole = resolveAppRole(profile?.role, user.email)
  if (!canViewOperations(actorRole)) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }

  return { user, actorRole }
}

export async function GET(request: NextRequest) {
  const auth = await resolveAuthorizedRequest()
  if ('error' in auth) {
    return auth.error
  }

  const limit = normalizeLimit(new URL(request.url).searchParams.get('limit'))
  const sinceIso = new Date(Date.now() - FAILURE_WINDOW_HOURS * 60 * 60 * 1000).toISOString()
  const admin = createAdminClient() as unknown as FailureClient

  const [auditRows, webhookRows, outboundRows] = await Promise.all([
    runFailureQuery(
      'audit_events',
      admin
        .from('audit_events')
        .select('id, action, status, created_at, entity_type, entity_id, metadata')
        .in('action', AUTOMATION_AUDIT_ACTIONS)
        .eq('status', 'failure')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(limit)
    ),
    runFailureQuery(
      'webhook_events',
      admin
        .from('webhook_events')
        .select('id, status, event_type, attempts, max_attempts, created_at, updated_at, last_attempt_at, next_attempt_at, last_error')
        .in('status', ['failed', 'dead'])
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(limit)
    ),
    runFailureQuery(
      'outbound_message_jobs',
      admin
        .from('outbound_message_jobs')
        .select('id, status, created_at, updated_at, processed_at, next_attempt_at, last_attempt_at, attempts, max_attempts, last_error, message_id, conversation_id, squad_id, contact_phone, zapi_endpoint_path, message_payload')
        .in('status', ['failed', 'dead'])
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(limit)
    ),
  ])

  const errors = [auditRows.error, webhookRows.error, outboundRows.error]
    .filter((error): error is string => Boolean(error))
  const failures = sortFailures([
    ...auditRows.data.map(buildAuditFailure),
    ...webhookRows.data.map(buildWebhookFailure),
    ...outboundRows.data.map(buildOutboundFailure),
  ]).slice(0, limit)

  return NextResponse.json(
    {
      ok: errors.length === 0,
      generatedAt: new Date().toISOString(),
      windowHours: FAILURE_WINDOW_HOURS,
      errors,
      counts: countFailures(failures),
      failures,
    },
    {
      status: errors.length === 0 ? 200 : 207,
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  )
}
