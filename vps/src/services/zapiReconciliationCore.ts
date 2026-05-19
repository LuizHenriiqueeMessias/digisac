import type { ZApiMessagePayload } from '../types/zapi.js'
import type { ZapiRuntimeAccount } from '../lib/zapiAccounts.js'

export type ZapiQueuePage = {
  messages: Record<string, unknown>[]
  pagingState: string | null
  hasMore: boolean
}

export type ZapiChatRecord = {
  phone: string
  name: string | null
  isGroup: boolean
  lastMessageAtMs: number | null
}

export type ReconciliationDrift = {
  isAhead: boolean
  driftMs: number
}

const TIMESTAMP_MIN_MS = Date.UTC(2000, 0, 1)
const TIMESTAMP_MAX_FUTURE_DRIFT_MS = 60 * 60 * 1000

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function getString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value)
    }
  }

  return null
}

function getBoolean(source: Record<string, unknown>, keys: string[]): boolean | null {
  for (const key of keys) {
    const value = source[key]

    if (typeof value === 'boolean') {
      return value
    }

    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase()
      if (['true', '1', 'yes'].includes(normalized)) return true
      if (['false', '0', 'no'].includes(normalized)) return false
    }

    if (typeof value === 'number') {
      if (value === 1) return true
      if (value === 0) return false
    }
  }

  return null
}

function getNestedRecord(source: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = source[key]
  return isRecord(value) ? value : null
}

export function normalizeZapiTimestampMs(value: unknown, now = Date.now()): number | null {
  let parsed: number | null = null

  if (typeof value === 'number' && Number.isFinite(value)) {
    parsed = value
  } else if (typeof value === 'string' && value.trim()) {
    const numericValue = Number(value)
    if (Number.isFinite(numericValue)) {
      parsed = numericValue
    } else {
      const isoTime = new Date(value).getTime()
      parsed = Number.isNaN(isoTime) ? null : isoTime
    }
  }

  if (parsed === null || parsed <= 0) {
    return null
  }

  const timestampMs = parsed < 100_000_000_000 ? parsed * 1000 : parsed
  const maxAcceptedMoment = now + TIMESTAMP_MAX_FUTURE_DRIFT_MS

  if (timestampMs < TIMESTAMP_MIN_MS || timestampMs > maxAcceptedMoment) {
    return null
  }

  return timestampMs
}

export function normalizeZapiChatPhone(phone: string, isGroupHint = false): string {
  const trimmed = phone.trim()

  if (!trimmed) {
    return trimmed
  }

  if (trimmed.endsWith('@g.us')) {
    return trimmed.replace(/@g\.us$/i, '-group')
  }

  if (isGroupHint && !trimmed.endsWith('-group')) {
    return `${trimmed}-group`
  }

  return trimmed
}

export function getZapiPhoneVariants(phone: string, isGroupHint = false): string[] {
  const normalizedPhone = normalizeZapiChatPhone(phone, isGroupHint)
  if (!normalizedPhone) {
    return []
  }

  const variants = new Set([normalizedPhone])
  if (normalizedPhone.endsWith('-group')) {
    variants.add(normalizedPhone.replace(/-group$/i, '@g.us'))
  }

  const digits = normalizedPhone.replace(/\D/g, '')
  if (!normalizedPhone.endsWith('-group') && digits.length >= 10) {
    variants.add(digits)
    variants.add(`+${digits}`)
    variants.add(`${digits}@c.us`)
    variants.add(`${digits}@s.whatsapp.net`)
  }

  return Array.from(variants)
}

export function filterRecentChats(
  chats: ZapiChatRecord[],
  lookbackMs: number,
  now = Date.now()
): ZapiChatRecord[] {
  const minTime = now - lookbackMs

  return chats.filter((chat) =>
    chat.lastMessageAtMs !== null &&
    chat.lastMessageAtMs >= minTime &&
    chat.lastMessageAtMs <= now + TIMESTAMP_MAX_FUTURE_DRIFT_MS
  )
}

export function extractQueuePage(payload: unknown): ZapiQueuePage {
  if (Array.isArray(payload)) {
    return {
      messages: payload.filter(isRecord),
      pagingState: null,
      hasMore: false,
    }
  }

  if (!isRecord(payload)) {
    return { messages: [], pagingState: null, hasMore: false }
  }

  const messageCandidates = [
    payload.messages,
    payload.data,
    payload.items,
    payload.queue,
    payload.result,
  ]
  const messages = messageCandidates.find(Array.isArray) as unknown[] | undefined

  return {
    messages: (messages ?? []).filter(isRecord),
    pagingState: getString(payload, ['pagingState', 'cursor', 'nextCursor', 'next']),
    hasMore: getBoolean(payload, ['hasMore', 'has_more']) === true,
  }
}

