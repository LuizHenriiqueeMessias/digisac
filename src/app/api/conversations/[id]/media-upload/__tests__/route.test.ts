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
const mockCreateSignedUploadUrl = vi.fn()
const mockGetPublicUrl = vi.fn()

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
    storage: {
      from: vi.fn(() => ({
        createSignedUploadUrl: mockCreateSignedUploadUrl,
        getPublicUrl: mockGetPublicUrl,
      })),
    },
  })),
}))

function makeRequest(body: unknown) {
  return {
    json: async () => body,
  }
}

function makeParams(id = 'conv-1') {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'admin@example.com' } } })
  mockCreateSignedUploadUrl.mockResolvedValue({
    data: {
      path: 'outbound/conv-1/upload.pdf',
      token: 'signed-token',
      signedUrl: 'https://example.com/signed',
    },
    error: null,
  })
  mockGetPublicUrl.mockReturnValue({
    data: { publicUrl: 'https://example.com/storage/v1/object/public/media/outbound/conv-1/upload.pdf' },
  })
})

describe('POST /api/conversations/[id]/media-upload', () => {
  it('creates a signed upload ticket for a 10MB pdf without receiving the file body', async () => {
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

      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { role: 'admin' }, error: null }),
        }
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      }
    })

    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        fileName: 'guia.pdf',
        mimeType: 'application/pdf',
        size: 10 * 1024 * 1024,
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(200)
    expect(mockCreateSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^outbound\/conv-1\/.+\.pdf$/))
    expect(response._data).toMatchObject({
      bucket: 'media',
      path: 'outbound/conv-1/upload.pdf',
      token: 'signed-token',
      publicUrl: 'https://example.com/storage/v1/object/public/media/outbound/conv-1/upload.pdf',
    })
  })

  it('rejects files over 100MB before creating a signed upload url', async () => {
    const { POST } = await import('../route')
    const response = await POST(
      makeRequest({
        fileName: 'gigante.pdf',
        mimeType: 'application/pdf',
        size: 101 * 1024 * 1024,
      }) as never,
      makeParams() as never
    )

    expect(response.status).toBe(400)
    expect(mockCreateSignedUploadUrl).not.toHaveBeenCalled()
  })
})
