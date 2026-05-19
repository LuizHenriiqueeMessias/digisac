import { describe, expect, it } from 'vitest'
import {
  buildWebhookEventKey,
  getWebhookRetryDelayMs,
  sanitizeWebhookHeaders,
} from './webhookEventCore.js'
import type { ZApiMessagePayload, ZApiStatusPayload } from '../types/zapi.js'

function makeMessagePayload(overrides: Partial<ZApiMessagePayload> = {}): ZApiMessagePayload {
  return {
    instanceId: 'instance-1',
    messageId: 'msg-1',
    phone: '5511999999999',
    connectedPhone: '5511888888888',
    senderName: 'Cliente',
    fromMe: false,
    isGroup: false,
    type: 'ReceivedCallback',
    text: { message: 'Oi' },
    momment: 1713373200000,
    status: 'RECEIVED',
    broadcast: false,
    isEdit: false,
    isStatusReply: false,
    waitingMessage: false,
    ...overrides,
  }
}

function makeStatusPayload(overrides: Partial<ZApiStatusPayload> = {}): ZApiStatusPayload {
  return {
    type: 'MessageStatusCallback',
    instanceId: 'instance-1',
    status: 'READ',
    ids: ['msg-1', 'msg-2'],
    momment: 1713373200000,
    phone: '5511999999999',
    ...overrides,
  }
}

describe('webhookEventLog', () => {
  it('builds stable idempotency keys for message webhooks', () => {
    expect(
      buildWebhookEventKey({
        eventType: 'message',
        payload: makeMessagePayload(),
        supportAccountId: 'account-1',
      })
    ).toBe('message:account-1:ReceivedCallback:msg-1')
  })

  it('keeps edit webhooks distinct from the original message idempotency key', () => {
    const originalKey = buildWebhookEventKey({
      eventType: 'message',
      payload: makeMessagePayload(),
      supportAccountId: 'account-1',
    })

    const editKey = buildWebhookEventKey({
      eventType: 'message',
      payload: makeMessagePayload({
        isEdit: true,
        text: { message: 'Oi, agora corrigido' },
        }),
        supportAccountId: 'account-1',
      })

    expect(editKey).toMatch(/^message:account-1:ReceivedCallback:msg-1:edit:/)
    expect(editKey).not.toBe(originalKey)
  })

  it('keeps delivery callbacks separate from received callbacks for the same message id', () => {
    const receivedKey = buildWebhookEventKey({
      eventType: 'message',
      payload: makeMessagePayload({
        type: 'ReceivedCallback',
      }),
      supportAccountId: 'account-1',
    })

    const deliveryKey = buildWebhookEventKey({
      eventType: 'message',
      payload: makeMessagePayload({
        type: 'DeliveryCallback',
      }),
      supportAccountId: 'account-1',
    })

    expect(receivedKey).toBe('message:account-1:ReceivedCallback:msg-1')
    expect(deliveryKey).toBe('message:account-1:DeliveryCallback:msg-1')
    expect(deliveryKey).not.toBe(receivedKey)
  })

  it('keeps status retries separate by status and ids', () => {
    expect(
      buildWebhookEventKey({
        eventType: 'status',
        payload: makeStatusPayload(),
        supportAccountId: 'account-1',
      })
    ).toBe('status:account-1:READ:msg-1|msg-2')
  })

  it('sanitizes token headers instead of storing secrets', () => {
    expect(
      sanitizeWebhookHeaders({
        'content-type': 'application/json',
        'client-token': 'secret-client-token',
        'z-api-token': 'secret-instance-token',
        'x-forwarded-for': '187.77.236.157',
      })
    ).toMatchObject({
      content_type: 'application/json',
      x_forwarded_for: '187.77.236.157',
      has_client_token: true,
      has_zapi_token: true,
    })
  })

  it('backs off retries without waiting longer than one hour', () => {
    expect(getWebhookRetryDelayMs(1)).toBe(60_000)
    expect(getWebhookRetryDelayMs(4)).toBe(480_000)
    expect(getWebhookRetryDelayMs(99)).toBeLessThanOrEqual(60 * 60 * 1000)
  })
})
