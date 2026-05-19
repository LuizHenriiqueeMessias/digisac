import { NextRequest, NextResponse } from 'next/server'
import {
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiHeaders,
} from '@/lib/zapi/accounts'

function isZApiAssetUrl(url: URL): boolean {
  return url.hostname === 'api.z-api.io' || url.hostname.endsWith('.z-api.io')
}

export async function GET(request: NextRequest) {
  const sourceUrl = request.nextUrl.searchParams.get('url')

  if (!sourceUrl) {
    return NextResponse.json({ error: 'Missing url' }, { status: 400 })
  }

  try {
    const parsedUrl = new URL(sourceUrl)
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return new NextResponse(null, { status: 400 })
    }

    const headers = new Headers({
      'User-Agent': 'Mozilla/5.0',
      'Accept': 'image/*,*/*;q=0.8',
      'Referer': parsedUrl.origin,
    })

    if (isZApiAssetUrl(parsedUrl)) {
      const zapiAccount = getZapiAccountConfig()
      if (zapiAccount) {
        Object.entries(getZapiHeaders(zapiAccount)).forEach(([key, value]) => {
          headers.set(key, value)
        })
      }
    }

    const response = await fetchZapiWithClientTokenFallback(sourceUrl, {
      headers,
      cache: 'no-store',
    })

    if (!response.ok) {
      return new NextResponse(null, { status: 404 })
    }

    const contentType = response.headers.get('content-type') ?? 'image/jpeg'

    // Reject non-image responses. Z-API sometimes replies HTTP 200 with a
    // JSON error body (e.g. `{"error":"NOT_FOUND",...}`) when the avatar URL
    // token has expired or the contact no longer has a photo. Without this
    // guard, the JSON gets served to the browser with image headers and the
    // <img> renders as a broken icon. Returning 404 instead lets the Avatar
    // component fall back to the colored initials.
    if (!contentType.startsWith('image/')) {
      return new NextResponse(null, { status: 404 })
    }

    const body = await response.arrayBuffer()

    // Reject suspiciously small images (< 500 bytes). Expired Z-API CDN URLs
    // sometimes return HTTP 200 with a black 1×1 pixel placeholder rather than
    // a 4xx error. Serving that placeholder makes the Avatar component display
    // a solid black circle instead of the initials fallback.
    if (body.byteLength < 500) {
      return new NextResponse(null, { status: 404 })
    }

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=604800',
        'CDN-Cache-Control': 'public, max-age=3600, stale-while-revalidate=604800',
        'Vercel-CDN-Cache-Control': 'public, max-age=3600, stale-while-revalidate=604800',
      },
    })
  } catch {
    return new NextResponse(null, { status: 404 })
  }
}
