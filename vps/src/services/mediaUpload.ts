import { supabaseAdmin } from '../lib/supabase.js'

const MAX_MEDIA_SIZE = 50 * 1024 * 1024 // 50MB
const MEDIA_FETCH_TIMEOUT_MS = 15000
const MEDIA_UPLOAD_RETRY_DELAYS_MS =
  process.env.NODE_ENV === 'test' ? [0, 1, 1] : [0, 750, 2000]

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isAlreadyExistsStorageError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message?.toLowerCase().includes('already exists'))
}

function shouldRetryFetchStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

async function fetchMediaBuffer(remoteUrl: string): Promise<ArrayBuffer | null> {
  let lastError: unknown = null

  for (const [index, delayMs] of MEDIA_UPLOAD_RETRY_DELAYS_MS.entries()) {
    if (delayMs > 0) {
      await wait(delayMs)
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), MEDIA_FETCH_TIMEOUT_MS)

    try {
      const response = await fetch(remoteUrl, { signal: controller.signal })
      clearTimeout(timeout)

      if (!response.ok) {
        console.warn(`Media fetch failed (${response.status}): ${remoteUrl}`)
        if (!shouldRetryFetchStatus(response.status)) {
          return null
        }
        lastError = new Error(`HTTP ${response.status}`)
        continue
      }

      const contentLength = Number(response.headers.get('content-length') ?? 0)
      if (contentLength > MAX_MEDIA_SIZE) {
        console.warn(`Media too large (${contentLength} bytes), skipping upload`)
        return null
      }

      return await response.arrayBuffer()
    } catch (error) {
      clearTimeout(timeout)
      lastError = error
      const isLastAttempt = index === MEDIA_UPLOAD_RETRY_DELAYS_MS.length - 1
      if (!isLastAttempt) {
        console.warn('Media fetch failed; retrying', {
          remoteUrl,
          attempt: index + 1,
          err: error,
        })
      }
    }
  }

  console.error('Media fetch failed after retries', { remoteUrl, err: lastError })
  return null
}

export async function uploadMediaFromUrl(
  remoteUrl: string,
  storagePath: string,
  mimeType: string
): Promise<string | null> {
  const buffer = await fetchMediaBuffer(remoteUrl)
  if (!buffer) {
    return null
  }

  let lastError: unknown = null
  for (const [index, delayMs] of MEDIA_UPLOAD_RETRY_DELAYS_MS.entries()) {
    if (delayMs > 0) {
      await wait(delayMs)
    }

    try {
      const { error } = await supabaseAdmin.storage
        .from('media')
        .upload(storagePath, buffer, { contentType: mimeType, upsert: false })

      if (!error || isAlreadyExistsStorageError(error)) {
        const { data } = supabaseAdmin.storage.from('media').getPublicUrl(storagePath)
        return data.publicUrl
      }

      lastError = error
    } catch (err) {
      lastError = err
    }

    const isLastAttempt = index === MEDIA_UPLOAD_RETRY_DELAYS_MS.length - 1
    if (!isLastAttempt) {
      console.warn('Media storage upload failed; retrying', {
        storagePath,
        attempt: index + 1,
        err: lastError,
      })
    }
  }

  console.error('uploadMediaFromUrl failed', { storagePath, err: lastError })
  return null
}
