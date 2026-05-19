import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((body, init) => ({ _data: body, status: init?.status ?? 200 })),
  },
}))

vi.mock('server-only', () => ({}))

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => Promise.resolve({ getAll: () => [], set: vi.fn() })),
}))

const mockGetUser = vi.fn()
const mockAdminFrom = vi.fn()
const mockAdminChannel = vi.fn()
const mockAdminRemoveChannel = vi.fn()
const mockResolveAppRole = vi.fn(() => 'admin')
const mockUserHasConversationAccess = vi.fn()
const mockSendRealtimeBroadcast = vi.fn()
const mockFetch = vi.fn()

vi.stubGlobal('fetch', mockFetch)

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockGetUser },
      from: vi.fn((table: string) => {
        if (table === 'profiles') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'agent' }, error: null }),
          }
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }),
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
    channel: mockAdminChannel,
    removeChannel: mockAdminRemoveChannel,
  })),
}))

vi.mock('@/lib/auth/roles', () => ({
  resolveAppRole: mockResolveAppRole,
}))

vi.mock('@/lib/auth/squad-access', () => ({
  userHasConversationAccess: mockUserHasConversationAccess,
}))

vi.mock('@/lib/supabase/realtime-broadcast', () => ({
  sendRealtimeBroadcast: mockSendRealtimeBroadcast,
}))

function makeParams(id = 'conv-1', messageId = 'msg-1') {
  return { params: Promise.resolve({ id, messageId }) }
}

type ConversationOverrides = {
  conversation?: {
    id: string
    squad_id: string | null
    contact_id: string | null
    created_at: string | null
    support_account_id?: string | null
    contact?: { phone: string | null } | null
    support_account?: { slug: string | null; name: string | null } | null
  } | null
  message?: {
    id: string
    conversation_id: string
    body?: string
    direction: string
    created_at: string
    external_id?: string | null
    media_type?: string | null
    media_url?: string | null
    sender_name?: string | null
    status?: string
    support_account_id?: string | null
    edited_at?: string | null
    edited_by?: string | null
    original_body?: string | null
    edit_count?: number | null
  } | null
  latestMessageAt?: string | null
  latestInboundAt?: string | null
  latestOutboundAt?: string | null
  deleteError?: { message: string } | null
  updateError?: { message: string } | null
}

function createConversationBuilder(
  conversation: ConversationOverrides['conversation'],
  capture: { updateData?: Record<string, unknown> }
) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: conversation, error: null }),
    update: vi.fn().mockImplementation((data: Record<string, unknown>) => {
      capture.updateData = data
      return {
        eq: vi.fn().mockResolvedValue({ error: null }),
      }
    }),
  }

  return builder
}

function createMessagesBuilder(overrides: ConversationOverrides) {
  const state: {
    selectClause?: string
    mode: 'select' | 'delete' | 'update'
    filters: Record<string, unknown>
    updateData?: Record<string, unknown>
  } = {
    mode: 'select',
    filters: {},
  }

  const builder = {
    select: vi.fn().mockImplementation((value: string) => {
      if (state.mode !== 'update') {
        state.mode = 'select'
      }
      state.selectClause = value
      return builder
    }),
    delete: vi.fn().mockImplementation(() => {
      state.mode = 'delete'
      return builder
    }),
    update: vi.fn().mockImplementation((data: Record<string, unknown>) => {
      state.mode = 'update'
      state.updateData = data
      return builder
    }),
    eq: vi.fn().mockImplementation((column: string, value: unknown) => {
      state.filters[column] = value

      if (state.mode === 'delete' && column === 'conversation_id') {
        return Promise.resolve({ error: overrides.deleteError ?? null })
      }

      return builder
    }),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockImplementation(() => {
      if (state.mode === 'update') {
        return Promise.resolve({
          data: overrides.message
            ? {
                ...overrides.message,
                ...state.updateData,
              }
            : null,
          error: null,
        })
      }

      if (
        state.selectClause?.includes('id, conversation_id') &&
        state.selectClause.includes('direction') &&
        state.selectClause.includes('created_at') &&
        state.selectClause !== 'created_at'
      ) {
        return Promise.resolve({ data: overrides.message ?? null, error: null })
      }

      if (state.selectClause === 'created_at') {
        const direction = state.filters.direction

        if (direction === 'inbound') {
          return Promise.resolve({
            data: overrides.latestInboundAt ? { created_at: overrides.latestInboundAt } : null,
            error: null,
          })
        }

        if (direction === 'outbound') {
          return Promise.resolve({
            data: overrides.latestOutboundAt ? { created_at: overrides.latestOutboundAt } : null,
            error: null,
          })
        }

        return Promise.resolve({
          data: overrides.latestMessageAt ? { created_at: overrides.latestMessageAt } : null,
          error: null,
        })
      }

      return Promise.resolve({ data: null, error: null })
    }),
  }

  return builder
}

