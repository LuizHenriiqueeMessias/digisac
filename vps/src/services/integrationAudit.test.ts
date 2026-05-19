import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockInsert = vi.fn()
const mockFrom = vi.fn(() => ({ insert: mockInsert }))

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    from: mockFrom,
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mockInsert.mockResolvedValue({ error: null })
})

describe('recordIntegrationAuditEvent', () => {
  it('writes a sanitized integration audit event', async () => {
    const { recordIntegrationAuditEvent } = await import('./integrationAudit.js')

    await expect(recordIntegrationAuditEvent({
      action: 'integration.webhook.message',
      status: 'failure',
      entityType: 'zapi_message',
      entityId: 'msg-1',
      metadata: {
        reason: 'missing_phone',
        skipped: true,
        ignored: undefined,
      },
    })).resolves.toBe(true)

    expect(mockFrom).toHaveBeenCalledWith('audit_events')
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
      actor_name: 'digisac-webhook',
      actor_role: 'system',
      action: 'integration.webhook.message',
      entity_type: 'zapi_message',
      entity_id: 'msg-1',
      status: 'failure',
      metadata: {
        reason: 'missing_phone',
        skipped: true,
      },
    }))
  })

  it('fails open when audit insert fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockInsert.mockResolvedValue({ error: { message: 'db down' } })
    const { recordIntegrationAuditEvent } = await import('./integrationAudit.js')

    await expect(recordIntegrationAuditEvent({
      action: 'integration.webhook.error',
    })).resolves.toBe(false)

    errorSpy.mockRestore()
  })
})