function extractText(source: Record<string, unknown>): string {
  const directText = getString(source, [
    'Message',
    'message',
    'body',
    'Body',
    'text',
    'Text',
    'caption',
    'Caption',
  ])

  if (directText) {
    return directText
  }

  const nestedText = getNestedRecord(source, 'text')
  return nestedText ? getString(nestedText, ['message', 'body', 'text']) ?? '' : ''
}

export function buildQueueMessagePayload(
  item: Record<string, unknown>,
  account: Pick<ZapiRuntimeAccount, 'instanceId'>,
  now = Date.now()
): ZApiMessagePayload | null {
  const phone = getString(item, ['Phone', 'phone', 'chatId', 'chat_id', 'recipient', 'to'])
  const messageId = getString(item, ['MessageId', 'messageId', 'message_id', 'ZaapId', 'zaapId', '_id', 'id'])
  const body = extractText(item)

  if (!phone || !messageId || !body.trim()) {
    return null
  }

  const isGroup =
    getBoolean(item, ['IsGroup', 'isGroup', 'is_group']) === true ||
    /(@g\.us|-group)$/i.test(phone)
  const normalizedPhone = normalizeZapiChatPhone(phone, isGroup)
  const createdMs =
    normalizeZapiTimestampMs(
      item.CreatedAt ?? item.createdAt ?? item.Created ?? item.created ?? item.momment ?? item.timestamp,
      now
    ) ?? now

  return {
    instanceId: getString(item, ['InstanceId', 'instanceId']) ?? account.instanceId,
    messageId,
    phone: normalizedPhone,
    connectedPhone: getString(item, ['ConnectedPhone', 'connectedPhone']) ?? '',
    senderName: getString(item, ['SenderName', 'senderName', 'sender', 'Sender']) ?? 'Elevax',
    fromMe: getBoolean(item, ['FromMe', 'fromMe', 'from_me']) ?? true,
    isGroup: normalizedPhone.endsWith('-group') || isGroup,
    type: getString(item, ['type', 'Type']) ?? 'ReceivedCallback',
    text: { message: body.trim() },
    momment: createdMs,
    status: 'SENT',
    broadcast: false,
    isEdit: false,
    isStatusReply: false,
    waitingMessage: false,
    chatName: getString(item, ['ChatName', 'chatName', 'Name', 'name']) ?? undefined,
  }
}

export function extractChats(payload: unknown, now = Date.now()): ZapiChatRecord[] {
  const records = Array.isArray(payload)
    ? payload
    : isRecord(payload)
      ? ([payload.chats, payload.data, payload.items, payload.result].find(Array.isArray) ?? [])
      : []

  return (records as unknown[])
    .filter(isRecord)
    .map((record) => {
      const rawPhone = getString(record, ['phone', 'Phone', 'chatId', 'id'])
      const isGroup = getBoolean(record, ['isGroup', 'IsGroup', 'is_group']) === true
      const lastMessageAtMs = normalizeZapiTimestampMs(
        record.lastMessageTime ??
          record.LastMessageTime ??
          record.lastMessageAt ??
          record.updatedAt ??
          record.timestamp,
        now
      )

      if (!rawPhone) {
        return null
      }

      return {
        phone: normalizeZapiChatPhone(rawPhone, isGroup),
        name: getString(record, ['name', 'Name', 'chatName', 'ChatName']),
        isGroup,
        lastMessageAtMs,
      }
    })
    .filter((record): record is ZapiChatRecord => Boolean(record))
}

export function detectChatActivityDrift(
  zapiLastMessageAtMs: number | null,
  databaseLastMessageAtMs: number | null,
  thresholdMs: number
): ReconciliationDrift {
  if (!zapiLastMessageAtMs) {
    return { isAhead: false, driftMs: 0 }
  }

  const databaseTime = databaseLastMessageAtMs ?? 0
  const driftMs = zapiLastMessageAtMs - databaseTime

  return {
    isAhead: driftMs > thresholdMs,
    driftMs: Math.max(0, driftMs),
  }
}

export function shouldSyncEmptyConversationActivity(options: {
  zapiLastMessageAtMs: number | null
  latestMessageAtMs: number | null
  lastInboundAtMs: number | null
  lastOutboundAtMs: number | null
}): boolean {
  return Boolean(
    options.zapiLastMessageAtMs !== null &&
      options.latestMessageAtMs === null &&
      options.lastInboundAtMs === null &&
      options.lastOutboundAtMs === null
  )
}
