import { NextResponse } from 'next/server'
import { canViewOperations, resolveAppRole } from '@/lib/auth/roles'
import { buildAutomationHealthSnapshot } from '@/lib/monitoring/system-health'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import type {
  AutomationAuditRow,
  OutboundMessageJobHealthRow,
  SystemHealthRow,
  WebhookEventHealthRow,
} from '@/lib/monitoring/system-health'

export const dynamic = 'force-dynamic'

const HEALTH_WINDOW_HOURS = 24

type HealthQueryResult<T> = {
  data: T[] | null
  error: { message?: string } | null
}

type HealthQuery<T> = PromiseLike<HealthQueryResult<T>> & {
  gte(column: string, value: unknown): HealthQuery<T>
  in(column: string, values: readonly unknown[]): HealthQuery<T>
  order(column: string, options?: { ascending?: boolean }): HealthQuery<T>
  limit(count: number): HealthQuery<T>
}

type HealthSelect<T> = {
  select(columns: string): HealthQuery<T>
}

type HealthClient = {
  from(table: 'system_health'): HealthSelect<SystemHealthRow>
  from(table: 'audit_events'): HealthSelect<AutomationAuditRow>
  from(table: 'webhook_events'): HealthSelect<WebhookEventHealthRow>
  from(table: 'outbound_message_jobs'): HealthSelect<OutboundMessageJobHealthRow>
}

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

async function runHealthQuery<T>(
  label: string,
  query: PromiseLike<HealthQueryResult<T>>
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

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const actorRole = resolveAppRole(profile?.role, user.email)
  if (!canViewOperations(actorRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = createAdminClient() as unknown as HealthClient
  const sinceIso = new Date(Date.now() - HEALTH_WINDOW_HOURS * 60 * 60 * 1000).toISOString()

  const [healthRows, auditRows, webhookRows, outboundRows] = await Promise.all([
    runHealthQuery(
      'system_health',
      admin
        .from('system_health')
        .select('service, status, checked_at, metadata')
        .order('checked_at', { ascending: false })
        .limit(80)
    ),
    runHealthQuery(
      'audit_events',
      admin
        .from('audit_events')
        .select('action, status, created_at, entity_type, entity_id, metadata')
        .in('action', AUTOMATION_AUDIT_ACTIONS)
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(300)
    ),
    runHealthQuery(
      'webhook_events',
      admin
        .from('webhook_events')
        .select('status, event_type, attempts, max_attempts, created_at, updated_at, last_attempt_at, next_attempt_at, last_error')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(300)
    ),
    runHealthQuery(
      'outbound_message_jobs',
      admin
        .from('outbound_message_jobs')
        .select('status, created_at, updated_at, processed_at, next_attempt_at, last_attempt_at, attempts, max_attempts, last_error, message_payload, zapi_endpoint_path')
        .gte('created_at', sinceIso)
        .order('created_at', { ascending: false })
        .limit(300)
    ),
  ])

  const errors = [healthRows.error, auditRows.error, webhookRows.error, outboundRows.error]
    .filter((error): error is string => Boolean(error))
  const snapshot = buildAutomationHealthSnapshot(healthRows.data, {
    auditRows: auditRows.data,
    webhookRows: webhookRows.data,
    outboundRows: outboundRows.data,
    windowHours: HEALTH_WINDOW_HOURS,
    databaseOk: errors.length === 0,
    databaseDetail: errors.join(' | ') || null,
  })

  return NextResponse.json(snapshot, {
    headers: {
      'Cache-Control': 'no-store',
    },
  })
}
