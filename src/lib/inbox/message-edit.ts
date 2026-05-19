import type { MessageRow } from '@/types/inbox'
import {
  FORWARDED_MESSAGE_SENTINEL,
  parseMessageBody,
  stripForwardedMessageSentinel,
} from './message-format'

export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000
export const MESSAGE_EDIT_MAX_LENGTH = 4096

type EditableMessage = Pick<
  MessageRow,
  'body' | 'direction' | 'status' | 'created_at' | 'external_id' | 'media_type' | 'media_url'
>

type BodyParts = {
  prefix: string
  content: string
}

type EditedOutboundBodies = {
  persistedBody: string
  transportBody: string
}

function normalizeEditText(value: string | null | undefined): string {
  return (value ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
}

function splitOutboundPrefix(body: string): BodyParts {
  const match = body.match(/^\*([^*\n]+?)(?::\*|\*:)\s*/)

  if (!match) {
    return {
      prefix: '',
      content: body.trimStart(),
    }
  }

  let prefix = match[0]
  if (prefix && !/\s$/.test(prefix)) {
    prefix = `${prefix} `
  }

  return {
    prefix,
    content: body.slice(match[0].length).trimStart(),
  }
}

function splitForwardedPrefix(content: string): BodyParts {
  const stripped = stripForwardedMessageSentinel(content)

  if (!stripped.isForwarded) {
    return {
      prefix: '',
      content,
    }
  }

  return {
    prefix: `${FORWARDED_MESSAGE_SENTINEL}\n`,
    content: stripped.body.trimStart(),
  }
}

function splitReplyPrefix(content: string): BodyParts {
  const lines = content.split(/\r?\n/)
  const header = lines[0]?.trim()
  const hasExplicitReplyHeader = Boolean(header?.match(/^\*Respondendo a .+:\*$/))
  const quoteIndex = hasExplicitReplyHeader ? 1 : 0
  const quote = lines[quoteIndex]?.trim()

  if (!quote?.startsWith('>')) {
    return {
      prefix: '',
      content,
    }
  }

  let consumedLines = quoteIndex + 1
  while (lines[consumedLines]?.trim() === '') {
    consumedLines += 1
  }

  return {
    prefix: `${lines.slice(0, consumedLines).join('\n')}\n`,
    content: lines.slice(consumedLines).join('\n').trimStart(),
  }
}

export function getEditableMessageText(message: Pick<MessageRow, 'body' | 'direction'>): string {
  return parseMessageBody(message.body, message.direction).displayBody.trim()
}

export function buildEditedOutboundBodies(
  originalBody: string,
  editedText: string
): EditedOutboundBodies {
  const normalizedText = normalizeEditText(editedText)
  const outbound = splitOutboundPrefix(originalBody)
  const forwarded = splitForwardedPrefix(outbound.content)
  const reply = splitReplyPrefix(forwarded.content)
  const persistedBody = `${outbound.prefix}${forwarded.prefix}${reply.prefix}${normalizedText}`

  return {
    persistedBody,
    transportBody: normalizedText,
  }
}

export function getMessageEditBlockReason(
  message: EditableMessage,
  nowMs = Date.now()
): string | null {
  if (message.direction !== 'outbound') {
    return 'Somente mensagens enviadas pelo Elevax podem ser editadas.'
  }

  const status = message.status?.trim().toLowerCase()
  if (status === 'pending') {
    return 'Aguarde a mensagem ser enviada antes de editar.'
  }

  if (status === 'failed') {
    return 'Mensagens com falha nao podem ser editadas.'
  }

  if (message.media_type || message.media_url) {
    return 'Por enquanto, a edicao esta liberada apenas para mensagens de texto.'
  }

  if (!message.external_id) {
    return 'Essa mensagem ainda nao tem ID do WhatsApp para edicao.'
  }

  const createdAt = new Date(message.created_at).getTime()
  if (Number.isNaN(createdAt)) {
    return 'Nao foi possivel validar o horario dessa mensagem.'
  }

  if (nowMs - createdAt > MESSAGE_EDIT_WINDOW_MS) {
    return 'O WhatsApp permite editar mensagens por ate 15 minutos.'
  }

  return null
}

export function validateEditedMessageText(value: string): string | null {
  const text = normalizeEditText(value)

  if (!text) {
    return 'Digite o novo texto da mensagem.'
  }

  if (text.length > MESSAGE_EDIT_MAX_LENGTH) {
    return `A mensagem editada deve ter no maximo ${MESSAGE_EDIT_MAX_LENGTH} caracteres.`
  }

  return null
}
