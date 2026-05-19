import 'server-only'

import type { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'

export type AuditAction =
  | 'message.sent'
  | 'message.retry'
  | 'message.edited'
  | 'message.deleted'
  | 'conversation.transferred'
  | 'group.assignment.updated'
  | 'group.monday_interaction.updated'
  | 'group.monday_interaction.provision'
  | 'group.monday_interaction.removal'
  | 'conversation.cleanup_duplicate'
  | 'conversation.cleanup_empty'
  | 'dashboard.settings.updated'
  | 'dashboard.service_responsibles.updated'
  | 'sla.cleanup_stale'
  | 'automation.reprocess.request'
  | 'automation.reprocess.job.request'
  | 'automation.health_alert_test.request'
  | 'integration.elevater.account_analysis'
  | 'integration.elevater.team_link.updated'
  | 'integration.elevater.team_link.deleted'
  | 'monday.demand_route.updated'
  | 'user.created'
  | 'user.updated'

export type AuditActor = {
  userId: string | null
  email?: string | null
  name?: string | null
  role?: string | null
}

export type AuditRequestContext = {
  requestPath?: string | null
  requestMethod?: string | null
  ipAddress?: string | null
  userAgent?: string | null
}

export type AuditEventInput = {
  actor: AuditActor
  action: AuditAction
  entityType: string
  entityId?: string | null
  conversationId?: string | null
  squadId?: string | null
  targetUserId?: string | null
  status?: 'success' | 'failure'
  metadata?: Record<string, Json | undefined>
  request?: AuditRequestContext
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

export function getAuditRequestContext(request: Request): AuditRequestContext {
  const headers = request.headers
  const forwardedFor = headers?.get?.('x-forwarded-for') ?? null
  const ipAddress = forwardedFor?.split(',')[0]?.trim() || headers?.get?.('x-real-ip') || null
  const requestUrl = typeof request.url === 'string' && request.url.trim()
    ? request.url
    : 'http://localhost/'

  return {
    requestPath: new URL(requestUrl, 'http://localhost').pathname,
    requestMethod: request.method ?? null,
    ipAddress,
    userAgent: headers?.get?.('user-agent') ?? null,
  }
}

export async function writeAuditEvent(
  admin: ReturnType<typeof createAdminClient>,
  event: AuditEventInput
): Promise<boolean> {
  try {
    const table = admin.from('audit_events') as unknown as {
      insert?: (payload: Record<string, unknown>) => PromiseLike<{ error: unknown }>
    }

    if (typeof table.insert !== 'function') {
      return false
    }

    const { error } = await table.insert({
      actor_user_id: normalizeOptionalText(event.actor.userId),
      actor_email: normalizeOptionalText(event.actor.email),
      actor_name: normalizeOptionalText(event.actor.name),
      actor_role: normalizeOptionalText(event.actor.role),
      action: event.action,
      entity_type: event.entityType,
      entity_id: normalizeOptionalText(event.entityId),
      conversation_id: normalizeOptionalText(event.conversationId),
      squad_id: normalizeOptionalText(event.squadId),
      target_user_id: normalizeOptionalText(event.targetUserId),
      status: event.status ?? 'success',
      request_path: normalizeOptionalText(event.request?.requestPath),
      request_method: normalizeOptionalText(event.request?.requestMethod),
      ip_address: normalizeOptionalText(event.request?.ipAddress),
      user_agent: normalizeOptionalText(event.request?.userAgent),
      metadata: sanitizeMetadata(event.metadata),
    })

    if (error) {
      console.error('Failed to write audit event:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Failed to write audit event:', error)
    return false
  }
}
