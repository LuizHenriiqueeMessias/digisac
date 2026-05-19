import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock supabase admin client
const mockUpload = vi.fn()
const mockGetPublicUrl = vi.fn()
const mockFrom = vi.fn()

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    storage: {
      from: mockFrom,
    },
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mockFrom.mockReturnValue({
    upload: mockUpload,
    getPublicUrl: mockGetPublicUrl,
  })
})

describe('uploadMediaFromUrl', () => {
  it('returns public URL string on successful fetch + upload', async () => {
    const mockBuffer = new ArrayBuffer(100)
    const mockResponse = {
      ok: true,
      headers: { get: vi.fn().mockReturnValue('1024') },
      arrayBuffer: vi.fn().mockResolvedValue(mockBuffer),
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse))

    mockUpload.mockResolvedValue({ error: null })
    mockGetPublicUrl.mockReturnValue({
      data: { publicUrl: 'https://proj.supabase.co/storage/v1/object/public/media/test-path' },
    })

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/image.jpg',
      'conv-1/msg-1.jpeg',
      'image/jpeg'
    )

    expect(result).toBe('https://proj.supabase.co/storage/v1/object/public/media/test-path')
    expect(mockUpload).toHaveBeenCalledWith(
      'conv-1/msg-1.jpeg',
      mockBuffer,
      { contentType: 'image/jpeg', upsert: false }
    )
  })

  it('retries transient remote fetch failures before uploading media', async () => {
    const mockBuffer = new ArrayBuffer(100)
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('connect timeout'))
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: vi.fn().mockReturnValue('1024') },
        arrayBuffer: vi.fn().mockResolvedValue(mockBuffer),
      })
    vi.stubGlobal('fetch', fetchMock)

    mockUpload.mockResolvedValue({ error: null })
    mockGetPublicUrl.mockReturnValue({
      data: { publicUrl: 'https://proj.supabase.co/storage/v1/object/public/media/doc.pdf' },
    })

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/doc.pdf',
      'conv-1/msg-doc.pdf',
      'application/pdf'
    )

    expect(result).toBe('https://proj.supabase.co/storage/v1/object/public/media/doc.pdf')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(mockUpload).toHaveBeenCalledTimes(1)
  })

  it('retries transient storage upload failures before returning the public URL', async () => {
    const mockBuffer = new ArrayBuffer(100)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: vi.fn().mockReturnValue('1024') },
      arrayBuffer: vi.fn().mockResolvedValue(mockBuffer),
    }))

    mockUpload
      .mockResolvedValueOnce({ error: { message: 'Bad Gateway' } })
      .mockResolvedValueOnce({ error: null })
    mockGetPublicUrl.mockReturnValue({
      data: { publicUrl: 'https://proj.supabase.co/storage/v1/object/public/media/doc.pdf' },
    })

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/doc.pdf',
      'conv-1/msg-doc.pdf',
      'application/pdf'
    )

    expect(result).toBe('https://proj.supabase.co/storage/v1/object/public/media/doc.pdf')
    expect(mockUpload).toHaveBeenCalledTimes(2)
  })

  it('returns null when remote fetch returns non-200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      headers: { get: vi.fn().mockReturnValue(null) },
    }))

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/missing.jpg',
      'conv-1/msg-2.jpeg',
      'image/jpeg'
    )

    expect(result).toBeNull()
    expect(mockUpload).not.toHaveBeenCalled()
  })

  it('returns null when Content-Length exceeds 50MB', async () => {
    const FIFTY_MB_PLUS_ONE = 52428801
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: vi.fn().mockReturnValue(String(FIFTY_MB_PLUS_ONE)) },
      arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
    }))

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/huge.mp4',
      'conv-1/msg-3.mp4',
      'video/mp4'
    )

    expect(result).toBeNull()
    expect(mockUpload).not.toHaveBeenCalled()
  })

  it('returns public URL when Storage upload throws "already exists" error (idempotent retry)', async () => {
    const mockBuffer = new ArrayBuffer(100)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: vi.fn().mockReturnValue('1024') },
      arrayBuffer: vi.fn().mockResolvedValue(mockBuffer),
    }))

    mockUpload.mockResolvedValue({ error: { message: 'The resource already exists' } })
    mockGetPublicUrl.mockReturnValue({
      data: { publicUrl: 'https://proj.supabase.co/storage/v1/object/public/media/conv-1/msg-4.jpeg' },
    })

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/dup.jpg',
      'conv-1/msg-4.jpeg',
      'image/jpeg'
    )

    expect(result).toBe('https://proj.supabase.co/storage/v1/object/public/media/conv-1/msg-4.jpeg')
    expect(mockGetPublicUrl).toHaveBeenCalledWith('conv-1/msg-4.jpeg')
  })

  it('returns null when Storage upload throws unexpected error', async () => {
    const mockBuffer = new ArrayBuffer(100)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: vi.fn().mockReturnValue('1024') },
      arrayBuffer: vi.fn().mockResolvedValue(mockBuffer),
    }))

    mockUpload.mockResolvedValue({ error: { message: 'Internal server error' } })

    const { uploadMediaFromUrl } = await import('./mediaUpload.js')
    const result = await uploadMediaFromUrl(
      'https://z-api.io/tmp/fail.jpg',
      'conv-1/msg-5.jpeg',
      'image/jpeg'
    )

    expect(result).toBeNull()
    expect(mockGetPublicUrl).not.toHaveBeenCalled()
  })
})
