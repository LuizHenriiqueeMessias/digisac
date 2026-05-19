import { describe, expect, it } from 'vitest'
import {
  extractZapiMessageId,
  getOutboundRetryDelayMs,
  truncateErrorMessage,
} from './outboundMessageQueueCore.js'

describe('outboundMessageQueueCore', () => {
  it('extracts Z-API ids from known response shapes', () => {
    expect(extractZapiMessageId({ messageId: 'msg-1' })).toBe('msg-1')
    expect(extractZapiMessageId({ zaapId: 'zaap-1' })).toBe('zaap-1')
    expect(extractZapiMessageId({ id: 'id-1' })).toBe('id-1')
  })

  it('backs off outbound retries up to one hour', () => {
    expect(getOutboundRetryDelayMs(1)).toBe(60_000)
    expect(getOutboundRetryDelayMs(4)).toBe(480_000)
    expect(getOutboundRetryDelayMs(99)).toBeLessThanOrEqual(60 * 60 * 1000)
  })

  it('keeps stored errors bounded', () => {
    expect(truncateErrorMessage(new Error('x'.repeat(2500)))).toHaveLength(2000)
  })
})
