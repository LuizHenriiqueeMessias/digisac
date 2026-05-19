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
const mockUserHasConversationAccess = vi.fn()
const mockWriteContactAliasForUser = vi.fn()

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
  userHasConversationAccess: mockUserHasConversationAccess,
}))

vi.mock('@/lib/inbox/contact-aliases', () => ({
  writeContactAliasForUser: mockWriteContactAliasForUser,
}))

function makeRequest(body: unknown) {
  return { json: async () => body }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUserHasConversationAccess.mockResolvedValue(true)
  mockWriteContactAliasForUser.mockResolvedValue(null)
})

describe('PATCH /api/conversations/[id]/contact-alias', () => {
  it('stores a private alias only for the current user and returns the display name', async () => {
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

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'conv-1',
              squad_id: 'squad-1',
              contact: {
                id: 'contact-1',
                name: 'Nome Global',
                phone: '5511999999999',
                avatar_url: null,
              },
            },
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    mockWriteContactAliasForUser.mockResolvedValue('Cliente VIP')

    const { PATCH } = await import('../route')
    const response = await PATCH(
      makeRequest({ aliasName: 'Cliente VIP' }) as never,
      { params: Promise.resolve({ id: 'conv-1' }) }
    )

    expect(response.status).toBe(200)
    expect(response._data.aliasName).toBe('Cliente VIP')
    expect(response._data.displayName).toBe('Cliente VIP')
    expect(mockWriteContactAliasForUser).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      'contact-1',
      'Cliente VIP'
    )
  })

  it('rejects group conversations for private aliases', async () => {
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

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: 'conv-group',
              squad_id: 'squad-9',
              contact: {
                id: 'contact-group',
                name: 'Grupo Financeiro',
                phone: '120363422835024985-group',
                avatar_url: null,
              },
            },
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { PATCH } = await import('../route')
    const response = await PATCH(
      makeRequest({ aliasName: 'Nao deve salvar' }) as never,
      { params: Promise.resolve({ id: 'conv-group' }) }
    )

    expect(response.status).toBe(400)
    expect(mockWriteContactAliasForUser).not.toHaveBeenCalled()
  })
})
