import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((body, init) => ({ _data: body, status: init?.status ?? 200 })),
  },
}))

vi.mock('server-only', () => ({}))

const mockGetUser = vi.fn()
const mockAdminFrom = vi.fn()
const mockSupabaseFrom = vi.fn()
const mockFetch = vi.fn()

vi.stubGlobal('fetch', mockFetch)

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

function makeRequest(body: unknown) {
  return {
    json: async () => body,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ZAPI_TIKTOK_INSTANCE_ID', 'tiktok-instance')
  vi.stubEnv('ZAPI_TIKTOK_TOKEN', 'tiktok-token')
  vi.stubEnv('ZAPI_TIKTOK_CLIENT_TOKEN', 'client-token')
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  mockSupabaseFrom.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: { role: 'admin' }, error: null }),
  })
})

describe('POST /api/groups/sync-avatars', () => {
  it('uses profile-picture as avatar fallback when chats has no thumbnail', async () => {
    const updateMock = vi.fn(() => ({
      eq: vi.fn().mockReturnThis(),
    }))
    const finalEqMock = vi.fn().mockResolvedValue({ error: null })
    updateMock.mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: finalEqMock,
      }),
    })

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'support_accounts') {
        return {
          select: vi.fn().mockResolvedValue({
            data: [{ id: '00000000-0000-0000-0000-000000000002', slug: 'tiktok' }],
            error: null,
          }),
        }
      }

      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { name: 'Grupo TikTok 2907', avatar_url: null },
            error: null,
          }),
          update: updateMock,
        }
      }

      return {}
    })

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/group-metadata/')) {
        return {
          ok: true,
          json: async () => ({ subject: 'SG Tiktok - alinebiavattishop' }),
        }
      }

      if (url.includes('/chats/')) {
        return {
          ok: true,
          json: async () => ({ error: 'Chat not found, try again' }),
        }
      }

      if (url.includes('/profile-picture')) {
        return {
          ok: true,
          json: async () => ({ link: 'https://pps.whatsapp.net/group.jpg' }),
        }
      }

      throw new Error(`Unexpected URL ${url}`)
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({
      contacts: [{
        phone: '120363425665932907-group',
        supportAccountId: '00000000-0000-0000-0000-000000000002',
      }],
      force: true,
    }) as never)

    expect(response.status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith({
      avatar_url: 'https://pps.whatsapp.net/group.jpg',
      name: 'SG Tiktok - alinebiavattishop',
    })
    expect(response._data).toMatchObject({
      updatedCount: 1,
      contacts: [{
        phone: '120363425665932907-group',
        name: 'SG Tiktok - alinebiavattishop',
        avatar_url: 'https://pps.whatsapp.net/group.jpg',
        support_account_id: '00000000-0000-0000-0000-000000000002',
      }],
    })
  })

  it('normalizes literal null avatars instead of keeping a broken image url', async () => {
    const updateMock = vi.fn(() => ({
      eq: vi.fn().mockReturnThis(),
    }))
    const finalEqMock = vi.fn().mockResolvedValue({ error: null })
    updateMock.mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: finalEqMock,
      }),
    })

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === 'support_accounts') {
        return {
          select: vi.fn().mockResolvedValue({
            data: [{ id: '00000000-0000-0000-0000-000000000002', slug: 'tiktok' }],
            error: null,
          }),
        }
      }

      if (table === 'contacts') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { name: 'Grupo TikTok 2908', avatar_url: 'null' },
            error: null,
          }),
          update: updateMock,
        }
      }

      return {}
    })

    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('/group-metadata/')) {
        return {
          ok: true,
          json: async () => ({ subject: 'Grupo TikTok 2908' }),
        }
      }

      if (url.includes('/chats/')) {
        return {
          ok: true,
          json: async () => ({ isGroup: true, profileThumbnail: 'null' }),
        }
      }

      if (url.includes('/profile-picture')) {
        return {
          ok: true,
          json: async () => ({ link: 'null' }),
        }
      }

      throw new Error(`Unexpected URL ${url}`)
    })

    const { POST } = await import('../route')
    const response = await POST(makeRequest({
      contacts: [{
        phone: '120363425665932908-group',
        supportAccountId: '00000000-0000-0000-0000-000000000002',
      }],
    }) as never)

    expect(response.status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith({
      avatar_url: null,
      name: 'Grupo TikTok 2908',
    })
    expect(response._data).toMatchObject({
      updatedCount: 1,
      contacts: [{
        phone: '120363425665932908-group',
        name: 'Grupo TikTok 2908',
        avatar_url: null,
        support_account_id: '00000000-0000-0000-0000-000000000002',
      }],
    })
  })
})
