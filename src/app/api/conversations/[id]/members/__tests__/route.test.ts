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

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({
    data: {
      user: { id: 'user-1', email: 'agent@teste.com' },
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
})

describe('GET /api/conversations/[id]/members', () => {
  it('rejects users without access to the conversation squad', async () => {
    mockUserHasConversationAccess.mockResolvedValue(false)
    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'conv-1', squad_id: 'squad-other', contact_id: 'contact-1' },
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { GET } = await import('../route')
    const response = await GET(
      {} as never,
      { params: Promise.resolve({ id: 'conv-1' }) }
    )

    expect(response.status).toBe(403)
    expect(response._data).toEqual({ error: 'Forbidden' })
    expect(mockUserHasConversationAccess).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      'agent',
      { id: 'conv-1', squad_id: 'squad-other', contact_id: 'contact-1' },
      { userEmail: 'agent@teste.com' }
    )
  })

  it('returns member display names when the user can access the conversation', async () => {
    mockUserHasConversationAccess.mockResolvedValue(true)
    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'conversations') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: 'conv-1', squad_id: 'squad-1', contact_id: 'contact-1' },
            error: null,
          }),
        }
      }

      if (table === 'squad_members') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({
            data: [
              {
                user_id: 'user-1',
                role: 'agent',
                profiles: { user_id: 'user-1', full_name: 'Agente Um' },
              },
              {
                user_id: 'user-2',
                role: 'agent',
                profiles: { user_id: 'user-2', full_name: null },
              },
            ],
            error: null,
          }),
        }
      }

      throw new Error(`Unexpected admin table: ${table}`)
    })

    const { GET } = await import('../route')
    const response = await GET(
      {} as never,
      { params: Promise.resolve({ id: 'conv-1' }) }
    )

    expect(response.status).toBe(200)
    expect(response._data).toEqual([
      { userId: 'user-1', fullName: 'Agente Um' },
      { userId: 'user-2', fullName: 'Atendente' },
    ])
  })
})
