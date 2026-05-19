export function extractZapiMessageId(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const response = value as { messageId?: unknown; zaapId?: unknown; id?: unknown }
  const messageId = response.messageId ?? response.zaapId ?? response.id
  return typeof messageId === 'string' && messageId.trim() ? messageId.trim() : null
}

export function getOutboundRetryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(6, Math.trunc(attempt || 1)))
  return Math.min(60 * 60 * 1000, 2 ** (safeAttempt - 1) * 60 * 1000)
}

export function truncateErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 2000)
}
