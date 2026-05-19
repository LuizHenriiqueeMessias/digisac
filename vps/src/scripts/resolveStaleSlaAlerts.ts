import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import type { Database, Json } from '../types/database.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '.env') })
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing Supabase env vars for stale SLA cleanup.')
}

const supabase = createClient<Database>(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
})

type ActiveSlaAlertRow = {
  id: string
  conversation_id: string
  triggered_at: string
  conversations:
    | {
        id: string
        status: string
        squad_id: string
        last_inbound_at: string | null
        last_outbound_at: string | null
      }
    | Array<{
        id: string
        status: string
        squad_id: string
        last_inbound_at: string | null
        last_outbound_at: string | null
      }>
    | null
}

type StaleSlaAlert = {
  id: string
  conversationId: string
  squadId: string
  reason: 'conversation_closed' | 'missing_inbound' | 'outbound_after_alert' | 'answered_after_inbound'
  triggeredAt: string
  lastInboundAt: string | null
  lastOutboundAt: string | null
}

function getConversation(row: ActiveSlaAlertRow) {
  return Array.isArray(row.conversations) ? row.conversations[0] : row.conversations
}

function isAtOrAfter(left: string | null, right: string | null): boolean {
  if (!left || !right) {
    return false
  }

  return new Date(left).getTime() >= new Date(right).getTime()
}

export function getStaleSlaReason(row: ActiveSlaAlertRow): StaleSlaAlert['reason'] | null {
  const conversation = getConversation(row)

  if (!conversation) {
    return 'conversation_closed'
  }

  if (conversation.status !== 'open') {
    return 'conversation_closed'
  }

  if (!conversation.last_inbound_at) {
    return 'missing_inbound'
  }

  if (isAtOrAfter(conversation.last_outbound_at, row.triggered_at)) {
    return 'outbound_after_alert'
  }

  if (isAtOrAfter(conversation.last_outbound_at, conversation.last_inbound_at)) {
    return 'answered_after_inbound'
  }

  return null
}

async function fetchActiveSlaAlerts(): Promise<ActiveSlaAlertRow[]> {
  const { data, error } = await supabase
    .from('sla_alerts')
    .select('id, conversation_id, triggered_at, conversations!inner(id, status, squad_id, last_inbound_at, last_outbound_at)')
    .is('resolved_at', null)
    .limit(5000)

  if (error) {
    throw error
  }

  return (data ?? []) as unknown as ActiveSlaAlertRow[]
}

function findStaleAlerts(rows: ActiveSlaAlertRow[]): StaleSlaAlert[] {
  return rows.reduce<StaleSlaAlert[]>((acc, row) => {
    const conversation = getConversation(row)
    const reason = getStaleSlaReason(row)

    if (reason) {
      acc.push({
        id: row.id,
        conversationId: row.conversation_id,
        squadId: conversation?.squad_id ?? 'unknown',
        reason,
        triggeredAt: row.triggered_at,
        lastInboundAt: conversation?.last_inbound_at ?? null,
        lastOutboundAt: conversation?.last_outbound_at ?? null,
      })
    }

    return acc
  }, [])
}

async function writeAuditEvent(staleAlerts: StaleSlaAlert[], resolvedAt: string): Promise<void> {
  const byReason = staleAlerts.reduce<Record<string, number>>((acc, alert) => {
    acc[alert.reason] = (acc[alert.reason] ?? 0) + 1
    return acc
  }, {})

  const { error } = await supabase.from('audit_events').insert({
    actor_user_id: null,
    actor_email: 'system',
    actor_name: 'Operational maintenance',
    actor_role: 'system',
    action: 'sla.cleanup_stale',
    entity_type: 'sla_alert',
    status: 'success',
    metadata: {
      resolvedAt,
      total: staleAlerts.length,
      byReason,
      sample: staleAlerts.slice(0, 25),
    } satisfies Json,
  })

  if (error) {
    console.error('Failed to write stale SLA cleanup audit event:', error)
  }
}

async function resolveStaleAlerts(staleAlerts: StaleSlaAlert[]): Promise<number> {
  const resolvedAt = new Date().toISOString()
  let resolved = 0
  const chunkSize = 100

  for (let index = 0; index < staleAlerts.length; index += chunkSize) {
    const chunk = staleAlerts.slice(index, index + chunkSize)
    const { data, error } = await supabase
      .from('sla_alerts')
      .update({ resolved_at: resolvedAt })
      .in('id', chunk.map((alert) => alert.id))
      .is('resolved_at', null)
      .select('id')

    if (error) {
      throw error
    }

    resolved += data?.length ?? 0
  }

  if (resolved > 0) {
    await writeAuditEvent(staleAlerts, resolvedAt)
  }

  return resolved
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2))
  const shouldApply = args.has('--apply')
  const activeAlerts = await fetchActiveSlaAlerts()
  const staleAlerts = findStaleAlerts(activeAlerts)

  const summary = {
    mode: shouldApply ? 'apply' : 'dry-run',
    activeAlerts: activeAlerts.length,
    staleAlerts: staleAlerts.length,
    byReason: staleAlerts.reduce<Record<string, number>>((acc, alert) => {
      acc[alert.reason] = (acc[alert.reason] ?? 0) + 1
      return acc
    }, {}),
    sample: staleAlerts.slice(0, 25),
    resolved: 0,
  }

  if (shouldApply && staleAlerts.length > 0) {
    summary.resolved = await resolveStaleAlerts(staleAlerts)
  }

  console.log(JSON.stringify(summary, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
