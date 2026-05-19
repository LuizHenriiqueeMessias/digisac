import { NextRequest, NextResponse } from 'next/server'
import { canViewOperations, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const LOG_WINDOW_DAYS = 14
const DEFAULT_LIMIT = 40
const MAX_LIMIT = 80

type MondayDemandAuditRow = {
  id: string
  status: string
  created_at: string
  entity_type: string | null
  entity_id: string | null
  actor_name: string | null
  actor_email: string | null
  metadata: unknown | null
}

type MondayDemandLog = {
  id: string
  status: string
  createdAt: string
  entityType: string | null
  entityId: string | null
  actorName: string | null
  actorEmail: string | null
  requesterName: string | null
  groupName: string | null
  client: string | null
  task: string | null
  description: string | null
  dueDate: string | null
  personName: string | null
  level: string | null
  boardId: string | null
  boardName: string | null
  itemId: string | null
  reason: string | null
}

type MondayDemandSummary = {
  total: number
  success: number
  failure: number
  duplicates: number
}

type QueryResult<T> = {
  data: T[] | null
  error: { message?: string } | null
}

type AuditQuery<T> = PromiseLike<QueryResult<T>> & {
  eq(column: string, value: unknown): AuditQuery<T>
  gte(column: string, value: unknown): AuditQuery<T>
  order(column: string, options?: { ascending?: boolean }): AuditQuery<T>
  limit(count: number): AuditQuery<T>
}

type AuditSelect<T> = {
  select(columns: string): AuditQuery<T>
}

type AuditClient = {
  from(table: 'audit_events'): AuditSelect<MondayDemandAuditRow>
}

function normalizeLimit(value: string | null): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_LIMIT
  }

  return Math.min(MAX_LIMIT, Math.floor(parsed))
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

function normalizeStatus(status: string | null | undefined): string {
  return (status ?? '').trim().toLowerCase() || 'unknown'
}

function buildLog(row: MondayDemandAuditRow): MondayDemandLog {
  return {
    id: row.id,
    status: normalizeStatus(row.status),
    createdAt: row.created_at,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    requesterName: getMetadataText(row.metadata, 'requesterName') ?? row.actor_name,
    groupName: getMetadataText(row.metadata, 'groupName'),
    client: getMetadataText(row.metadata, 'client'),
    task: getMetadataText(row.metadata, 'task'),
    description: getMetadataText(row.metadata, 'description'),
    dueDate: getMetadataText(row.metadata, 'dueDate'),
    personName: getMetadataText(row.metadata, 'personName'),
    level: getMetadataText(row.metadata, 'level'),
    boardId: getMetadataText(row.metadata, 'mondayBoardId'),
    boardName: getMetadataText(row.metadata, 'mondayBoardName'),
    itemId: getMetadataText(row.metadata, 'mondayItemId'),
    reason: getMetadataText(row.metadata, 'reason') ?? getMetadataText(row.metadata, 'error'),
  }
}

function buildSummary(logs: MondayDemandLog[]): MondayDemandSummary {
  return logs.reduce<MondayDemandSummary>(
    (summary, log) => {
      summary.total += 1
      if (log.status === 'success') {
        summary.success += 1
      } else if (log.status === 'failure') {
        summary.failure += 1
      }

      if (log.reason === 'duplicate_recent_command') {
        summary.duplicates += 1
      }

      return summary
    },
    {
      total: 0,
      success: 0,
      failure: 0,
      duplicates: 0,
    }
  )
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
  const sinceIso = new Date(Date.now() - LOG_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const admin = createAdminClient() as unknown as AuditClient

  const { data, error } = await admin
    .from('audit_events')
    .select('id, status, created_at, entity_type, entity_id, actor_name, actor_email, metadata')
    .eq('action', 'integration.monday.command')
    .eq('entity_type', 'zapi_message')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    return NextResponse.json(
      { error: error.message ?? 'Nao foi possivel carregar os logs do Monday.' },
      { status: 500 }
    )
  }

  const logs = (data ?? []).map(buildLog)

  return NextResponse.json(
    {
      ok: true,
      generatedAt: new Date().toISOString(),
      windowDays: LOG_WINDOW_DAYS,
      logs,
      summary: buildSummary(logs),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  )
}
