type SharedGroupMessageLike = {
  conversation_id?: string | null
  body: string | null
  direction: string | null
  external_id?: string | null
  media_type?: string | null
  sender_name?: string | null
  created_at: string
}

export type SharedGroupMessageRow = SharedGroupMessageLike & {
  id: string
}

function normalizeSquadName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
}

function normalizeDirection(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function extractBodyAuthor(body: string | null | undefined): string | null {
  const trimmed = body?.trim()
  if (!trimmed) {
    return null
  }

  const match = trimmed.match(/^\*([^*]+):\*/)
  return match?.[1]?.trim() || null
}

function extractOutboundSenderSquad(message: SharedGroupMessageLike): string | null {
  if (normalizeDirection(message.direction) !== 'outbound') {
    return null
  }

  const author = message.sender_name?.trim() || extractBodyAuthor(message.body)
  if (!author || !/\s\/\s/.test(author)) {
    return null
  }

  return author
}

export function isMessageVisibleInSquad(
  message: SharedGroupMessageLike,
  squadName: string | null | undefined
): boolean {
  const senderSquad = extractOutboundSenderSquad(message)
  if (!senderSquad) {
    return true
  }

  const normalizedAuthor = normalizeSquadName(senderSquad)
  const normalizedSquadName = normalizeSquadName(squadName)

  if (!normalizedAuthor || !normalizedSquadName) {
    return false
  }

  return (
    normalizedAuthor === normalizedSquadName ||
    normalizedAuthor.endsWith(` / ${normalizedSquadName}`)
  )
}

export function filterSharedGroupMessagesForSquad<T extends SharedGroupMessageRow>(
  messages: T[],
  squadName: string | null | undefined
): T[] {
  return messages.filter((message) => isMessageVisibleInSquad(message, squadName))
}

export function mergeSharedGroupMessagePages<T extends SharedGroupMessageRow>(
  options: {
    currentMessages: T[]
    siblingMessages: T[]
    pageSize: number
  }
): T[] {
  const byPrimaryKey = new Map<string, T>()
  const byWeakOutboundKey = new Map<string, T>()
  const byCrossConversationRichOutboundKey = new Map<string, T>()
  const byCrossConversationInboundKey = new Map<string, T>()

  for (const message of [...options.currentMessages, ...options.siblingMessages]) {
    const primaryKey = getSharedGroupMessageDedupeKey(message)
    const weakOutboundKey = getWeakOutboundMessageDedupeKey(message)
    const crossConversationRichOutboundKey = getCrossConversationRichOutboundDedupeKey(message)
    const crossConversationInboundKey = getCrossConversationInboundDedupeKey(message)
    const primaryMatch = byPrimaryKey.get(primaryKey)
    const weakOutboundMatch = weakOutboundKey ? byWeakOutboundKey.get(weakOutboundKey) : undefined
    const crossConversationRichOutboundMatch = crossConversationRichOutboundKey
      ? byCrossConversationRichOutboundKey.get(crossConversationRichOutboundKey)
      : undefined
    const crossConversationInboundMatch = crossConversationInboundKey
      ? byCrossConversationInboundKey.get(crossConversationInboundKey)
      : undefined
    const existing =
      primaryMatch ??
      (
        weakOutboundMatch &&
        (hasWeakOutboundIdentity(message) || hasWeakOutboundIdentity(weakOutboundMatch))
          ? weakOutboundMatch
          : undefined
      ) ??
      (
        crossConversationRichOutboundMatch &&
        shouldDedupeRichOutboundAcrossConversations(message, crossConversationRichOutboundMatch)
          ? crossConversationRichOutboundMatch
          : undefined
      ) ??
      (
        crossConversationInboundMatch &&
        shouldDedupeInboundAcrossConversations(message, crossConversationInboundMatch)
          ? crossConversationInboundMatch
          : undefined
      )

    if (!existing || preferSharedGroupMessage(message, existing)) {
      const previousPrimaryKey = existing ? getSharedGroupMessageDedupeKey(existing) : null
      const previousWeakOutboundKey = existing ? getWeakOutboundMessageDedupeKey(existing) : null
      const previousCrossConversationRichOutboundKey = existing
        ? getCrossConversationRichOutboundDedupeKey(existing)
        : null
      const previousCrossConversationInboundKey = existing
        ? getCrossConversationInboundDedupeKey(existing)
        : null

      if (previousPrimaryKey) {
        byPrimaryKey.set(previousPrimaryKey, message)
      }

      if (previousWeakOutboundKey) {
        byWeakOutboundKey.set(previousWeakOutboundKey, message)
      }

      if (previousCrossConversationRichOutboundKey) {
        byCrossConversationRichOutboundKey.set(previousCrossConversationRichOutboundKey, message)
      }

      if (previousCrossConversationInboundKey) {
        byCrossConversationInboundKey.set(previousCrossConversationInboundKey, message)
      }

      byPrimaryKey.set(primaryKey, message)

      if (weakOutboundKey) {
        byWeakOutboundKey.set(weakOutboundKey, message)
      }

      if (crossConversationRichOutboundKey) {
        byCrossConversationRichOutboundKey.set(crossConversationRichOutboundKey, message)
      }

      if (crossConversationInboundKey) {
        byCrossConversationInboundKey.set(crossConversationInboundKey, message)
      }
    } else {
      byPrimaryKey.set(primaryKey, existing)

      if (weakOutboundKey) {
        byWeakOutboundKey.set(weakOutboundKey, existing)
      }

      if (crossConversationRichOutboundKey) {
        byCrossConversationRichOutboundKey.set(crossConversationRichOutboundKey, existing)
      }

      if (crossConversationInboundKey) {
        byCrossConversationInboundKey.set(crossConversationInboundKey, existing)
      }
    }
  }

  return Array.from(new Set(byPrimaryKey.values()))
    .sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime())
    .slice(0, options.pageSize)
    .reverse()
}

