import type { FastifyPluginAsync } from 'fastify'
import type { ZApiMessagePayload, ZApiStatusPayload } from '../types/zapi.js'
import { recordIntegrationAuditEvent } from '../services/integrationAudit.js'
import {
  markWebhookEventSkipped,
  processWebhookEvent,
  recordWebhookEvent,
} from '../services/webhookEventLog.js'
import {
  isKnownZapiToken,
  resolveZapiAccountFromWebhook,
} from '../lib/zapiAccounts.js'
import {
  processMondayRealtimeStatusChange,
  readMondayWebhookSecret,
} from '../services/mondayOverdueAlerts.js'

const FAILED_ZAPI_STATUSES = new Set(['FAILED', 'FAILURE', 'ERROR', 'CANCELED', 'CANCELLED', 'REJECTED'])

type MondayWebhookPayload = {
  challenge?: string
  event?: {
    boardId?: number | string | null
    pulseId?: number | string | null
    value?: {
      label?: {
        text?: string | null
      } | null
    } | null
  } | null
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function getWebhookHeaders(request: { headers: Record<string, unknown> }) {
  return request.headers as Record<string, string | string[] | number | undefined>
}

function getRequestPath(request: { raw: { url?: string } }): string {
  return request.raw.url?.split('?')[0] ?? ''
}

function isMondayWebhookRequest(request: { raw: { url?: string } }): boolean {
  const path = getRequestPath(request)
  return path === '/webhook/monday' || path === '/monday'
}

function readMondayWebhookProvidedSecret(request: {
  query?: unknown
  headers: Record<string, unknown>
}): string | null {
  const querySecret =
    request.query && typeof request.query === 'object' && !Array.isArray(request.query)
      ? (request.query as Record<string, unknown>).secret
      : null

  if (typeof querySecret === 'string' && querySecret.trim()) {
    return querySecret.trim()
  }

  const headerSecret = request.headers['x-monday-webhook-secret']
  if (typeof headerSecret === 'string' && headerSecret.trim()) {
    return headerSecret.trim()
  }

  return null
}

function readMondayWebhookStatusText(payload: MondayWebhookPayload): string | null {
  const labelText = payload.event?.value?.label?.text
  return typeof labelText === 'string' && labelText.trim() ? labelText.trim() : null
}

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  // Pre-handler: validate token header on all routes in this plugin.
  // Z-API sends either 'client-token' (when configured in Security tab)
  // or 'z-api-token' (instance token).
  fastify.addHook('preHandler', async (request, reply) => {
    if (isMondayWebhookRequest(request)) {
      const configuredSecret = readMondayWebhookSecret()
      const providedSecret = readMondayWebhookProvidedSecret(request)

      if (!configuredSecret) {
        return reply.code(503).send({ error: 'Monday webhook not configured' })
      }

      if (providedSecret !== configuredSecret) {
        return reply.code(401).send({ error: 'Unauthorized' })
      }

      return
    }

    const clientToken = request.headers['client-token'] as string | undefined
    const zapiToken = request.headers['z-api-token'] as string | undefined

    const isValid = isKnownZapiToken(clientToken, zapiToken)

    if (!isValid) {
      return reply.code(401).send({ error: 'Unauthorized' })
    }
  })

  fastify.post('/monday', async (request, reply) => {
    const payload = request.body as MondayWebhookPayload

    if (typeof payload?.challenge === 'string' && payload.challenge.trim()) {
      return reply.code(200).send({ challenge: payload.challenge })
    }

    const boardId = payload?.event?.boardId
    const itemId = payload?.event?.pulseId
    const normalizedBoardId =
      typeof boardId === 'string' || typeof boardId === 'number' ? String(boardId) : ''
    const normalizedItemId =
      typeof itemId === 'string' || typeof itemId === 'number' ? String(itemId) : ''

    if (!normalizedBoardId || !normalizedItemId) {
      return reply.code(200).send({ ok: true, skipped: true, reason: 'missing_ids' })
    }

    const result = await processMondayRealtimeStatusChange({
      boardId: normalizedBoardId,
      itemId: normalizedItemId,
      statusText: readMondayWebhookStatusText(payload),
    })

    return reply.code(200).send({
      ok: true,
      processed: result.processed,
      reason: result.reason,
    })
  })

  // POST /webhook/message - receive Z-API inbound message events.
  // No body schema - lets all Z-API fields pass through
  // (image, video, audio, sticker, senderPhoto, etc.).
  fastify.post('/message', async (request, reply) => {
    const payload = request.body as ZApiMessagePayload
    const account = resolveZapiAccountFromWebhook(payload, {
      clientToken: request.headers['client-token'] as string | undefined,
      zapiToken: request.headers['z-api-token'] as string | undefined,
    })
    const payloadPreview = JSON.stringify(payload).slice(0, 300)

    fastify.log.info(
      {
        account: account?.slug ?? null,
        isGroup: payload.isGroup,
        fromMe: payload.fromMe,
        phone: payload.phone,
        messageId: payload.messageId,
        type: payload.type,
        payloadPreview,
      },
      'webhook received'
    )

    const event = await recordWebhookEvent({
      eventType: 'message',
      payload,
      account,
      headers: getWebhookHeaders(request),
    }).catch((err) => {
      fastify.log.error({ err, messageId: payload.messageId }, 'failed to record message webhook')
      return null
    })

    if (!event) {
      return reply.code(503).send({ ok: false, error: 'webhook_event_not_recorded' })
    }

    if (!account) {
      await markWebhookEventSkipped(event.id, 'unknown_zapi_account')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.message',
        status: 'failure',
        entityType: 'zapi_message',
        entityId: payload.messageId ?? null,
        metadata: {
          reason: 'unknown_zapi_account',
          instanceId: payload.instanceId ?? null,
          phone: payload.phone ?? null,
          type: payload.type ?? null,
        },
      })
      return reply.code(200).send({ ok: true, skipped: true, reason: 'unknown_account' })
    }

    // Skip if required fields are missing (malformed webhook).
    if (!payload.messageId || !payload.phone) {
      await markWebhookEventSkipped(event.id, 'missing_required_fields')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.message',
        status: 'failure',
        entityType: 'zapi_message',
        entityId: payload.messageId ?? null,
        metadata: {
          reason: 'missing_required_fields',
          hasMessageId: Boolean(payload.messageId),
          hasPhone: Boolean(payload.phone),
          type: payload.type ?? null,
          isGroup: payload.isGroup ?? null,
          fromMe: payload.fromMe ?? null,
        },
      })
      return reply.code(200).send({ ok: true, skipped: true })
    }

    // Fire and forget after the raw event is safely stored. Failed processing
    // stays in webhook_events and the retry cron will pick it up.
    processWebhookEvent(event.id).catch((err) => {
      fastify.log.error({ err, messageId: payload.messageId }, 'processWebhookMessage failed')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.error',
        status: 'failure',
        entityType: 'zapi_message',
        entityId: payload.messageId,
        metadata: {
          reason: 'message_processing_failed',
          error: getErrorMessage(err),
          phone: payload.phone,
          type: payload.type ?? null,
          isGroup: payload.isGroup ?? null,
          fromMe: payload.fromMe ?? null,
        },
      })
    })
    return reply.code(200).send({ ok: true })
  })

  // POST /webhook/status - receive Z-API delivery status callback events.
  fastify.post('/status', async (request, reply) => {
    const payload = request.body as ZApiStatusPayload
    const account = resolveZapiAccountFromWebhook(payload, {
      clientToken: request.headers['client-token'] as string | undefined,
      zapiToken: request.headers['z-api-token'] as string | undefined,
    })

    fastify.log.info(
      { account: account?.slug ?? null, statusType: payload.type, status: payload.status, ids: payload.ids },
      'status webhook received'
    )

    const event = await recordWebhookEvent({
      eventType: 'status',
      payload,
      account,
      headers: getWebhookHeaders(request),
    }).catch((err) => {
      fastify.log.error({ err, ids: payload.ids }, 'failed to record status webhook')
      return null
    })

    if (!event) {
      return reply.code(503).send({ ok: false, error: 'webhook_event_not_recorded' })
    }

    if (!account) {
      await markWebhookEventSkipped(event.id, 'unknown_zapi_account')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.status',
        status: 'failure',
        entityType: 'zapi_status',
        entityId: payload.ids?.[0] ?? null,
        metadata: {
          reason: 'unknown_zapi_account',
          instanceId: payload.instanceId ?? null,
          status: payload.status ?? null,
        },
      })
      return reply.code(200).send({ ok: true, skipped: true, reason: 'unknown_account' })
    }

    // Only process MessageStatusCallback events.
    if (payload.type !== 'MessageStatusCallback') {
      await markWebhookEventSkipped(event.id, 'ignored_status_type')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.status',
        entityType: 'zapi_status',
        metadata: {
          reason: 'ignored_status_type',
          type: payload.type ?? null,
          status: payload.status ?? null,
          idsCount: Array.isArray(payload.ids) ? payload.ids.length : 0,
        },
      })
      return reply.code(200).send({ ok: true, skipped: true })
    }

    if (FAILED_ZAPI_STATUSES.has(payload.status)) {
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.status',
        status: 'failure',
        entityType: 'zapi_status',
        entityId: payload.ids?.[0] ?? null,
        metadata: {
          reason: 'zapi_delivery_failed',
          status: payload.status,
          ids: payload.ids ?? [],
          phone: payload.phone ?? null,
          isGroup: payload.isGroup ?? null,
        },
      })
    }

    // Fire and forget after durable recording.
    processWebhookEvent(event.id).catch((err) => {
      fastify.log.error({ err }, 'processStatusUpdate failed')
      void recordIntegrationAuditEvent({
        action: 'integration.webhook.error',
        status: 'failure',
        entityType: 'zapi_status',
        entityId: payload.ids?.[0] ?? null,
        metadata: {
          reason: 'status_processing_failed',
          error: getErrorMessage(err),
          status: payload.status,
          ids: payload.ids ?? [],
        },
      })
    })
    return reply.code(200).send({ ok: true })
  })
}
