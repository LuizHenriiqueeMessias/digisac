import { createHash } from 'node:crypto'
import type { ZApiMessagePayload, ZApiStatusPayload } from '../types/zapi.js'

export type WebhookEventType = 'message' | 'status'

type HeaderValue = string | string[] | number | undefined

function getPayloadHash(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(payload) || '')
    .digest('hex')
    .slice(0, 32)
}

function normalizeHeaderValue(value: HeaderValue): string | null {
  if (Array.isArray(value)) {
    return value.join(', ').slice(0, 500)
  }

  if (typeof value === 'number') {
    return String(value)
  }

  return value?.trim().slice(0, 500) || null
}

export function sanitizeWebhookHeaders(
  headers: Record<string, HeaderValue>
): Record<string, unknown> {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  )

  return {
    content_type: normalizeHeaderValue(normalizedHeaders.get('content-type')),
    user_agent: normalizeHeaderValue(normalizedHeaders.get('user-agent')),
    x_forwarded_for: normalizeHeaderValue(normalizedHeaders.get('x-forwarded-for')),
    x_real_ip: normalizeHeaderValue(normalizedHeaders.get('x-real-ip')),
    cf_connecting_ip: normalizeHeaderValue(normalizedHeaders.get('cf-connecting-ip')),
    has_client_token: Boolean(normalizedHeaders.get('client-token')),
    has_zapi_token: Boolean(normalizedHeaders.get('z-api-token')),
  }
}

function getMessageExternalId(payload: ZApiMessagePayload): string | null {
  return payload.messageId?.trim() || null
}

function getMessageCallbackType(payload: ZApiMessagePayload): string {
  return payload.type?.trim() || 'unknown'
}

function getStatusExternalId(payload: ZApiStatusPayload): string | null {
  return Array.isArray(payload.ids) ? payload.ids.find(Boolean)?.trim() || null : null
}

export function getWebhookExternalId(
  eventType: WebhookEventType,
  payload: ZApiMessagePayload | ZApiStatusPayload
): string | null {
  return eventType === 'message'
    ? getMessageExternalId(payload as ZApiMessagePayload)
    : getStatusExternalId(payload as ZApiStatusPayload)
}

export function buildWebhookEventKey(options: {
  eventType: WebhookEventType
  payload: ZApiMessagePayload | ZApiStatusPayload
  supportAccountId?: string | null
  supportAccountSlug?: string | null
}): string {
  const accountKey =
    options.supportAccountId ??
    options.supportAccountSlug ??
    options.payload.instanceId ??
    'unknown'

  if (options.eventType === 'message') {
    const messagePayload = options.payload as ZApiMessagePayload
    const messageId = getMessageExternalId(messagePayload)
    const callbackType = getMessageCallbackType(messagePayload)

    if (messagePayload.isEdit) {
      return `message:${accountKey}:${callbackType}:${messageId ?? 'unknown'}:edit:${getPayloadHash(messagePayload)}`
    }

    return `message:${accountKey}:${callbackType}:${messageId ?? getPayloadHash(options.payload)}`
  }

  const statusPayload = options.payload as ZApiStatusPayload
  const ids = Array.isArray(statusPayload.ids) && statusPayload.ids.length > 0
    ? statusPayload.ids.join('|')
    : getPayloadHash(options.payload)

  return `status:${accountKey}:${statusPayload.status ?? 'unknown'}:${ids}`
}

export function getWebhookRetryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(6, Math.trunc(attempt || 1)))
  return Math.min(60 * 60 * 1000, 2 ** (safeAttempt - 1) * 60 * 1000)
}
