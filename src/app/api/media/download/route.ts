import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const EXTENSION_BY_MIME_LIKE_SUFFIX: Record<string, string> = {
  'msword': 'doc',
  'vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'vnd.ms-excel': 'xls',
  'vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'vnd.ms-powerpoint': 'ppt',
  'vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  zip: 'application/zip',
}

function normalizeDocumentFileName(value: string | null | undefined): string {
  const trimmed = value?.replace(/\s+/g, ' ').trim() || 'arquivo'
  const lower = trimmed.toLowerCase()

  for (const [mimeLikeSuffix, extension] of Object.entries(EXTENSION_BY_MIME_LIKE_SUFFIX)) {
    const suffix = `.${mimeLikeSuffix}`
    if (lower.endsWith(suffix)) {
      const baseName = trimmed.slice(0, -suffix.length).replace(/\.+$/g, '').trim() || 'arquivo'
      return `${baseName}.${extension}`
    }
  }

  return trimmed
}

function getFileExtension(fileName: string): string | null {
  const extension = fileName.match(/\.([a-z0-9]{1,12})$/i)?.[1]?.toLowerCase()
  return extension ?? null
}

function getAsciiFileName(fileName: string): string {
  const ascii = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]+/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .trim()

  return ascii || 'arquivo'
}

function encodeRFC5987(value: string): string {
  return encodeURIComponent(value)
    .replace(/['()]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, '%2A')
}

function isAllowedStorageUrl(url: URL): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!supabaseUrl) {
    return false
  }

  try {
    const allowedOrigin = new URL(supabaseUrl).origin
    return (
      url.origin === allowedOrigin &&
      url.pathname.includes('/storage/v1/object/public/media/')
    )
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rawUrl = request.nextUrl.searchParams.get('url')
  const rawFileName = request.nextUrl.searchParams.get('filename')

  if (!rawUrl) {
    return NextResponse.json({ error: 'URL ausente.' }, { status: 400 })
  }

  let mediaUrl: URL
  try {
    mediaUrl = new URL(rawUrl)
  } catch {
    return NextResponse.json({ error: 'URL invalida.' }, { status: 400 })
  }

  if (mediaUrl.protocol !== 'https:' && mediaUrl.protocol !== 'http:') {
    return NextResponse.json({ error: 'URL invalida.' }, { status: 400 })
  }

  if (!isAllowedStorageUrl(mediaUrl)) {
    return NextResponse.redirect(mediaUrl)
  }

  const fallbackFileName = decodeURIComponent(mediaUrl.pathname.split('/').pop() ?? 'arquivo')
  const fileName = normalizeDocumentFileName(rawFileName || fallbackFileName)
  const extension = getFileExtension(fileName)

  const response = await fetch(mediaUrl, { cache: 'no-store' })
  if (!response.ok) {
    return NextResponse.json({ error: 'Falha ao baixar arquivo.' }, { status: 502 })
  }

  const contentType =
    response.headers.get('content-type') ||
    (extension ? CONTENT_TYPE_BY_EXTENSION[extension] : null) ||
    'application/octet-stream'
  const buffer = await response.arrayBuffer()
  const asciiFileName = getAsciiFileName(fileName)

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(buffer.byteLength),
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodeRFC5987(fileName)}`,
    },
  })
}
