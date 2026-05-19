import { format, isSameDay, subDays } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import type { MessageRow } from '@/types/inbox'

const STICKER_FALLBACK_SENTINEL = '[[_sticker_]]'
export const FORWARDED_MESSAGE_SENTINEL = '[[_forwarded_]]'
const EDITED_MESSAGE_ECHO_WINDOW_MS = 30 * 60 * 1000
const OUTBOUND_RETRY_DEDUPE_WINDOW_MS = 10 * 60 * 1000

export interface ReplyTarget {
  messageId: string
  externalMessageId?: string | null
  senderName: string
  excerpt: string
}

export interface ParsedMessageBody {
  displayBody: string
  isForwarded: boolean
  reply: {
    senderName: string
    excerpt: string
  } | null
  replySource: 'explicit' | 'quote_only' | null
}

function normalizeInlineText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeComparableMessageText(value: string | null | undefined): string {
  return normalizeInlineText(value)
    .replace(/@todos\b/gi, 'Todos')
    .replace(/[.,;:!?]+$/g, '')
    .replace(/\s*([,.;:!?])\s*/g, '$1')
    .toLowerCase()
}

function normalizeMessageStatus(value: string | null | undefined): string {
  return normalizeInlineText(value).toLowerCase()
}

function parseMessageDate(value: string | Date | null | undefined): Date | null {
  if (!value) {
    return null
  }

  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function getMessageCalendarDayKey(value: string | Date | null | undefined): string | null {
  const date = parseMessageDate(value)
  if (!date) {
    return null
  }

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function formatMessageDayLabel(
  value: string | Date | null | undefined,
  referenceDate: Date = new Date()
): string {
  const date = parseMessageDate(value)
  const reference = parseMessageDate(referenceDate)

  if (!date || !reference) {
    return ''
  }

  if (isSameDay(date, reference)) {
    return 'Hoje'
  }

  if (isSameDay(date, subDays(reference, 1))) {
    return 'Ontem'
  }

  return format(date, 'dd/MM/yyyy', { locale: ptBR })
}

export function hasStickerFallbackSentinel(value: string | null | undefined): boolean {
  return normalizeInlineText(value).includes(STICKER_FALLBACK_SENTINEL)
}

function stripStickerFallbackSentinel(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replaceAll(STICKER_FALLBACK_SENTINEL, '')
    .trim()
}

export function formatForwardedMessageBody(body: string): string {
  const trimmedBody = body.trim()
  return trimmedBody ? `${FORWARDED_MESSAGE_SENTINEL}\n${trimmedBody}` : FORWARDED_MESSAGE_SENTINEL
}

export function stripForwardedMessageSentinel(value: string | null | undefined): {
  body: string
  isForwarded: boolean
} {
  const cleanedValue = (value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()

  if (!cleanedValue.startsWith(FORWARDED_MESSAGE_SENTINEL)) {
    return {
      body: cleanedValue,
      isForwarded: false,
    }
  }

  return {
    body: cleanedValue.slice(FORWARDED_MESSAGE_SENTINEL.length).replace(/^\s+/, ''),
    isForwarded: true,
  }
}

export function isStickerMessage(message: Pick<MessageRow, 'body' | 'media_type' | 'media_url'>): boolean {
  if (!message.media_url) {
    return false
  }

  return message.media_type === 'sticker' || (
    message.media_type === 'image' &&
    hasStickerFallbackSentinel(message.body)
  )
}

function normalizeDirectionValue(direction: string | null | undefined): 'outbound' | 'inbound' | null {
  const normalized = normalizeInlineText(direction).toLowerCase()

  if (normalized === 'outbound' || normalized === 'inbound') {
    return normalized
  }

  return null
}

export function getOutboundPrefixSender(body: string | null | undefined): string | null {
  const match = normalizeInlineText(body).match(/^\*([^*\n]+?)(?::\*|\*:)\s*/)
  return match ? normalizeInlineText(match[1]) : null
}

function hasWeakOutboundIdentity(message: Pick<MessageRow, 'direction' | 'sender_name' | 'external_id'>): boolean {
  return (
    resolveMessageDirection({
      direction: message.direction,
      body: null,
      sender_name: message.sender_name,
    }) === 'outbound' &&
    !normalizeInlineText(message.sender_name) &&
    !message.external_id
  )
}

function hasRichOutboundIdentity(message: Pick<MessageRow, 'direction' | 'sender_name' | 'external_id'>): boolean {
  return (
    resolveMessageDirection({
      direction: message.direction,
      body: null,
      sender_name: message.sender_name,
    }) === 'outbound' &&
    (Boolean(normalizeInlineText(message.sender_name)) || Boolean(message.external_id))
  )
}

function getComparableOutboundSenderIdentity(
  message: Pick<MessageRow, 'body' | 'sender_name'>
): string {
  return normalizeComparableMessageText(
    getOutboundPrefixSender(message.body) || message.sender_name || ''
  )
}

function getComparableDisplayBody(message: MessageRow): string {
  const direction = resolveMessageDirection(message)
  return normalizeComparableMessageText(parseMessageBody(message.body, direction).displayBody)
}

function parseTimestamp(value: string | null | undefined): number | null {
  const timestamp = value ? new Date(value).getTime() : Number.NaN
  return Number.isNaN(timestamp) ? null : timestamp
}

function getEditedMessageEchoPair(
  left: MessageRow,
  right: MessageRow
): { edited: MessageRow; echo: MessageRow } | null {
  const leftEditedAt = parseTimestamp(left.edited_at)
  const rightEditedAt = parseTimestamp(right.edited_at)

  if (leftEditedAt && !rightEditedAt) {
    return { edited: left, echo: right }
  }

  if (rightEditedAt && !leftEditedAt) {
    return { edited: right, echo: left }
  }

  return null
}

export function isLikelyEditedMessageEcho(left: MessageRow, right: MessageRow): boolean {
  const pair = getEditedMessageEchoPair(left, right)
  if (!pair) {
    return false
  }

  const { edited, echo } = pair
  if (
    resolveMessageDirection(edited) !== 'outbound' ||
    resolveMessageDirection(echo) !== 'outbound' ||
    edited.conversation_id !== echo.conversation_id ||
    edited.media_type !== echo.media_type
  ) {
    return false
  }

  const editedAt = parseTimestamp(edited.edited_at)
  const echoCreatedAt = parseTimestamp(echo.created_at)
  if (!editedAt || !echoCreatedAt) {
    return false
  }

  if (echoCreatedAt < editedAt - 60_000 || echoCreatedAt > editedAt + EDITED_MESSAGE_ECHO_WINDOW_MS) {
    return false
  }

  const editedBody = getComparableDisplayBody(edited)
  const echoBody = getComparableDisplayBody(echo)
  return Boolean(editedBody) && editedBody === echoBody
}

function pickEditedMessageOverEcho(left: MessageRow, right: MessageRow): MessageRow | null {
  const pair = getEditedMessageEchoPair(left, right)
  if (!pair || !isLikelyEditedMessageEcho(left, right)) {
    return null
  }

  const { edited, echo } = pair
  return {
    ...echo,
    ...edited,
    status: echo.status || edited.status,
    media_url: edited.media_url ?? echo.media_url,
    external_id: edited.external_id ?? echo.external_id,
  }
}

export function getMentionLookupKeys(value: string | null | undefined): string[] {
  const trimmed = normalizeInlineText(value).replace(/^@+/, '')
  if (!trimmed) {
    return []
  }

  const lower = trimmed.toLowerCase()
  const digits = trimmed.replace(/\D/g, '')
  const keys = new Set<string>([trimmed, lower])

  if (digits) {
    keys.add(digits)
    keys.add(`${digits}@s.whatsapp.net`)
    keys.add(`${digits}@lid`)

    if (digits.startsWith('55') && digits.length > 2) {
      keys.add(digits.slice(2))
      keys.add(`${digits.slice(2)}@s.whatsapp.net`)
    } else if (digits.length >= 10) {
      keys.add(`55${digits}`)
      keys.add(`55${digits}@s.whatsapp.net`)
    }
  }

  return Array.from(keys)
}

function splitMentionDisplayToken(token: string): {
  normalizedToken: string
  rawValue: string
  trailing: string
} {
  const normalizedToken = normalizeInlineText(token)
  const rawWithPunctuation = normalizedToken.replace(/^@+/, '')
  const match = rawWithPunctuation.match(/^(.*?)([),.!?;:]+)?$/)

  return {
    normalizedToken,
    rawValue: match?.[1] ?? rawWithPunctuation,
    trailing: match?.[2] ?? '',
  }
}

function formatBrazilianMentionNumber(digits: string): string | null {
  const nationalNumber = digits.startsWith('55') && digits.length >= 12
    ? digits.slice(2)
    : digits

  if (nationalNumber.length !== 10 && nationalNumber.length !== 11) {
    return null
  }

  const areaCode = nationalNumber.slice(0, 2)
  const subscriber = nationalNumber.slice(2)
  const firstPart = subscriber.length === 9 ? subscriber.slice(0, 5) : subscriber.slice(0, 4)
  const secondPart = subscriber.length === 9 ? subscriber.slice(5) : subscriber.slice(4)

  return `+55 (${areaCode}) ${firstPart}-${secondPart}`
}

function formatMentionIdentifierFallback(rawValue: string): string {
  const cleanedRawValue = rawValue
    .replace(/@(s\.whatsapp\.net|c\.us|lid)$/i, '')
    .trim()
  const digits = cleanedRawValue.replace(/\D/g, '')

  if (!digits) {
    return cleanedRawValue || 'mencionado'
  }

  const phoneNumber = formatBrazilianMentionNumber(digits)
  if (phoneNumber) {
    return phoneNumber
  }

  if (digits.length > 13) {
    return `perfil ${digits.slice(-6)}`
  }

  return digits
}

function replaceOpaqueMentionsWithReadableFallback(text: string): string {
  return text.replace(/@\S+/g, (token) => resolveMentionDisplay(token))
}

export function resolveMentionDisplay(
  token: string,
  mentionDisplayNames?: Record<string, string>,
  currentUserDisplayName?: string | null
): string {
  void currentUserDisplayName
  const { normalizedToken, rawValue, trailing } = splitMentionDisplayToken(token)

  for (const key of getMentionLookupKeys(rawValue)) {
    const displayName = mentionDisplayNames?.[key]
    if (displayName) {
      return `@${displayName}${trailing}`
    }
  }

  const looksLikeOpaqueMention =
    /^\d{8,}$/.test(rawValue) ||
    rawValue.endsWith('@lid') ||
    rawValue.endsWith('@s.whatsapp.net')

  if (looksLikeOpaqueMention) {
    return `@${formatMentionIdentifierFallback(rawValue)}${trailing}`
  }

  return normalizedToken.startsWith('@') ? normalizedToken : `@${rawValue}`
}

export function hasRenderableMessageContent(
  message: Pick<MessageRow, 'body' | 'media_type' | 'media_url'>
): boolean {
  return Boolean(stripStickerFallbackSentinel(message.body)) || Boolean(message.media_type) || Boolean(message.media_url)
}

function getMediaLabel(
  mediaType: string | null | undefined,
  body?: string | null
): string {
  if (
    mediaType === 'sticker' || (
      mediaType === 'image' &&
      hasStickerFallbackSentinel(body)
    )
  ) {
    return 'Figurinha'
  }

  switch (mediaType) {
    case 'image':
      return 'Imagem'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
    case 'document':
      return 'Documento'
    case 'sticker':
      return 'Figurinha'
    default:
      return 'Mensagem'
  }
}

function stripOutboundPrefix(body: string, direction: string | null | undefined): string {
  const normalizedDirection = normalizeDirectionValue(direction)
  if (
    normalizedDirection === 'inbound' ||
    (normalizedDirection !== 'outbound' && !getOutboundPrefixSender(body))
  ) {
    return body
  }

  const match = body.match(/^\*([^*\n]+?)(?::\*|\*:)\s*/)
  return match ? body.slice(match[0].length).trimStart() : body
}

function getReplyPreferenceScore(parsed: ParsedMessageBody): number {
  if (!parsed.reply) {
    return 0
  }

  return parsed.replySource === 'explicit' ? 2 : 1
}

export function resolveMessageDirection(message: {
  direction: string | null | undefined
  body: string | null | undefined
  sender_name: string | null | undefined
}): 'outbound' | 'inbound' {
  const normalizedDirection = normalizeDirectionValue(message.direction)
  if (normalizedDirection === 'outbound') {
    return 'outbound'
  }
  if (normalizedDirection === 'inbound') {
    return 'inbound'
  }

  const senderName = normalizeInlineText(message.sender_name)
  const outboundPrefixSender = getOutboundPrefixSender(message.body)
  const hasOutboundPrefix =
    Boolean(outboundPrefixSender) &&
    (!senderName || outboundPrefixSender === senderName)

  if (hasOutboundPrefix) {
    return 'outbound'
  }

  return 'inbound'
}

export function normalizeMessageRow(message: MessageRow): MessageRow {
  return {
    ...message,
    direction: resolveMessageDirection(message),
  }
}

export function isSameRenderableMessage(left: MessageRow, right: MessageRow): boolean {
  if (left.id === right.id) {
    return true
  }

  if (left.external_id && right.external_id && left.external_id === right.external_id) {
    return true
  }

  if (isLikelyEditedMessageEcho(left, right)) {
    return true
  }

  const leftRawDirection = normalizeDirectionValue(left.direction)
  const rightRawDirection = normalizeDirectionValue(right.direction)
  const leftResolvedDirection = resolveMessageDirection(left)
  const rightResolvedDirection = resolveMessageDirection(right)
  const leftParsedBody = parseMessageBody(left.body, leftResolvedDirection)
  const rightParsedBody = parseMessageBody(right.body, rightResolvedDirection)
  const leftDisplayBody = leftParsedBody.displayBody
  const rightDisplayBody = rightParsedBody.displayBody
  const leftBody = normalizeComparableMessageText(leftDisplayBody)
  const rightBody = normalizeComparableMessageText(rightDisplayBody)
  const sameBody = leftBody === rightBody
  const leftTransportBody = normalizeComparableMessageText(stripOutboundPrefix(left.body ?? '', 'outbound'))
  const rightTransportBody = normalizeComparableMessageText(stripOutboundPrefix(right.body ?? '', 'outbound'))
  const sameBodyIgnoringTransportPrefix =
    Boolean(leftTransportBody) && leftTransportBody === rightTransportBody
  const sameMediaType = left.media_type === right.media_type
  const leftTimestamp = new Date(left.created_at).getTime()
  const rightTimestamp = new Date(right.created_at).getTime()
  const closeInTime =
    !Number.isNaN(leftTimestamp) &&
    !Number.isNaN(rightTimestamp) &&
    Math.abs(leftTimestamp - rightTimestamp) <= 2 * 60 * 1000
  const retryCloseInTime =
    !Number.isNaN(leftTimestamp) &&
    !Number.isNaN(rightTimestamp) &&
    Math.abs(leftTimestamp - rightTimestamp) <= OUTBOUND_RETRY_DEDUPE_WINDOW_MS
  const sameContentCloseInTime = sameBody && sameMediaType && closeInTime
  const sameExactTimestamp =
    !Number.isNaN(leftTimestamp) &&
    !Number.isNaN(rightTimestamp) &&
    leftTimestamp === rightTimestamp
  const leftStatus = normalizeMessageStatus(left.status)
  const rightStatus = normalizeMessageStatus(right.status)
  const leftSenderIdentity =
    leftResolvedDirection === 'outbound' ? getComparableOutboundSenderIdentity(left) : ''
  const rightSenderIdentity =
    rightResolvedDirection === 'outbound' ? getComparableOutboundSenderIdentity(right) : ''
  const sameOutboundSenderIdentity =
    Boolean(leftSenderIdentity) && leftSenderIdentity === rightSenderIdentity
  const isInboundEchoOfOutbound =
    ((leftResolvedDirection === 'outbound' && rightRawDirection === 'inbound') ||
      (rightResolvedDirection === 'outbound' && leftRawDirection === 'inbound')) &&
    sameBodyIgnoringTransportPrefix &&
    sameMediaType &&
    closeInTime
  const isDuplicateFailedOutboundAttempt =
    leftResolvedDirection === 'outbound' &&
    rightResolvedDirection === 'outbound' &&
    left.conversation_id === right.conversation_id &&
    leftStatus === 'failed' &&
    rightStatus === 'failed' &&
    !left.external_id &&
    !right.external_id &&
    sameOutboundSenderIdentity &&
    retryCloseInTime
  const isFailedSuccessfulOutboundRetryPair =
    leftResolvedDirection === 'outbound' &&
    rightResolvedDirection === 'outbound' &&
    left.conversation_id === right.conversation_id &&
    sameOutboundSenderIdentity &&
    retryCloseInTime &&
    (
      (leftStatus === 'failed' && Boolean(rightStatus) && rightStatus !== 'failed') ||
      (rightStatus === 'failed' && Boolean(leftStatus) && leftStatus !== 'failed')
    ) &&
    (!left.external_id || !right.external_id)

  if (leftResolvedDirection !== rightResolvedDirection) {
    const outboundInboundEchoPair =
      sameContentCloseInTime &&
      left.conversation_id === right.conversation_id &&
      (
        (leftResolvedDirection === 'outbound' && hasRichOutboundIdentity(left)) ||
        (rightResolvedDirection === 'outbound' && hasRichOutboundIdentity(right))
      )

    return outboundInboundEchoPair || isInboundEchoOfOutbound
  }

  const isReplyEnvelopeVariantPair =
    sameContentCloseInTime &&
    leftResolvedDirection === 'outbound' &&
    left.conversation_id === right.conversation_id &&
    leftParsedBody.reply !== null &&
    rightParsedBody.reply !== null &&
    leftParsedBody.replySource !== rightParsedBody.replySource &&
    normalizeComparableMessageText(leftParsedBody.reply.excerpt) ===
      normalizeComparableMessageText(rightParsedBody.reply.excerpt)

  if (isReplyEnvelopeVariantPair) {
    return true
  }

  const isCopiedInboundAcrossConversations =
    leftResolvedDirection === 'inbound' &&
    rightResolvedDirection === 'inbound' &&
    left.conversation_id !== right.conversation_id &&
    sameBody &&
    sameMediaType &&
    sameExactTimestamp &&
    normalizeComparableMessageText(left.sender_name) === normalizeComparableMessageText(right.sender_name) &&
    (!left.external_id || !right.external_id || left.external_id === right.external_id)

  if (isCopiedInboundAcrossConversations) {
    return true
  }

  const weakRichOutboundPair =
    sameContentCloseInTime &&
    leftResolvedDirection === 'outbound' &&
    (
      (hasWeakOutboundIdentity(left) && hasRichOutboundIdentity(right)) ||
      (hasWeakOutboundIdentity(right) && hasRichOutboundIdentity(left))
    )

  if (left.conversation_id !== right.conversation_id) {
    return weakRichOutboundPair
  }

  const isMentionAllAliasPair =
    sameContentCloseInTime &&
    /@todos\b/i.test(leftDisplayBody) !== /@todos\b/i.test(rightDisplayBody)

  if (isMentionAllAliasPair && leftResolvedDirection === 'outbound') {
    return true
  }

  if (isInboundEchoOfOutbound || isDuplicateFailedOutboundAttempt || isFailedSuccessfulOutboundRetryPair) {
    return true
  }

  if (
    sameContentCloseInTime &&
    leftRawDirection &&
    rightRawDirection &&
    leftRawDirection !== rightRawDirection
  ) {
    return true
  }

  return weakRichOutboundPair
}

export function pickPreferredRenderableMessage(left: MessageRow, right: MessageRow): MessageRow {
  const normalizedLeft = normalizeMessageRow(left)
  const normalizedRight = normalizeMessageRow(right)
  const editedEchoMessage = pickEditedMessageOverEcho(normalizedLeft, normalizedRight)
  if (editedEchoMessage) {
    return editedEchoMessage
  }

  const leftRawDirection = normalizeDirectionValue(left.direction)
  const rightRawDirection = normalizeDirectionValue(right.direction)
  const leftResolvedDirection = resolveMessageDirection(left)
  const rightResolvedDirection = resolveMessageDirection(right)

  if (leftRawDirection === 'outbound' && rightRawDirection !== 'outbound') {
    return normalizedLeft
  }

  if (rightRawDirection === 'outbound' && leftRawDirection !== 'outbound') {
    return normalizedRight
  }

  const leftHasRichOutboundIdentity = hasRichOutboundIdentity(normalizedLeft)
  const rightHasRichOutboundIdentity = hasRichOutboundIdentity(normalizedRight)
  const leftStatus = normalizeMessageStatus(left.status)
  const rightStatus = normalizeMessageStatus(right.status)

  if (leftHasRichOutboundIdentity !== rightHasRichOutboundIdentity) {
    return leftHasRichOutboundIdentity ? normalizedLeft : normalizedRight
  }

  if (leftStatus === 'failed' && rightStatus !== 'failed') {
    return normalizedRight
  }

  if (rightStatus === 'failed' && leftStatus !== 'failed') {
    return normalizedLeft
  }

  const leftParsedBody = parseMessageBody(left.body, leftResolvedDirection)
  const rightParsedBody = parseMessageBody(right.body, rightResolvedDirection)
  const leftReplyScore = getReplyPreferenceScore(leftParsedBody)
  const rightReplyScore = getReplyPreferenceScore(rightParsedBody)
  const preferredReplyBodyMessage =
    leftReplyScore === rightReplyScore
      ? null
      : leftReplyScore > rightReplyScore
        ? normalizedLeft
        : normalizedRight

  const leftTimestamp = new Date(left.created_at).getTime()
  const rightTimestamp = new Date(right.created_at).getTime()

  if (!Number.isNaN(rightTimestamp) && (Number.isNaN(leftTimestamp) || rightTimestamp >= leftTimestamp)) {
    return {
      ...normalizedLeft,
      ...normalizedRight,
      body: preferredReplyBodyMessage?.body || normalizedRight.body || normalizedLeft.body,
      sender_name: normalizedRight.sender_name ?? normalizedLeft.sender_name,
      external_id: normalizedRight.external_id ?? normalizedLeft.external_id,
      media_type: normalizedRight.media_type ?? normalizedLeft.media_type,
      media_url: normalizedRight.media_url ?? normalizedLeft.media_url,
    }
  }

  return {
    ...normalizedRight,
    ...normalizedLeft,
    body: preferredReplyBodyMessage?.body || normalizedLeft.body || normalizedRight.body,
    sender_name: normalizedLeft.sender_name ?? normalizedRight.sender_name,
    external_id: normalizedLeft.external_id ?? normalizedRight.external_id,
    media_type: normalizedLeft.media_type ?? normalizedRight.media_type,
    media_url: normalizedLeft.media_url ?? normalizedRight.media_url,
  }
}

export function parseMessageBody(
  body: string | null | undefined,
  direction?: string | null
): ParsedMessageBody {
  const resolvedDirection = resolveMessageDirection({
    direction,
    body: body ?? '',
    sender_name: null,
  })
  const normalizedBody = stripStickerFallbackSentinel(
    stripOutboundPrefix((body ?? '').trim(), direction)
  )
  const forwardedBody = stripForwardedMessageSentinel(normalizedBody)
  const lines = forwardedBody.body.split('\n')
  const headerMatch = lines[0]?.trim().match(/^\*Respondendo a (.+):\*$/)
  const isQuoteOnlyReply = !headerMatch && resolvedDirection === 'outbound'
  const quoteLineIndex = headerMatch ? 1 : isQuoteOnlyReply ? 0 : -1
  const quoteLine = quoteLineIndex >= 0 ? lines[quoteLineIndex]?.trim() : null

  if (quoteLine?.startsWith('>')) {
    let remainingLines = lines.slice(quoteLineIndex + 1)
    while (remainingLines[0]?.trim() === '') {
      remainingLines = remainingLines.slice(1)
    }

    return {
      displayBody: remainingLines.join('\n').trim(),
      isForwarded: forwardedBody.isForwarded,
      reply: {
        senderName: headerMatch
          ? normalizeInlineText(headerMatch[1]) || 'Contato'
          : 'Mensagem respondida',
        excerpt: normalizeInlineText(quoteLine.replace(/^>\s?/, '')) || 'Mensagem',
      },
      replySource: headerMatch ? 'explicit' : 'quote_only',
    }
  }

  return {
    displayBody: forwardedBody.body,
    isForwarded: forwardedBody.isForwarded,
    reply: null,
    replySource: null,
  }
}

export function getMessageSenderLabel(
  message: Pick<MessageRow, 'direction' | 'sender_name'>,
  fallbackName = 'Contato'
): string {
  if (message.direction === 'outbound') {
    return 'Voce'
  }

  return normalizeInlineText(message.sender_name) || fallbackName
}

export function getMessageExcerpt(
  message: Pick<MessageRow, 'body' | 'direction' | 'media_type'>,
  maxLength = 120
): string {
  const parsed = parseMessageBody(message.body, message.direction)
  const baseText = normalizeInlineText(parsed.displayBody)

  if (baseText) {
    return baseText.slice(0, maxLength)
  }

  return getMediaLabel(message.media_type, message.body)
}

export function buildReplyTarget(
  message: Pick<MessageRow, 'id' | 'external_id' | 'body' | 'direction' | 'media_type' | 'sender_name'>,
  fallbackName = 'Contato'
): ReplyTarget {
  return {
    messageId: message.id,
    externalMessageId: message.external_id ?? null,
    senderName: getMessageSenderLabel(message, fallbackName),
    excerpt: getMessageExcerpt(message),
  }
}

export function formatReplyBody(text: string, replyTarget: ReplyTarget | null): string {
  const trimmedText = text.trim()

  if (!replyTarget) {
    return trimmedText
  }

  const senderName = normalizeInlineText(replyTarget.senderName) || 'Contato'
  const excerpt = normalizeInlineText(replyTarget.excerpt) || 'Mensagem'
  const header = `*Respondendo a ${senderName}:*`
  const quote = `> ${excerpt}`

  return trimmedText ? `${header}\n${quote}\n\n${trimmedText}` : `${header}\n${quote}`
}

export function formatReplyTransportBody(text: string, replyTarget: ReplyTarget | null): string {
  const trimmedText = text.trim()

  if (!replyTarget) {
    return trimmedText
  }

  const excerpt = normalizeInlineText(replyTarget.excerpt) || 'Mensagem'
  const quote = `> ${excerpt}`

  return trimmedText ? `${quote}\n\n${trimmedText}` : quote
}

function sanitizeSenderPrefix(value: string | null | undefined): string {
  const trimmed = normalizeInlineText(value)
  if (!trimmed) return ''
  // Drop sender names that look like opaque WhatsApp identifiers
  // (e.g., "5511999999999@lid", numeric strings). They'd be ugly in the
  // preview and the contact name already shown above the preview is
  // enough context.
  if (/@(lid|s\.whatsapp\.net|g\.us)\b/i.test(trimmed)) return ''
  if (/^\d{6,}$/.test(trimmed)) return ''
  // Trim agent suffixes like "Igor / Elevate" → keep first segment only,
  // matches the existing inbox conventions.
  const firstSegment = trimmed.split('/')[0]?.trim()
  return firstSegment ?? ''
}

/**
 * Returns the conversation preview broken into structured parts so the
 * caller can decide how to render each piece (e.g., put a media icon in
 * the middle without duplicating the media label in the body text).
 *
 * - `senderPrefix`: "Sender: ", "Voce: " or empty
 * - `body`: the actual caption / body text; equals `mediaFallbackLabel`
 *   when the message has no caption and only media
 * - `mediaFallbackLabel`: the localized media label that would have been
 *   used if `body` were empty (e.g., "Imagem"). Callers rendering a
 *   media icon separately can compare against `body` to detect the
 *   "media-only, no caption" case and avoid duplicating the label.
 */
export function getConversationPreviewParts(
  message: Pick<MessageRow, 'body' | 'direction'> & {
    media_type?: string | null
    sender_name?: string | null
  },
  options?: { showInboundSender?: boolean }
): { senderPrefix: string; body: string; mediaFallbackLabel: string } {
  const parsed = parseMessageBody(message.body, message.direction)
  const mediaFallbackLabel = getMediaLabel(message.media_type, message.body)
  const rawBody = normalizeInlineText(parsed.displayBody) || mediaFallbackLabel
  const body = replaceOpaqueMentionsWithReadableFallback(rawBody)

  if (message.direction === 'outbound') {
    return { senderPrefix: 'Voce: ', body, mediaFallbackLabel }
  }

  if (options?.showInboundSender) {
    const senderPrefix = sanitizeSenderPrefix(message.sender_name)
    if (senderPrefix) {
      return { senderPrefix: `${senderPrefix}: `, body, mediaFallbackLabel }
    }
  }

  return { senderPrefix: '', body, mediaFallbackLabel }
}

export function getConversationPreviewBody(
  message: Pick<MessageRow, 'body' | 'direction'> & {
    media_type?: string | null
    sender_name?: string | null
  },
  options?: { showInboundSender?: boolean }
): string {
  const { senderPrefix, body } = getConversationPreviewParts(message, options)
  return `${senderPrefix}${body}`
}
