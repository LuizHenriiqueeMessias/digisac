import type { MessageRow } from '@/types/inbox'
import { isStickerMessage, parseMessageBody, resolveMessageDirection } from './message-format'

export type ForwardMediaType = 'image' | 'audio' | 'video' | 'document'

export type ForwardMessagePayload = {
  text: string
  displayText: string
  mediaUrl?: string
  mediaType?: ForwardMediaType
  caption?: string
  fileName?: string
  mimeType?: string
}

const FORWARDABLE_MEDIA_TYPES = new Set<string>(['image', 'audio', 'video', 'document'])

function sanitizeForwardText(value: string): string {
  return value.replace(/@todos\b/gi, 'Todos').trim()
}

function getDisplayBody(message: MessageRow): string {
  const direction = resolveMessageDirection(message)
  return sanitizeForwardText(parseMessageBody(message.body, direction).displayBody)
}

function getForwardMediaType(message: MessageRow): ForwardMediaType | null {
  if (!message.media_url || !message.media_type || isStickerMessage(message)) {
    return null
  }

  return FORWARDABLE_MEDIA_TYPES.has(message.media_type)
    ? (message.media_type as ForwardMediaType)
    : null
}

function getFileNameFromUrl(mediaUrl: string | null | undefined): string | null {
  const trimmed = mediaUrl?.trim() ?? ''
  if (!trimmed) {
    return null
  }

  try {
    const pathname = new URL(trimmed).pathname
    const fileName = decodeURIComponent(pathname.split('/').pop() ?? '').trim()
    return fileName || null
  } catch {
    const fileName = trimmed.split('/').pop()?.split('?')[0]?.trim() ?? ''
    return fileName || null
  }
}

function getForwardDocumentFileName(message: MessageRow, displayBody: string): string {
  return displayBody || getFileNameFromUrl(message.media_url) || 'arquivo'
}

export function buildForwardMessagePayload(message: MessageRow): ForwardMessagePayload | null {
  const displayBody = getDisplayBody(message)
  const mediaType = getForwardMediaType(message)

  if (mediaType && message.media_url) {
    const payload: ForwardMessagePayload = {
      text: displayBody,
      displayText: displayBody,
      mediaUrl: message.media_url,
      mediaType,
    }

    if (mediaType !== 'audio') {
      payload.caption = displayBody
    }

    if (mediaType === 'document') {
      payload.fileName = getForwardDocumentFileName(message, displayBody)
    }

    return payload
  }

  if (displayBody) {
    return {
      text: displayBody,
      displayText: displayBody,
    }
  }

  return null
}

export function isForwardableMessage(message: MessageRow): boolean {
  return Boolean(buildForwardMessagePayload(message))
}

export function getForwardPreviewText(message: MessageRow): string {
  const displayBody = getDisplayBody(message)
  if (displayBody) {
    return displayBody
  }

  const mediaType = getForwardMediaType(message)
  switch (mediaType) {
    case 'image':
      return 'Imagem'
    case 'audio':
      return 'Audio'
    case 'video':
      return 'Video'
    case 'document':
      return getForwardDocumentFileName(message, '')
    default:
      return 'Mensagem sem encaminhamento disponivel'
  }
}