function setupAdminMocks(overrides: ConversationOverrides = {}) {
  const capture: { updateData?: Record<string, unknown> } = {}
  const hasConversationOverride = Object.prototype.hasOwnProperty.call(overrides, 'conversation')
  const hasMessageOverride = Object.prototype.hasOwnProperty.call(overrides, 'message')
  const conversation = hasConversationOverride
    ? (overrides.conversation ?? null)
    : {
        id: 'conv-1',
        squad_id: 'squad-1',
        contact_id: 'contact-1',
        created_at: '2026-04-09T10:00:00.000Z',
        support_account_id: '00000000-0000-0000-0000-000000000001',
        contact: { phone: '5511999999999' },
        support_account: { slug: 'elevax', name: 'Elevax' },
      }
  const message = hasMessageOverride
    ? (overrides.message ?? null)
    : {
        id: 'msg-1',
        conversation_id: 'conv-1',
        body: '*Yuri:* Texto antigo',
        direction: 'outbound',
        created_at: new Date().toISOString(),
        external_id: 'ext-1',
        media_type: null,
        media_url: null,
        sender_name: 'Yuri',
        status: 'sent',
        support_account_id: '00000000-0000-0000-0000-000000000001',
        edited_at: null,
        edited_by: null,
        original_body: null,
        edit_count: 0,
      }

  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'conversations') {
      const builder = createConversationBuilder(conversation, capture)

      if (overrides.updateError) {
        builder.update = vi.fn().mockImplementation((data: Record<string, unknown>) => {
          capture.updateData = data
          return {
            eq: vi.fn().mockResolvedValue({ error: overrides.updateError }),
          }
        })
      }

      return builder
    }

    if (table === 'messages') {
      return createMessagesBuilder({
        ...overrides,
        message,
      })
    }

    if (table === 'audit_events') {
      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
      }
    }

    throw new Error(`Unexpected table: ${table}`)
  })

  return capture
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.ZAPI_INSTANCE_ID = 'test-instance'
  process.env.ZAPI_TOKEN = 'test-token'
  process.env.ZAPI_CLIENT_TOKEN = 'test-client-token'
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'user@example.com' } } })
  mockUserHasConversationAccess.mockResolvedValue(true)
  mockAdminChannel.mockReturnValue({ send: vi.fn().mockResolvedValue({}) })
  mockAdminRemoveChannel.mockResolvedValue(undefined)
  mockSendRealtimeBroadcast.mockResolvedValue(undefined)
  mockFetch.mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ messageId: 'ext-1' }) })
})

