import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { getAuditRequestContext, writeAuditEvent } from './audit-log'

function makeAdminMock(result: { error: unknown } = { error: null }) {
  const insert = vi.fn().mockResolvedValue(result)
  const from = vi.fn(() => ({ insert }))

  return {
    admin: { from },
    from,
    insert,
  }
}

describe('audit-log', () => {
  it('extracts safe request context for audit records', () => {
    const request = new Request('https://digisac-ochre.vercel.app/api/test?x=1', {
      method: 'POST',
      headers: {
        'x-forwarded-for': '203.0.113.10, 10.0.0.1',
        'user-agent': 'vitest',
      },
    })

    expect(getAuditRequestContext(request)).toEqual({
      requestPath: '/api/test',
      requestMethod: 'POST',
      ipAddress: '203.0.113.10',
      userAgent: 'vitest',
    })
  })

  it('writes sanitized audit payloads', async () => {
    const { admin, from, insert } = makeAdminMock()

    await expect(writeAuditEvent(admin as never, {
      actor: {
        userId: 'actor-1',
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin',
      },
      action: 'message.sent',
      entityType: 'message',
      entityId: 'msg-1',
      conversationId: 'conv-1',
      squadId: 'squad-1',
      metadata: {
        mediaType: null,
        ignored: undefined,
      },
      request: {
        requestPath: '/api/conversations/conv-1/messages',
        requestMethod: 'POST',
      },
    })).resolves.toBe(true)

    expect(from).toHaveBeenCalledWith('audit_events')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      action: 'message.sent',
      entity_type: 'message',
      entity_id: 'msg-1',
      conversation_id: 'conv-1',
      squad_id: 'squad-1',
      actor_user_id: 'actor-1',
      metadata: { mediaType: null },
    }))
  })

  it('fails open when audit persistence fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { admin } = makeAdminMock({ error: { message: 'missing table' } })

    await expect(writeAuditEvent(admin as never, {
      actor: { userId: 'actor-1' },
      action: 'user.updated',
      entityType: 'user',
      entityId: 'target-1',
    })).resolves.toBe(false)

    errorSpy.mockRestore()
  })
})