function normalizeMessageText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function stripOutboundPrefix(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? ''
  const match = trimmed.match(/^\*[^*\n]{1,120}:\*\s*/)
  return match ? trimmed.slice(match[0].length).trimStart() : trimmed
}

function getMessageTimeBucket(message: SharedGroupMessageRow): string | number {
  const timestamp = new Date(message.created_at).getTime()
  return Number.isNaN(timestamp) ? message.created_at : Math.floor(timestamp / 10_000)
}

function getExactMessageTimeKey(message: SharedGroupMessageRow): string | number {
  const timestamp = new Date(message.created_at).getTime()
  return Number.isNaN(timestamp) ? message.created_at : timestamp
}

function hasWeakOutboundIdentity(message: SharedGroupMessageRow): boolean {
  return (
    normalizeDirection(message.direction) === 'outbound' &&
    !message.external_id &&
    !message.sender_name?.trim()
  )
}

function getSharedGroupMessageDedupeKey(message: SharedGroupMessageRow): string {
  if (message.external_id) {
    return `external:${message.external_id}`
  }

  return [
    'fingerprint',
    normalizeDirection(message.direction),
    message.media_type ?? '',
    normalizeMessageText(message.body),
    normalizeMessageText(message.sender_name),
    getMessageTimeBucket(message),
  ].join('|')
}

function getCrossConversationInboundDedupeKey(message: SharedGroupMessageRow): string | null {
  if (normalizeDirection(message.direction) !== 'inbound') {
    return null
  }

  const normalizedBody = normalizeMessageText(message.body)
  if (!normalizedBody && !message.media_type) {
    return null
  }

  return [
    'inbound-cross-conversation',
    message.media_type ?? '',
    normalizedBody,
    normalizeMessageText(message.sender_name),
    getExactMessageTimeKey(message),
  ].join('|')
}

function getWeakOutboundMessageDedupeKey(message: SharedGroupMessageRow): string | null {
  if (normalizeDirection(message.direction) !== 'outbound') {
    return null
  }

  return [
    'outbound-content',
    message.media_type ?? '',
    normalizeMessageText(stripOutboundPrefix(message.body)),
    getMessageTimeBucket(message),
  ].join('|')
}

function getCrossConversationRichOutboundDedupeKey(
  message: SharedGroupMessageRow
): string | null {
  if (normalizeDirection(message.direction) !== 'outbound') {
    return null
  }

  const senderIdentity = normalizeMessageText(
    message.sender_name?.trim() || extractBodyAuthor(message.body)
  )
  const normalizedBody = normalizeMessageText(stripOutboundPrefix(message.body))

  if (!senderIdentity || (!normalizedBody && !message.media_type)) {
    return null
  }

  return [
    'rich-outbound-cross-conversation',
    senderIdentity,
    message.media_type ?? '',
    normalizedBody,
    getMessageTimeBucket(message),
  ].join('|')
}

function shouldDedupeRichOutboundAcrossConversations(
  next: SharedGroupMessageRow,
  current: SharedGroupMessageRow
): boolean {
  if (normalizeDirection(next.direction) !== 'outbound' || normalizeDirection(current.direction) !== 'outbound') {
    return false
  }

  const nextConversationId = next.conversation_id?.trim()
  const currentConversationId = current.conversation_id?.trim()

  if (!nextConversationId || !currentConversationId || nextConversationId === currentConversationId) {
    return false
  }

  return true
}

function shouldDedupeInboundAcrossConversations(
  next: SharedGroupMessageRow,
  current: SharedGroupMessageRow
): boolean {
  if (normalizeDirection(next.direction) !== 'inbound' || normalizeDirection(current.direction) !== 'inbound') {
    return false
  }

  const nextConversationId = next.conversation_id?.trim()
  const currentConversationId = current.conversation_id?.trim()

  if (!nextConversationId || !currentConversationId || nextConversationId === currentConversationId) {
    return false
  }

  return !next.external_id || !current.external_id || next.external_id === current.external_id
}

function preferSharedGroupMessage<T extends SharedGroupMessageRow>(next: T, current: T): boolean {
  if (next.external_id && !current.external_id) {
    return true
  }

  if (current.external_id && !next.external_id) {
    return false
  }

  if (next.sender_name && !current.sender_name) {
    return true
  }

  if (current.sender_name && !next.sender_name) {
    return false
  }

  return new Date(next.created_at).getTime() >= new Date(current.created_at).getTime()
}
