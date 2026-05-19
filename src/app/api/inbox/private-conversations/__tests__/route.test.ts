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
const mockSupabaseFrom = vi.fn()
const mockAdminFrom = vi.fn()
const mockFetchAccessibleSquadIds = vi.fn()
const mockReadContactAliasMap = vi.fn()
const mockWriteContactAliasForUser = vi.fn()
const mockFetch = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockGetUser },
      from: mockSupabaseFrom,
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
  })),
}))

vi.mock('@/lib/auth/squad-access', () => ({
  fetchAccessibleSquadIds: mockFetchAccessibleSquadIds,
}))

vi.mock('@/lib/inbox/contact-aliases', () => ({
  readContactAliasMap: mockReadContactAliasMap,
  writeContactAliasForUser: mockWriteContactAliasForUser,
  applyContactAliasesToConversation: vi.fn((conversation, aliases: Record<string, string>) => {
    const alias = conversation.contact ? aliases[conversation.contact.id] : null
    if (!alias || !conversation.contact) {
      return conversation
    }

    return {
      ...conversation,
      contact: {
        ...conversation.contact,
        name: alias,
      },
    }
  }),
}))

function makeRequest(body: unknown) {
  return { json: async () => body }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', mockFetch)
  mockReadContactAliasMap.mockResolvedValue({})
  mockWriteContactAliasForUser.mockResolvedValue(null)
  mockFetch.mockReset()
  process.env.ZAPI_INSTANCE_ID = 'test-instance'
  process.env.ZAPI_TOKEN = 'test-token'
  process.env.ZAPI_CLIENT_TOKEN = 'test-client-token'
})

describe('GET /api/inbox/private-conversations', () => {
  it('returns a saved contact preview and its open conversation', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: 'user-preview', email: 'financeiro@teste.com' },
      },
    })

    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'agent' }, error: null }),
        }
      }

      throw new Error(`Unexpected supabase table: ${table}`)
    })

    mockFetchAccessibleSquadIds.mockResolvedValue(['squad-fin'])
    mockReadContactAliasMap.mockResolvedValue({
      'contact-preview': 'Luiz Messias',
    })

    let conversationCalls = 0

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-preview',
                name: '+55 47 99753-9380',
                phone: '5547997539380',
                avatar_url: 'https://cdn.test/luiz.jpg',
                default_squad_id: 'squad-fin',
              },
            ],
            error: null,
          }),
        }
      }

      if (table === 'conversations') {
        conversationCalls += 1

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'conv-preview',
                status: 'open',
                squad_id: 'squad-fin',
                last_inbound_at: '2026-04-08T15:02:13.000Z',
                last_outbound_at: '2026-04-08T15:01:03.000Z',
                unread_count: 1,
              },
            ],
            error: null,
          }),
        }
      }

      if (table === 'squads') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'squad-fin', name: 'Financeiro' },
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { GET } = await import('../route')
    const response = await GET(
      new Request('http://localhost/api/inbox/private-conversations?phone=5547997539380&squadId=squad-fin')
    )

    expect(response.status).toBe(200)
    expect(response._data.found).toBe(true)
    expect(response._data.contact).toMatchObject({
      id: 'contact-preview',
      name: 'Luiz Messias',
      avatar_url: 'https://cdn.test/luiz.jpg',
    })
    expect(response._data.conversation).toMatchObject({
      id: 'conv-preview',
      squad_id: 'squad-fin',
    })
    expect(conversationCalls).toBe(1)
  })

  it('returns a whatsapp preview when the number is new in Elevax', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: 'user-preview', email: 'financeiro@teste.com' },
      },
    })

    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'agent' }, error: null }),
        }
      }

      throw new Error(`Unexpected supabase table: ${table}`)
    })

    mockFetchAccessibleSquadIds.mockResolvedValue(['squad-fin'])

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)

      if (url.includes('/profile-picture?phone=5511918695255')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({ link: 'https://cdn.test/novo-cliente.jpg' }),
        } as unknown as Response
      }

      if (url.includes('/chats/5511918695255')) {
        return {
          ok: true,
          json: vi.fn().mockResolvedValue({
            name: 'Joao Miguel',
            profileThumbnail: 'https://cdn.test/novo-cliente.jpg',
          }),
        } as unknown as Response
      }

      return {
        ok: false,
        json: vi.fn().mockResolvedValue({}),
      } as unknown as Response
    })

    const { GET } = await import('../route')
    const response = await GET(
      new Request('http://localhost/api/inbox/private-conversations?phone=5511918695255&squadId=squad-fin')
    )

    expect(response.status).toBe(200)
    expect(response._data.found).toBe(false)
    expect(response._data.previewContact).toMatchObject({
      id: 'preview:5511918695255',
      name: 'Joao Miguel',
      phone: '5511918695255',
      avatar_url: 'https://cdn.test/novo-cliente.jpg',
    })
  })
})

