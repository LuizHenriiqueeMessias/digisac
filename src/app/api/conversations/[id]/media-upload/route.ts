import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'

const MAX_ATTACHMENT_SIZE_MB = 100
const MAX_ATTACHMENT_SIZE = MAX_ATTACHMENT_SIZE_MB * 1024 * 1024
const MEDIA_BUCKET = 'media'

const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/json': 'json',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

type UploadRequestBody = {
  fileName?: unknown
  mimeType?: unknown
  size?: unknown
}

type ConversationAccessRow = {
  id: string
  squad_id: string | null
  contact_id: string | null
  assigned_user_id?: string | null
}

function getFileNameExtension(fileName: string | null | undefined): string | null {
  const trimmed = fileName?.trim() ?? ''
  if (!trimmed.includes('.')) {
    return null
  }

  const extension = trimmed.split('.').pop()?.trim().toLowerCase() ?? ''
  return extension || null
}

function sanitizeExtension(value: string | null | undefined): string {
  const normalized = value?.trim().toLowerCase().replace(/[^a-z0-9]/g, '') ?? ''
  return normalized || 'bin'
}

function resolveExtension(fileName: string, mimeType: string | null): string {
  return sanitizeExtension(
    getFileNameExtension(fileName) ??
    (mimeType ? EXTENSION_BY_MIME_TYPE[mimeType.toLowerCase()] : null)
  )
}

function parseUploadBody(body: UploadRequestBody): {
  fileName: string
  mimeType: string | null
  size: number
} {
  const fileName = typeof body.fileName === 'string' && body.fileName.trim()
    ? body.fileName.trim()
    : 'arquivo'
  const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim()
    ? body.mimeType.trim()
    : null
  const size = typeof body.size === 'number' ? body.size : Number(body.size)

  if (!Number.isFinite(size) || size <= 0) {
    throw new Error('INVALID_SIZE')
  }

  if (size > MAX_ATTACHMENT_SIZE) {
    throw new Error('FILE_TOO_LARGE')
  }

  return { fileName, mimeType, size }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: conversationId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let uploadRequest: ReturnType<typeof parseUploadBody>
  try {
    uploadRequest = parseUploadBody(await request.json() as UploadRequestBody)
  } catch (error) {
    if (error instanceof Error && error.message === 'FILE_TOO_LARGE') {
      return NextResponse.json({ error: 'Arquivo muito grande. Tamanho maximo: 100MB' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Arquivo invalido' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id')
    .eq('id', conversationId)
    .single()

  if (conversationError || !conversation) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const userRole = resolveAppRole(profile?.role, user.email)
  const hasAccess = await userHasConversationAccess(
    admin,
    user.id,
    userRole,
    conversation as ConversationAccessRow
  )

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const extension = resolveExtension(uploadRequest.fileName, uploadRequest.mimeType)
  const storagePath = `outbound/${conversationId}/${crypto.randomUUID()}.${extension}`
  const { data: signedUpload, error: signedUploadError } = await admin.storage
    .from(MEDIA_BUCKET)
    .createSignedUploadUrl(storagePath)

  if (signedUploadError || !signedUpload) {
    return NextResponse.json(
      { error: 'Falha ao preparar upload do arquivo', detail: signedUploadError?.message },
      { status: 500 }
    )
  }

  const { data: publicUrl } = admin.storage.from(MEDIA_BUCKET).getPublicUrl(storagePath)

  return NextResponse.json({
    bucket: MEDIA_BUCKET,
    path: signedUpload.path,
    token: signedUpload.token,
    publicUrl: publicUrl.publicUrl,
  })
}
