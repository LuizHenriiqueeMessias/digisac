export type RetryableOutboundMediaType = 'image' | 'audio' | 'video' | 'document' | null

export type ZapiRetryRequest = {
  endpointPath: string
  payload: Record<string, unknown>
}

const DOCUMENT_EXTENSION_BY_URL_EXTENSION: Record<string, string> = {
  pdf: 'pdf',
  doc: 'doc',
  docx: 'docx',
  xls: 'xls',
  xlsx: 'xlsx',
  ppt: 'ppt',
  pptx: 'pptx',
  txt: 'txt',
  csv: 'csv',
  xml: 'xml',
  zip: 'zip',
  json: 'json',
  html: 'html',
}

function getUrlPathname(value: string): string {
  try {
    return new URL(value).pathname
  } catch {
    return value
  }
}

function getUrlExtension(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) {
    return null
  }

  const pathname = getUrlPathname(trimmed)
  const fileName = pathname.split('/').pop()?.split('?')[0]?.trim() ?? ''
  const extension = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() : null
  return extension?.replace(/[^a-z0-9]/g, '') || null
}

function getDocumentExtension(mediaUrl: string): string {
  const extension = getUrlExtension(mediaUrl)
  return extension ? DOCUMENT_EXTENSION_BY_URL_EXTENSION[extension] ?? extension : 'bin'
}

function getDocumentFileName(mediaUrl: string): string {
  const pathname = getUrlPathname(mediaUrl)
  const fileName = decodeURIComponent(pathname.split('/').pop()?.split('?')[0]?.trim() ?? '')

  if (!fileName) {
    return 'arquivo'
  }

  const extension = getUrlExtension(fileName)
  if (!extension) {
    return fileName
  }

  const suffix = `.${extension}`
  return fileName.toLowerCase().endsWith(suffix)
    ? fileName.slice(0, -suffix.length) || 'arquivo'
    : fileName
}

export function extractZapiMessageId(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const response = value as { messageId?: unknown; zaapId?: unknown; id?: unknown }
  const messageId = response.messageId ?? response.zaapId ?? response.id
  return typeof messageId === 'string' && messageId.trim() ? messageId.trim() : null
}

export function buildZapiRetryRequest(params: {
  phone: string
  body: string
  mediaType: string | null
  mediaUrl: string | null
}): ZapiRetryRequest {
  const phone = params.phone.trim()
  const body = params.body.trim()
  const mediaUrl = params.mediaUrl?.trim() || null

  if (!phone) {
    throw new Error('RECIPIENT_PHONE_MISSING')
  }

  if (!params.mediaType) {
    if (!body) {
      throw new Error('MESSAGE_BODY_MISSING')
    }

    return {
      endpointPath: '/send-text',
      payload: {
        phone,
        message: body,
      },
    }
  }

  if (!mediaUrl) {
    throw new Error('MEDIA_URL_MISSING')
  }

  if (params.mediaType === 'image') {
    return {
      endpointPath: '/send-image',
      payload: {
        phone,
        image: mediaUrl,
        imageUrl: mediaUrl,
        ...(body && { caption: body }),
      },
    }
  }

  if (params.mediaType === 'audio') {
    return {
      endpointPath: '/send-audio',
      payload: {
        phone,
        audio: mediaUrl,
        audioUrl: mediaUrl,
      },
    }
  }

  if (params.mediaType === 'video') {
    return {
      endpointPath: '/send-video',
      payload: {
        phone,
        video: mediaUrl,
        ...(body && { caption: body }),
        async: true,
      },
    }
  }

  if (params.mediaType === 'document') {
    const documentExtension = getDocumentExtension(mediaUrl)

    return {
      endpointPath: `/send-document/${documentExtension}`,
      payload: {
        phone,
        document: mediaUrl,
        fileName: getDocumentFileName(mediaUrl),
        ...(body && { caption: body }),
      },
    }
  }

  throw new Error('UNSUPPORTED_MEDIA_TYPE')
}
