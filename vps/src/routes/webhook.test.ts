import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockProcessMondayRealtimeStatusChange = vi.fn()
const mockReadMondayWebhookSecret = vi.fn()
const mockRecordIntegrationAuditEvent = vi.fn()
const mockMarkWebhookEventSkipped = vi.fn()
const mockProcessWebhookEvent = vi.fn()
const mockRecordWebhookEvent = vi.fn()
const mockIsKnownZapiToken = vi.fn()
const mockResolveZapiAccountFromWebhook = vi.fn()

vi.mock('../services/mondayOverdueAlerts.js', () => ({
  processMondayRealtimeStatusChange: (...args: unknown[]) =>
    mockProcessMondayRealtimeStatusChange(...args),
  readMondayWebhookSecret: (...args: unknown[]) =>
    mockReadMondayWebhookSecret(...args),
}))

vi.mock('../services/integrationAudit.js', () => ({
  recordIntegrationAuditEvent: (...args: unknown[]) =>
    mockRecordIntegrationAuditEvent(...args),
}))

vi.mock('../services/webhookEventLog.js', () => ({
  markWebhookEventSkipped: (...args: unknown[]) =>
    mockMarkWebhookEventSkipped(...args),
  processWebhookEvent: (...args: unknown[]) => mockProcessWebhookEvent(...args),
  recordWebhookEvent: (...args: unknown[]) => mockRecordWebhookEvent(...args),
}))

vi.mock('../lib/zapiAccounts.js', () => ({
  isKnownZapiToken: (...args: unknown[]) => mockIsKnownZapiToken(...args),
  resolveZapiAccountFromWebhook: (...args: unknown[]) =>
    mockResolveZapiAccountFromWebhook(...args),
}))

import { buildApp } from '../server.js'

describe('webhookRoutes monday webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('LOG_LEVEL', 'silent')
    mockReadMondayWebhookSecret.mockReturnValue('super-secret')
    mockProcessMondayRealtimeStatusChange.mockResolvedValue({
      processed: true,
      reason: 'completed_notified',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('echoes the monday challenge without requiring Z-API headers', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/monday?secret=super-secret',
        headers: { 'Content-Type': 'application/json' },
        payload: { challenge: 'abc123' },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ challenge: 'abc123' })
      expect(mockProcessMondayRealtimeStatusChange).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('processes realtime completion events when the monday secret matches', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/monday?secret=super-secret',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          event: {
            boardId: 123,
            pulseId: 456,
            value: {
              label: {
                text: 'Finalizado',
              },
            },
          },
        },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        ok: true,
        processed: true,
        reason: 'completed_notified',
      })
      expect(mockProcessMondayRealtimeStatusChange).toHaveBeenCalledWith({
        boardId: '123',
        itemId: '456',
        statusText: 'Finalizado',
      })
    } finally {
      await app.close()
    }
  })

  it('rejects monday webhook calls with the wrong secret', async () => {
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/monday?secret=wrong-secret',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          event: {
            boardId: 123,
            pulseId: 456,
          },
        },
      })

      expect(response.statusCode).toBe(401)
      expect(mockProcessMondayRealtimeStatusChange).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })
})
