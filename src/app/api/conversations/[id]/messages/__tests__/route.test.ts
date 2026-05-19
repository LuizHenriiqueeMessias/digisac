import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/server', () => ({
  NextRequest: vi.fn(),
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
const mockAdminChannel = vi.fn(() => ({
  send: mockChannelSend,
}))
const mockChannelSend = vi.fn()
const mockRemoveChannel = vi.fn()
const mockStorageUpload = vi.fn()
const mockStorageGetPublicUrl = vi.fn(() => ({ data: { publicUrl: 'https://example.com/file' } }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockGetUser },
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
    channel: mockAdminChannel,
    removeChannel: mockRemoveChannel,
    storage: {
      from: vi.fn(() => ({
        upload: mockStorageUpload,
        getPublicUrl: mockStorageGetPublicUrl,
      })),
    },
  })),
}))

vi.mock('@/actions/sla', () => ({
  resolveSlaAlertAction: vi.fn(() => Promise.resolve()),
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

function makeRequest(body: unknown) {
  return { json: async () => body }
}

function makeMultipartRequest(formData: FormData) {
  return {
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? 'multipart/form-data; boundary=test' : null,
    },
    formData: async () => formData,
  }
}

function makeParams(id = 'conv-1') {
  return { params: Promise.resolve({ id }) }
}

function selectChain(result: { data?: unknown; error?: unknown }) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { id: 'job-1', attempts: 1, max_attempts: 6 },
          error: null,
        }),
      }),
    }),
    update: vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    }),
    in: vi.fn().mockResolvedValue({
      data: [],
      error: null,
    }),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.ZAPI_INSTANCE_ID = 'test-instance'
  process.env.ZAPI_TOKEN = 'test-token'
  process.env.ZAPI_CLIENT_TOKEN = 'test-client-token'
  mockChannelSend.mockResolvedValue({})
  mockRemoveChannel.mockResolvedValue({})
  mockStorageUpload.mockResolvedValue({ error: null })
  mockStorageGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://example.com/file' } })
})