describe('DELETE /api/conversations/[id]/messages/[messageId]', () => {
  it('apaga mensagem outbound, atualiza timestamps e publica realtime', async () => {
    const capture = setupAdminMocks({
      latestMessageAt: '2026-04-09T10:09:00.000Z',
      latestInboundAt: '2026-04-09T10:05:00.000Z',
      latestOutboundAt: '2026-04-09T10:09:00.000Z',
    })
    mockFetch.mockResolvedValueOnce({ ok: true, status: 204, text: async () => '' })

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams() as never)

    expect(response.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.z-api.io/instances/test-instance/token/test-token/messages?messageId=ext-1&phone=5511999999999&owner=true',
      expect.objectContaining({ method: 'DELETE' })
    )
    expect(capture.updateData).toEqual({
      updated_at: '2026-04-09T10:09:00.000Z',
      last_inbound_at: '2026-04-09T10:05:00.000Z',
      last_outbound_at: '2026-04-09T10:09:00.000Z',
    })
    expect(mockAdminChannel).toHaveBeenCalledWith('squad:squad-1')
    expect(mockSendRealtimeBroadcast).toHaveBeenCalledWith(
      expect.any(Object),
      'message_deleted',
      {
        conversation_id: 'conv-1',
        message_id: 'msg-1',
      }
    )
    expect(mockAdminRemoveChannel).toHaveBeenCalledWith(expect.any(Object))
  }, 45000)

  it('faz exclusao apenas local quando a mensagem ainda nao tem external_id', async () => {
    setupAdminMocks({
      message: {
        id: 'msg-local-only',
        conversation_id: 'conv-1',
        body: 'Mensagem falhou',
        direction: 'outbound',
        created_at: '2026-04-09T10:10:00.000Z',
        external_id: null,
        media_type: null,
        media_url: null,
        sender_name: 'Yuri',
        status: 'failed',
        support_account_id: '00000000-0000-0000-0000-000000000001',
        edited_at: null,
        edited_by: null,
        original_body: null,
        edit_count: 0,
      },
    })

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams('conv-1', 'msg-local-only') as never)

    expect(response.status).toBe(200)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('bloqueia exclusao de mensagem inbound', async () => {
    setupAdminMocks({
      message: {
        id: 'msg-inbound',
        conversation_id: 'conv-1',
        direction: 'inbound',
        created_at: '2026-04-09T10:10:00.000Z',
      },
    })

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams('conv-1', 'msg-inbound') as never)

    expect(response.status).toBe(400)
    expect(mockSendRealtimeBroadcast).not.toHaveBeenCalled()
  })

  it('retorna 403 quando o usuario nao tem acesso a conversa', async () => {
    setupAdminMocks()
    mockUserHasConversationAccess.mockResolvedValue(false)

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams() as never)

    expect(response.status).toBe(403)
    expect(mockSendRealtimeBroadcast).not.toHaveBeenCalled()
  })

  it('retorna 404 quando a mensagem nao existe', async () => {
    setupAdminMocks({ message: null })

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams('conv-1', 'missing-msg') as never)

    expect(response.status).toBe(404)
    expect(mockSendRealtimeBroadcast).not.toHaveBeenCalled()
  })

  it('retorna 502 quando a Z-API recusa apagar a mensagem no WhatsApp', async () => {
    setupAdminMocks()
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: 'cannot delete' }),
    })

    const { DELETE } = await import('../route')
    const response = await DELETE({} as Request, makeParams() as never)

    expect(response.status).toBe(502)
    expect(mockSendRealtimeBroadcast).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/conversations/[id]/messages/[messageId]', () => {
  function makePatchRequest(text: string) {
    return new Request('http://localhost/api/conversations/conv-1/messages/msg-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
  }

  it('edita mensagem outbound recente via Z-API e publica realtime', async () => {
    setupAdminMocks()

    const { PATCH } = await import('../route')
    const response = await PATCH(makePatchRequest('Texto novo'), makeParams() as never)
    const fetchBody = JSON.parse(mockFetch.mock.calls[0][1].body as string) as Record<string, unknown>

    expect(response.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.z-api.io/instances/test-instance/token/test-token/send-text',
      expect.objectContaining({ method: 'POST' })
    )
    expect(fetchBody).toEqual({
      phone: '5511999999999',
      message: 'Texto novo',
      editMessageId: 'ext-1',
    })
    expect((response as unknown as { _data: Record<string, unknown> })._data).toEqual(
      expect.objectContaining({
        id: 'msg-1',
        body: '*Yuri:* Texto novo',
        edited_by: 'user-1',
        original_body: '*Yuri:* Texto antigo',
        edit_count: 1,
      })
    )
    expect(mockSendRealtimeBroadcast).toHaveBeenCalledWith(
      expect.any(Object),
      'message_updated',
      expect.objectContaining({
        conversation_id: 'conv-1',
        message_id: 'msg-1',
        body: '*Yuri:* Texto novo',
        edit_count: 1,
      })
    )
  })

  it('bloqueia edicao de mensagem inbound', async () => {
    setupAdminMocks({
      message: {
        id: 'msg-inbound',
        conversation_id: 'conv-1',
        body: 'Oi',
        direction: 'inbound',
        created_at: new Date().toISOString(),
        external_id: 'ext-inbound',
        media_type: null,
        media_url: null,
        sender_name: 'Cliente',
        status: 'sent',
        support_account_id: '00000000-0000-0000-0000-000000000001',
        edited_at: null,
        edited_by: null,
        original_body: null,
        edit_count: 0,
      },
    })

    const { PATCH } = await import('../route')
    const response = await PATCH(makePatchRequest('Novo'), makeParams('conv-1', 'msg-inbound') as never)

    expect(response.status).toBe(400)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('bloqueia edicao fora da janela do WhatsApp', async () => {
    setupAdminMocks({
      message: {
        id: 'msg-old',
        conversation_id: 'conv-1',
        body: '*Yuri:* Antiga',
        direction: 'outbound',
        created_at: '2026-04-09T10:10:00.000Z',
        external_id: 'ext-old',
        media_type: null,
        media_url: null,
        sender_name: 'Yuri',
        status: 'sent',
        support_account_id: '00000000-0000-0000-0000-000000000001',
        edited_at: null,
        edited_by: null,
        original_body: null,
        edit_count: 0,
      },
    })

    const { PATCH } = await import('../route')
    const response = await PATCH(makePatchRequest('Nova'), makeParams('conv-1', 'msg-old') as never)

    expect(response.status).toBe(400)
    expect((response as unknown as { _data: { error: string } })._data.error).toContain('15 minutos')
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
