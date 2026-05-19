import { supabaseAdmin } from '../lib/supabase.js'
import type { Json } from '../types/database.js'

export type IntegrationAuditAction =
  | 'integration.webhook.message'
  | 'integration.webhook.status'
  | 'integration.webhook.error'
  | 'integration.outbound.retry'
  | 'integration.zapi.reconciliation'
  | 'integration.automation.health_alert'
  | 'integration.monday.command'
  | 'integration.monday.webhook'
  | 'integration.monday.overdue_alert'
  | 'integration.monday.completion_alert'
  | 'integration.monday.interaction_check'
  | 'integration.monday.interaction_run'
  | 'integration.monday.interaction_provision'
  | 'integration.monday.interaction_deprovision'
  | 'integration.monday.interaction_reprocess'
  | 'integration.monday.interaction_reprocess_job'
  | 'integration.routing_integrity.audit'

export type IntegrationAuditInput = {
  action: IntegrationAuditAction
  status?: 'success' | 'failure'
  entityType?: string
  entityId?: string | null
  conversationId?: string | null
  squadId?: string | null
  metadata?: Record<string, Json | undefined>
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function sanitizeMetadata(metadata: Record<string, Json | undefined> | undefined): Record<string, Json> {
  const sanitized: Record<string, Json> = {}

  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (value !== undefined) {
      sanitized[key] = value
    }
  }

  return sanitized
}

export async function recordIntegrationAuditEvent(event: IntegrationAuditInput): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin
      .from('audit_events')
      .insert({
        actor_name: 'digisac-webhook',
        actor_role: 'system',
        action: event.action,
        entity_type: event.entityType ?? 'integration',
        entity_id: normalizeOptionalText(event.entityId),
        conversation_id: normalizeOptionalText(event.conversationId),
        squad_id: normalizeOptionalText(event.squadId),
        status: event.status ?? 'success',
        metadata: sanitizeMetadata(event.metadata),
      })

    if (error) {
      console.error('Failed to record integration audit event:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Failed to record integration audit event:', error)
    return false
  }
}