describe('POST /api/conversations/[id]/messages', () => {
  it('returns 403 when leader is not a member of the conversation squad and is not admin', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { role: 'leader' }, error: null }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Hello' }) as never, makeParams() as never)

    expect(response.status).toBe(403)
    expect(mockFetch).not.toHaveBeenCalled()
  }, 30000)

  it('constructs prefixed body as *AgentName:* text server-side', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedBody: { message: string } | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Eduardo', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'msg-1', direction: 'outbound', body: '*Eduardo:* Ola', status: 'sent' },
            error: null,
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      capturedBody = JSON.parse(options.body as string) as { message: string }
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-123', messageId: 'msg-ext-1' }),
      }
    })

    const { POST } = await import('../route')
    await POST(makeRequest({ text: 'Ola' }) as never, makeParams() as never)

    expect(capturedBody).not.toBeNull()
    expect(capturedBody!.message).toBe('*Eduardo:* Ola')
    expect(capturedBody!.message).toMatch(/^\*[^*]+:\* /)
  }, 10000)

  it('sends replies through Z-API native messageId while keeping the rich quoted body locally', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedBody: { message: string; messageId?: string } | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Eduardo', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: { id: 'msg-1', direction: 'outbound', body: data.body, status: 'sent' },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      capturedBody = JSON.parse(options.body as string) as { message: string; messageId?: string }
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-reply', messageId: 'msg-ext-1' }),
      }
    })

    const { POST } = await import('../route')
    await POST(makeRequest({
      text: 'man',
      displayText: '*Respondendo a Yuri:*\n> Eu sou o Yuri da sg\n\nman',
      replyMessageId: 'msg-ext-yuri',
    }) as never, makeParams() as never)

    expect(capturedBody).not.toBeNull()
    expect(capturedBody).toMatchObject({
      message: '*Eduardo:* man',
      messageId: 'msg-ext-yuri',
    })
    expect(capturedBody!.message).not.toContain('> Eu sou o Yuri da sg')
    expect(capturedInsert).not.toBeNull()
    expect(capturedInsert!.body).toBe('*Eduardo:*\n*Respondendo a Yuri:*\n> Eu sou o Yuri da sg\n\nman')
  }, 10000)

  it('marks forwarded messages only in the persisted Elevax body', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedZapiBody: { message: string } | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Eduardo', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: 'msg-forwarded', ...data }, error: null }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      capturedZapiBody = JSON.parse(options.body as string) as { message: string }
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-forwarded', messageId: 'msg-ext-forwarded' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({ text: 'Mensagem original', displayText: 'Mensagem original', forwarded: true }) as never,
      makeParams() as never
    )

    const sentForwardedBody = capturedZapiBody as { message: string } | null
    const persistedForwardedMessage = capturedInsert as Record<string, unknown> | null

    expect(response.status).toBe(201)
    expect(sentForwardedBody?.message).toBe('*Eduardo:* Mensagem original')
    expect(sentForwardedBody?.message).not.toContain('[[_forwarded_]]')
    expect(String(persistedForwardedMessage?.body)).toBe('*Eduardo:*\n[[_forwarded_]]\nMensagem original')
  })

  it('inserts outbound message with direction=outbound and status=sent', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent One', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: { id: 'msg-1', ...data }, error: null }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ zaapId: 'zap-abc', messageId: 'msg-ext-2' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Test message' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedInsert).not.toBeNull()
    expect(capturedInsert!.direction).toBe('outbound')
    expect(capturedInsert!.status).toBe('sent')
    expect(capturedInsert!.external_id).toBe('msg-ext-2')
    expect(String(capturedInsert!.body)).toMatch(/^\*Agent One:\* Test message$/)
  })

  it('persists a failed outbound message when Z-API rejects the send', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'agent@example.com' } } })

    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact_id: 'contact-1', contact: { phone: '5511999999999', name: 'Cliente' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent One', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-failed',
                  created_at: '2026-04-14T19:00:00.000Z',
                  media_type: null,
                  media_url: null,
                  ...data,
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'zapi unavailable' }),
      text: async () => JSON.stringify({ error: 'zapi unavailable' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Test message' }) as never, makeParams() as never)
    const payload = response._data as { message?: Record<string, unknown> }

    expect(response.status).toBe(502)
    expect(capturedInsert).not.toBeNull()
    expect(capturedInsert!.status).toBe('failed')
    expect(capturedInsert!.external_id).toBeNull()
    expect(payload.message?.status).toBe('failed')
    expect(mockAdminChannel).toHaveBeenCalledWith('squad:squad-1')
  })

  it('retries without Client-Token when Z-API rejects the configured client token', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'agent@example.com' } } })

    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      support_account_id: 'account-1',
      contact_id: 'contact-1',
      contact: { phone: '5511999999999', name: 'Cliente' },
    }
    const capturedHeaders: Array<Record<string, string>> = []

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'outbound_message_jobs') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: 'job-1', attempts: 1, max_attempts: 6 },
                error: null,
              }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent One', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          insert: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'msg-sent',
              conversation_id: 'conv-1',
              direction: 'outbound',
              body: '*Agent One:* Test message',
              status: 'sent',
              external_id: 'msg-ext-2',
              sender_name: 'Agent One',
              created_at: '2026-04-22T19:00:00.000Z',
              media_type: null,
              media_url: null,
            },
            error: null,
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch
      .mockImplementationOnce(async (_url: string, options: RequestInit) => {
        capturedHeaders.push(options.headers as Record<string, string>)
        return {
          ok: false,
          status: 403,
          text: async () => JSON.stringify({ error: 'Client-Token test-client-token not allowed' }),
        }
      })
      .mockImplementationOnce(async (_url: string, options: RequestInit) => {
        capturedHeaders.push(options.headers as Record<string, string>)
        return {
          ok: true,
          text: async () => JSON.stringify({ messageId: 'msg-ext-2' }),
        }
      })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Test message' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedHeaders).toHaveLength(2)
    expect(capturedHeaders[0]['Client-Token']).toBe('test-client-token')
    expect(capturedHeaders[0]['z-api-token']).toBe('test-token')
    expect(capturedHeaders[1]['Client-Token']).toBeUndefined()
    expect(capturedHeaders[1]['z-api-token']).toBe('test-token')
  })

  it('reuses the recent failed message instead of creating a duplicate failed row', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'agent@example.com' } } })

    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      support_account_id: 'account-1',
      contact_id: 'contact-1',
      contact: { phone: '5511999999999', name: 'Cliente' },
    }
    let outboundJobInsertCalled = false

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'outbound_message_jobs') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'job-failed-1',
                message_id: 'msg-failed-1',
                actor_user_id: 'user-1',
                status: 'failed',
                created_at: new Date().toISOString(),
                message_payload: {
                  body: '*Agent One:* Test message',
                  media_type: null,
                  media_url: null,
                },
              },
            ],
            error: null,
          }),
          insert: vi.fn().mockImplementation(() => {
            outboundJobInsertCalled = true
            return {
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { id: 'job-new', attempts: 1, max_attempts: 6 },
                  error: null,
                }),
              }),
            }
          }),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent One', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'msg-failed-1',
              conversation_id: 'conv-1',
              external_id: null,
              direction: 'outbound',
              body: '*Agent One:* Test message',
              sender_name: 'Agent One',
              status: 'failed',
              created_at: '2026-04-22T19:00:00.000Z',
              media_type: null,
              media_url: null,
            },
            error: null,
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Test message' }) as never, makeParams() as never)
    const payload = response._data as { error?: string; message?: { id: string; status: string } }

    expect(response.status).toBe(409)
    expect(outboundJobInsertCalled).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(payload.error).toMatch(/aguardando reenvio automatico/i)
    expect(payload.message).toEqual(
      expect.objectContaining({
        id: 'msg-failed-1',
        status: 'failed',
      })
    )
  })

  it('reuses a weak outbound webhook echo instead of inserting a duplicate row', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let insertCalled = false
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }
    const weakEcho = {
      id: 'msg-weak-echo',
      conversation_id: 'conv-1',
      external_id: null,
      direction: 'outbound',
      body: '*Agent One:* Test message',
      sender_name: null,
      status: 'sent',
      created_at: new Date().toISOString(),
      media_type: null,
      media_url: null,
    }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent One', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [weakEcho], error: null }),
          update: vi.fn().mockImplementation((data: Record<string, unknown>) => ({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { ...weakEcho, ...data, external_id: 'msg-ext-echo', sender_name: 'Agent One' },
                  error: null,
                }),
              }),
            }),
          })),
          insert: vi.fn().mockImplementation(() => {
            insertCalled = true
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: null, error: null }),
            }
          }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
        return builder
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ messageId: 'msg-ext-echo' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Test message' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(insertCalled).toBe(false)
    expect((response as unknown as { _data: { id: string; sender_name: string | null; external_id: string | null } })._data).toEqual(
      expect.objectContaining({
        id: 'msg-weak-echo',
        sender_name: 'Agent One',
        external_id: 'msg-ext-echo',
      })
    )
  })

  it('returns 201 with message row on success', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    const expectedMessage = {
      id: 'msg-success',
      conversation_id: 'conv-1',
      direction: 'outbound',
      body: '*Agent:* Hi',
      status: 'sent',
      external_id: 'zap-ok',
      sender_name: 'Agent',
      created_at: new Date().toISOString(),
    }

    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: expectedMessage, error: null }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ zaapId: 'zap-ok', messageId: 'msg-ok' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Hi' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect((response as unknown as { _data: typeof expectedMessage })._data).toEqual(expectedMessage)
  })

  it('accepts zaapId-only responses from Z-API and still persists the outbound message', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-zaap',
                  conversation_id: 'conv-1',
                  external_id: 'zaap-only-id',
                  direction: 'outbound',
                  body: '*Agent:* Oi',
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: null,
                  media_url: null,
                },
                error: null,
              }),
            }
          }),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ zaapId: 'zaap-only-id' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Oi' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedInsert?.['external_id']).toBe('zaap-only-id')
  })

  it('retries without external_id when Z-API returns an id that already belongs to another conversation', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let insertCallCount = 0
    const insertedPayloads: Record<string, unknown>[] = []
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        const builder = {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            insertCallCount += 1
            insertedPayloads.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue(
                insertCallCount === 1
                  ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
                  : {
                      data: {
                        id: 'msg-retried',
                        conversation_id: 'conv-1',
                        external_id: null,
                        direction: 'outbound',
                        body: '*Agent:* Oi',
                        sender_name: 'Agent',
                        status: 'sent',
                        created_at: new Date().toISOString(),
                        media_type: null,
                        media_url: null,
                      },
                      error: null,
                    }
              ),
            }
          }),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'msg-other',
              conversation_id: 'conv-other',
              direction: 'inbound',
            },
            error: null,
          }),
        }
        return builder
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ messageId: 'duplicate-external-id' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Oi' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(insertCallCount).toBe(2)
    expect(insertedPayloads[0]?.['external_id']).toBe('duplicate-external-id')
    expect(insertedPayloads[1]?.['external_id']).toBeNull()
  })

  it('retries without external_id when the same external id points to a different outbound body', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let insertCallCount = 0
    const insertedPayloads: Record<string, unknown>[] = []
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        const builder = {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            insertCallCount += 1
            insertedPayloads.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue(
                insertCallCount === 1
                  ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
                  : {
                      data: {
                        id: 'msg-retried-body',
                        conversation_id: 'conv-1',
                        external_id: null,
                        direction: 'outbound',
                        body: '*Agent:* Nova mensagem',
                        sender_name: 'Agent',
                        status: 'sent',
                        created_at: new Date().toISOString(),
                        media_type: null,
                        media_url: null,
                      },
                      error: null,
                    }
              ),
            }
          }),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'msg-old',
              conversation_id: 'conv-1',
              direction: 'outbound',
              body: '*Agent:* Mensagem antiga',
              media_type: null,
              media_url: null,
            },
            error: null,
          }),
        }
        return builder
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ messageId: 'duplicate-same-conversation' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Nova mensagem' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(insertCallCount).toBe(2)
    expect(insertedPayloads[1]?.['external_id']).toBeNull()
  })

  it('retries without external_id even when the duplicated external id already belongs to an identical outbound row', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let insertCallCount = 0
    const insertedPayloads: Record<string, unknown>[] = []
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        const builder = {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            insertCallCount += 1
            insertedPayloads.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue(
                insertCallCount === 1
                  ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
                  : {
                      data: {
                        id: 'msg-retried-identical',
                        conversation_id: 'conv-1',
                        external_id: null,
                        direction: 'outbound',
                        body: '*Agent:* oi',
                        sender_name: 'Agent',
                        status: 'sent',
                        created_at: new Date().toISOString(),
                        media_type: null,
                        media_url: null,
                      },
                      error: null,
                    }
              ),
            }
          }),
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              id: 'msg-old-identical',
              conversation_id: 'conv-1',
              direction: 'outbound',
              body: '*Agent:* oi',
              media_type: null,
              media_url: null,
            },
            error: null,
          }),
        }
        return builder
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ messageId: 'duplicate-identical' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'oi' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(insertCallCount).toBe(2)
    expect(insertedPayloads[1]?.['external_id']).toBeNull()
  })

  it('blocks agent send when the conversation is outside the user squad membership', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'msg-agent', direction: 'outbound', body: '*Agent:* Hello', status: 'sent' },
            error: null,
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ zaapId: 'zap-agent', messageId: 'msg-ext-agent' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Hello' }) as never, makeParams() as never)

    expect(response.status).toBe(403)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('keeps stored group phone in Z-API group format before sending', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedPhone: string | null = null
    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      contact: { phone: '12036340949485731-group' },
    }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'msg-group', direction: 'outbound', body: '*Agent:* Grupo', status: 'sent' },
            error: null,
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      const parsed = JSON.parse(options.body as string) as { phone?: string }
      capturedPhone = parsed.phone ?? null
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-group', messageId: 'msg-ext-group' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Grupo' }) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedPhone).toBe('12036340949485731-group')
  })

  it('does not copy an outbound group message into sibling squad conversations', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    const insertedMessages: Record<string, unknown>[] = []
    const convData = {
      id: 'conv-black-panther',
      squad_id: 'squad-black-panther',
      contact_id: 'contact-group',
      contact: { phone: '12036340949485731-group' },
      squad: { name: 'Black Panther' },
    }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        let selectingSiblingConversations = false
        const builder = {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockImplementation((column: string) => {
            if (column === 'contact_id') {
              selectingSiblingConversations = true
            }
            return builder
          }),
          eq: vi.fn().mockImplementation((column: string) => {
            if (selectingSiblingConversations && column === 'status') {
              return Promise.resolve({
                data: [
                  {
                    id: 'conv-judah',
                    squad_id: 'squad-judah',
                    contact_id: 'contact-group',
                  },
                ],
                error: null,
              })
            }
            return builder
          }),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
        return builder
      }
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({ data: [{ id: 'contact-group' }], error: null }),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Yuri', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        const builder = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            insertedMessages.push(data)
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: `msg-${insertedMessages.length}`,
                  conversation_id: data.conversation_id,
                  external_id: data.external_id ?? null,
                  direction: data.direction,
                  body: data.body,
                  sender_name: data.sender_name,
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: null,
                  media_url: null,
                },
                error: null,
              }),
            }
          }),
        }
        return builder
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ zaapId: 'zap-group', messageId: 'msg-ext-group' }),
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Mensagem do squad certo' }) as never, makeParams('conv-black-panther') as never)

    expect(response.status).toBe(201)
    expect(insertedMessages).toHaveLength(1)
    expect(insertedMessages[0]).toMatchObject({
      conversation_id: 'conv-black-panther',
      sender_name: 'Yuri / Black Panther',
    })
    const broadcastChannels = mockAdminChannel.mock.calls.map(
      (call) => (call as unknown[])[0]
    )
    expect(broadcastChannels).toEqual(
      expect.arrayContaining(['squad:squad-black-panther', 'squad:squad-judah'])
    )
  })

  it('sends documents through the dedicated Z-API document endpoint', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-document',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-document',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'document',
                  media_url: 'https://example.com/file.pdf',
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-document', messageId: 'msg-ext-document' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        text: '',
        displayText: '',
        mediaUrl: 'https://example.com/file.pdf',
        mediaType: 'document',
        fileName: 'arquivo.pdf',
        mimeType: 'application/pdf',
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-document/pdf')
    const sentDocumentBody = capturedBody as unknown as Record<string, unknown>
    const persistedDocument = capturedInsert as unknown as Record<string, unknown>
    expect(sentDocumentBody.fileName).toBe('arquivo')
    expect(sentDocumentBody.document).toBe('https://example.com/file.pdf')
    expect(persistedDocument.media_type).toBe('document')
    expect(persistedDocument.body).toBe('arquivo.pdf')
  })

  it('keeps sending uploaded documents when storage upload is temporarily failing', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockStorageUpload.mockResolvedValue({ error: { message: 'Bad Gateway' } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-document',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-document',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'document',
                  media_url: data.media_url,
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-document', messageId: 'msg-ext-document' }),
      }
    })

    const formData = new FormData()
    formData.append('file', new File(['%PDF-1.4 guia'], 'guia.pdf', { type: 'application/pdf' }))
    formData.append('text', '')
    formData.append('displayText', '')

    const { POST } = await import('../route')
    const response = await POST(makeMultipartRequest(formData) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(mockStorageUpload).toHaveBeenCalledTimes(3)
    expect(capturedUrl).toContain('/send-document/pdf')
    const sentDocumentBody = capturedBody as unknown as Record<string, unknown>
    const persistedDocument = capturedInsert as unknown as Record<string, unknown>
    expect(sentDocumentBody.document).toMatch(/^data:application\/pdf;base64,/)
    expect(sentDocumentBody.fileName).toBe('guia')
    expect(persistedDocument.media_type).toBe('document')
    expect(persistedDocument.media_url).toBeNull()
    expect(persistedDocument.body).toBe('guia.pdf')
  })

  it('keeps html files as .html instead of downgrading them to .txt', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-html',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-html',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'document',
                  media_url: 'https://example.com/page.html',
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-html', messageId: 'msg-ext-html' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        text: '',
        displayText: '',
        mediaUrl: 'https://example.com/page.html',
        mediaType: 'document',
        fileName: 'pagina.html',
        mimeType: 'text/html',
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-document/html')
    const sentHtmlBody = capturedBody as unknown as Record<string, unknown>
    const persistedHtml = capturedInsert as unknown as Record<string, unknown>
    expect(sentHtmlBody.fileName).toBe('pagina')
    expect(persistedHtml.media_type).toBe('document')
    expect(persistedHtml.body).toBe('pagina.html')
  })

  it('keeps uploaded html files as .html when the browser omits the mime type', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockStorageGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://example.com/outbound/index.html' } })

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-uploaded-html',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-uploaded-html',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'document',
                  media_url: 'https://example.com/outbound/index.html',
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-uploaded-html', messageId: 'msg-ext-uploaded-html' }),
      }
    })

    const formData = new FormData()
    formData.append('file', new File(['<html><body>ok</body></html>'], 'index.html', { type: '' }))
    formData.append('text', '')
    formData.append('displayText', '')

    const { POST } = await import('../route')
    const response = await POST(makeMultipartRequest(formData) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-document/html')
    const sentHtmlBody = capturedBody as unknown as Record<string, unknown>
    const persistedHtml = capturedInsert as unknown as Record<string, unknown>
    expect(sentHtmlBody.fileName).toBe('index')
    expect(sentHtmlBody.document).toMatch(/^data:text\/html;base64,/)
    expect(persistedHtml.media_type).toBe('document')
    expect(persistedHtml.body).toBe('index.html')
  })

  it('sends uploaded videos through Z-API as base64 media for group chats', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      contact: { phone: '12036340949485731-group' },
    }

    mockStorageGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://example.com/outbound/demo.mp4' } })

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-uploaded-video',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-uploaded-video',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'video',
                  media_url: 'https://example.com/outbound/demo.mp4',
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-video', messageId: 'msg-ext-uploaded-video' }),
      }
    })

    const formData = new FormData()
    formData.append('file', new File(['video-bytes'], 'demo.mp4', { type: 'video/mp4' }))
    formData.append('text', '')
    formData.append('displayText', '')

    const { POST } = await import('../route')
    const response = await POST(makeMultipartRequest(formData) as never, makeParams() as never)

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-video')
    const sentVideoBody = capturedBody as unknown as Record<string, unknown>
    const persistedVideo = capturedInsert as unknown as Record<string, unknown>
    expect(sentVideoBody.phone).toBe('12036340949485731-group')
    expect(sentVideoBody.video).toMatch(/^data:video\/mp4;base64,/)
    expect(sentVideoBody).not.toHaveProperty('videoUrl')
    expect(sentVideoBody).not.toHaveProperty('mimeType')
    expect(sentVideoBody).not.toHaveProperty('async')
    expect(persistedVideo.media_type).toBe('video')
    expect(persistedVideo.media_url).toBe('https://example.com/outbound/demo.mp4')
  })

  it('sends public video URLs asynchronously instead of converting them to base64', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      support_account_id: '00000000-0000-0000-0000-000000000001',
      contact: { phone: '5511999999999' },
    }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-video-link',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-video-link',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: 'video',
                  media_url: 'https://example.com/outbound/demo.mp4',
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options?: RequestInit) => {
      if (url === 'https://example.com/outbound/demo.mp4') {
        throw new Error('Direct-uploaded videos should be sent by URL, not re-downloaded')
      }

      capturedUrl = url
      capturedBody = JSON.parse(options?.body as string) as Record<string, unknown>
      return {
        ok: true,
        text: async () => JSON.stringify({ zaapId: 'zap-video-link', messageId: 'msg-ext-video-link' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        text: '',
        displayText: '',
        mediaUrl: 'https://example.com/outbound/demo.mp4',
        mediaType: 'video',
        fileName: 'demo.mp4',
        mimeType: 'video/mp4',
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-video')
    const sentVideoBody = capturedBody as unknown as Record<string, unknown>
    const persistedVideo = capturedInsert as unknown as Record<string, unknown>
    expect(sentVideoBody.phone).toBe('5511999999999')
    expect(sentVideoBody.video).toBe('https://example.com/outbound/demo.mp4')
    expect(sentVideoBody.async).toBe(true)
    expect(sentVideoBody).not.toHaveProperty('videoUrl')
    expect(sentVideoBody).not.toHaveProperty('mimeType')
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(persistedVideo.media_type).toBe('video')
    expect(persistedVideo.media_url).toBe('https://example.com/outbound/demo.mp4')
  })

  it('forwards audio through Z-API as audio media and keeps the forwarded marker only locally', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedUrl: string | null = null
    let capturedBody: Record<string, unknown> | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = {
      id: 'conv-1',
      squad_id: 'squad-1',
      support_account_id: '00000000-0000-0000-0000-000000000001',
      contact: { phone: '5511999999999' },
    }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-audio',
                  conversation_id: 'conv-1',
                  external_id: 'msg-ext-audio',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: data.media_type,
                  media_url: data.media_url,
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      capturedUrl = url
      capturedBody = JSON.parse(options.body as string) as Record<string, unknown>
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-audio', messageId: 'msg-ext-audio' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        text: '',
        displayText: '',
        mediaUrl: 'https://example.com/audio.ogg',
        mediaType: 'audio',
        forwarded: true,
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(201)
    expect(capturedUrl).toContain('/send-audio')
    const sentAudioBody = capturedBody as unknown as Record<string, unknown>
    const persistedAudio = capturedInsert as unknown as Record<string, unknown>
    expect(sentAudioBody.phone).toBe('5511999999999')
    expect(sentAudioBody.audio).toBe('https://example.com/audio.ogg')
    expect(sentAudioBody.audioUrl).toBe('https://example.com/audio.ogg')
    expect(sentAudioBody).not.toHaveProperty('caption')
    expect(persistedAudio.media_type).toBe('audio')
    expect(persistedAudio.media_url).toBe('https://example.com/audio.ogg')
    expect(persistedAudio.body).toBe('*Agent:* [[_forwarded_]]')
  })

  it('strips the @todos command from the transport text while keeping the message compact', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })

    let capturedBody: { message?: string; mentioned?: string[] } | null = null
    let capturedInsert: Record<string, unknown> | null = null
    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '12036340949485731-group' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
          update: vi.fn().mockReturnThis(),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'member-1' }, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { full_name: 'Agent', role: 'agent' }, error: null }),
        }
      }
      if (table === 'messages') {
        return {
          insert: vi.fn().mockImplementation((data: Record<string, unknown>) => {
            capturedInsert = data
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({
                data: {
                  id: 'msg-todos',
                  conversation_id: 'conv-1',
                  external_id: 'ext-todos',
                  direction: 'outbound',
                  body: data.body,
                  sender_name: 'Agent',
                  status: 'sent',
                  created_at: new Date().toISOString(),
                  media_type: null,
                  media_url: null,
                },
                error: null,
              }),
            }
          }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    mockFetch.mockImplementation(async (url: string, options?: RequestInit) => {
      if (url.includes('/group-metadata/')) {
        return {
          ok: true,
          json: async () => ({
            participants: [
              { phone: '5511999999999', name: 'Yuri' },
              { phone: '5543999999999@s.whatsapp.net', name: 'Kaio' },
            ],
          }),
        }
      }

      capturedBody = JSON.parse(options?.body as string) as { message?: string; mentioned?: string[] }
      return {
        ok: true,
        json: async () => ({ zaapId: 'zap-todos', messageId: 'msg-ext-todos' }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({ text: '@todos preciso de voces' }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(201)
    const sentMentionBody = capturedBody as unknown as { message?: string; mentioned?: string[] }
    expect(sentMentionBody.message).toBe('*Agent:* Todos preciso de voces')
    expect(sentMentionBody.mentioned).toEqual(['5511999999999', '5543999999999'])
    const persistedMention = capturedInsert as unknown as Record<string, unknown>
    expect(String(persistedMention.body)).toBe('*Agent:* Todos preciso de voces')
  })

  it('never calls Z-API when leader RBAC check fails', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-forbidden' } } })

    const convData = { id: 'conv-1', squad_id: 'squad-1', contact: { phone: '5511999999999' } }

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: convData, error: null }),
        }
      }
      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { role: 'leader' }, error: null }),
        }
      }
      return selectChain({ data: null, error: null })
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({ text: 'Unauthorized send' }) as never, makeParams() as never)

    expect(response.status).toBe(403)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