describe('POST /api/inbox/private-conversations', () => {
  it('creates a direct contact and an open conversation in the selected squad', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: 'user-1', email: 'financeiro@teste.com' },
      },
    })

    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'agent' }, error: null }),
        }
      }

      throw new Error(`Unexpected supabase table: ${table}`)
    })

    mockFetchAccessibleSquadIds.mockResolvedValue(['squad-1'])
    mockWriteContactAliasForUser.mockResolvedValue('Cliente Financeiro')
    mockReadContactAliasMap.mockResolvedValue({
      'contact-1': 'Cliente Financeiro',
    })

    let contactsCalls = 0
    let conversationsCalls = 0

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'squads') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'squad-1', name: 'Financeiro' },
            error: null,
          }),
        }
      }

      if (table === 'contacts') {
        contactsCalls += 1

        if (contactsCalls === 1) {
          return {
            select: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          }
        }

        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-1',
              name: 'Cliente Financeiro',
              phone: '5511999999999',
              avatar_url: null,
              default_squad_id: 'squad-1',
            },
            error: null,
          }),
        }
      }

      if (table === 'conversations') {
        conversationsCalls += 1

        if (conversationsCalls === 1) {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue({ data: [], error: null }),
          }
        }

        return {
          insert: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'conv-1',
              status: 'open',
              squad_id: 'squad-1',
              last_inbound_at: null,
              last_outbound_at: null,
              unread_count: 0,
            },
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        contactName: 'Cliente Financeiro',
        phone: '5511999999999',
        squadId: 'squad-1',
      }) as never
    )

    expect(response.status).toBe(201)
    expect(response._data.created).toBe(true)
    expect(response._data.createdContact).toBe(true)
    expect(response._data.conversation.contact.name).toBe('Cliente Financeiro')
    expect(response._data.conversation.squad.name).toBe('Financeiro')
  })

  it('reuses an existing open conversation in the selected squad', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: 'user-2', email: 'supervisor@teste.com' },
      },
    })

    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'supervisor' }, error: null }),
        }
      }

      throw new Error(`Unexpected supabase table: ${table}`)
    })

    mockFetchAccessibleSquadIds.mockResolvedValue(['squad-9'])
    mockWriteContactAliasForUser.mockResolvedValue('Contato Teste')
    mockReadContactAliasMap.mockResolvedValue({
      'contact-9': 'Contato Teste',
    })

    let contactsCalls = 0

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'squads') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'squad-9', name: 'Jaguar' },
            error: null,
          }),
        }
      }

      if (table === 'contacts') {
        contactsCalls += 1

        if (contactsCalls === 1) {
          return {
            select: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue({
              data: [
                {
                  id: 'contact-9',
                  name: 'Contato Teste',
                  phone: '5511888888888',
                  avatar_url: null,
                  default_squad_id: 'squad-9',
                },
              ],
              error: null,
            }),
          }
        }

        throw new Error('Unexpected extra contacts query')
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'conv-existing',
                status: 'open',
                squad_id: 'squad-9',
                last_inbound_at: '2026-04-08T12:00:00.000Z',
                last_outbound_at: null,
                unread_count: 2,
              },
            ],
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        contactName: 'Contato Teste',
        phone: '5511888888888',
        squadId: 'squad-9',
      }) as never
    )

    expect(response.status).toBe(200)
    expect(response._data.created).toBe(false)
    expect(response._data.createdContact).toBe(false)
    expect(response._data.conversation.id).toBe('conv-existing')
    expect(response._data.conversation.unread_count).toBe(2)
  })

  it('reuses an existing brazilian contact stored without the ninth digit', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: { id: 'user-3', email: 'financeiro@teste.com' },
      },
    })

    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'agent' }, error: null }),
        }
      }

      throw new Error(`Unexpected supabase table: ${table}`)
    })

    mockFetchAccessibleSquadIds.mockResolvedValue(['squad-fin'])
    mockReadContactAliasMap.mockResolvedValue({})

    let contactInsertCalled = false

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'squads') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: 'squad-fin', name: 'Financeiro' },
            error: null,
          }),
        }
      }

      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'contact-legacy',
                name: 'Luiz Messias',
                phone: '554797539380',
                avatar_url: null,
                default_squad_id: 'squad-fin',
              },
            ],
            error: null,
          }),
          insert: vi.fn().mockImplementation(() => {
            contactInsertCalled = true
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn(),
            }
          }),
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'contact-legacy',
              name: 'Luiz Messias',
              phone: '554797539380',
              avatar_url: null,
              default_squad_id: 'squad-fin',
            },
            error: null,
          }),
        }
      }

      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'conv-legacy',
                status: 'open',
                squad_id: 'squad-fin',
                last_inbound_at: '2026-04-08T15:02:13.000Z',
                last_outbound_at: '2026-04-08T15:01:03.000Z',
                unread_count: 1,
              },
            ],
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        contactName: 'Luiz Messias',
        phone: '5547997539380',
        squadId: 'squad-fin',
      }) as never
    )

    expect(response.status).toBe(200)
    expect(response._data.created).toBe(false)
    expect(response._data.createdContact).toBe(false)
    expect(response._data.conversation.id).toBe('conv-legacy')
    expect(contactInsertCalled).toBe(false)
  })
})
