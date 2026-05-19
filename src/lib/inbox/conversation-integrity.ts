export type ConversationActivityRecord = {
  created_at: string | null
  updated_at: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
}

export type ConversationActivityMessage = {
  created_at: string | null
  direction: string | null
  status?: string | null
}

export type ConversationActivityPatch = {
  updated_at: string
  last_inbound_at: string | null
  last_outbound_at: string | null
}

function getTimestamp(value: string | null | undefined): number {
  if (!value) {
    return Number.NEGATIVE_INFINITY
  }

  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY
}

function getLatestTimestampValue(values: Array<string | null | undefined>): string | null {
  let latestValue: string | null = null
  let latestTimestamp = Number.NEGATIVE_INFINITY

  for (const value of values) {
    const timestamp = getTimestamp(value)
    if (timestamp > latestTimestamp) {
      latestTimestamp = timestamp
      latestValue = value ?? null
    }
  }

  return latestTimestamp === Number.NEGATIVE_INFINITY ? null : latestValue
}

export function deriveConversationActivityPatch(
  conversation: ConversationActivityRecord,
  messages: ConversationActivityMessage[]
): ConversationActivityPatch | null {
  const latestMessageAt = getLatestTimestampValue(messages.map((message) => message.created_at))
  const latestInboundAt = getLatestTimestampValue(
    messages
      .filter((message) => message.direction === 'inbound')
      .map((message) => message.created_at)
  )
  const latestSuccessfulOutboundAt = getLatestTimestampValue(
    messages
      .filter((message) => message.direction === 'outbound' && message.status !== 'failed')
      .map((message) => message.created_at)
  )

  if (!latestMessageAt) {
    return null
  }

  const nextPatch: ConversationActivityPatch = {
    updated_at: latestMessageAt ?? conversation.created_at ?? conversation.updated_at ?? new Date().toISOString(),
    last_inbound_at: latestInboundAt,
    last_outbound_at: latestSuccessfulOutboundAt,
  }

  if (
    conversation.updated_at === nextPatch.updated_at &&
    conversation.last_inbound_at === nextPatch.last_inbound_at &&
    conversation.last_outbound_at === nextPatch.last_outbound_at
  ) {
    return null
  }

  return nextPatch
}
