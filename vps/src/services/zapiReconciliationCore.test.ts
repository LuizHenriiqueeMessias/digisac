import { describe, expect, it } from 'vitest'
import {
  buildQueueMessagePayload,
  detectChatActivityDrift,
  extractChats,
  extractQueuePage,
  filterRecentChats,
  getZapiPhoneVariants,
  normalizeZapiTimestampMs,
  shouldSyncEmptyConversationActivity,
} from './zapiReconciliationCore.js'

describe('zapiReconciliationCore', () => {
  it('extracts queue messages from tolerant response shapes', () => {
    const page = extractQueuePage({
      messages: [{ id: 'm1' }, null, { id: 'm2' }],
      pagingState: 'next-page',
      hasMore: true,
    })

    expect(page.messages).toEqual([{ id: 'm1' }, { id: 'm2' }])
    expect(page.pagingState).toBe('next-page')
    expect(page.hasMore).toBe(true)
  })

  it('builds a webhook-compatible payload from a Z-API queue item', () => {
    const payload = buildQueueMessagePayload(
      {
        MessageId: 'queue-message-1',
        Phone: '120363025555555555@g.us',
        Message: 'Bom dia, pessoal',
        SenderName: 'Jessica',
        CreatedAt: 1_713_373_200,
      },
      { instanceId: 'instance-1' },
      Date.UTC(2026, 3, 17)
    )

    expect(payload).toMatchObject({
      instanceId: 'instance-1',
      messageId: 'queue-message-1',
      phone: '120363025555555555-group',
      fromMe: true,
      isGroup: true,
      text: { message: 'Bom dia, pessoal' },
      momment: 1_713_373_200_000,
    })
  })

  it('does not build queue payloads without safe identity or body', () => {
    expect(
      buildQueueMessagePayload({ Phone: '5511999999999', Message: 'oi' }, { instanceId: 'instance' })
    ).toBeNull()
    expect(
      buildQueueMessagePayload({ MessageId: 'm1', Phone: '5511999999999' }, { instanceId: 'instance' })
    ).toBeNull()
  })

  it('normalizes unix seconds, unix milliseconds and ISO strings', () => {
    const expected = Date.UTC(2026, 3, 17, 12, 0)

    expect(normalizeZapiTimestampMs(expected / 1000)).toBe(expected)
    expect(normalizeZapiTimestampMs(expected)).toBe(expected)
    expect(normalizeZapiTimestampMs(new Date(expected).toISOString())).toBe(expected)
  })

  it('extracts chat activity using common Z-API response aliases', () => {
    const chats = extractChats({
      data: [
        {
          phone: '5511999999999',
          name: 'Cliente',
          lastMessageTime: 1_776_435_600_000,
        },
        {
          id: '120363025555555555@g.us',
          Name: 'Grupo TikTok',
          IsGroup: true,
          updatedAt: '2026-04-17T15:00:00.000Z',
        },
      ],
    })

    expect(chats).toEqual([
      {
        phone: '5511999999999',
        name: 'Cliente',
        isGroup: false,
        lastMessageAtMs: 1_776_435_600_000,
      },
      {
        phone: '120363025555555555-group',
        name: 'Grupo TikTok',
        isGroup: true,
        lastMessageAtMs: Date.parse('2026-04-17T15:00:00.000Z'),
      },
    ])
  })

  it('detects Z-API activity that is newer than database activity', () => {
    expect(detectChatActivityDrift(10_000, 7_000, 2_000)).toEqual({
      isAhead: true,
      driftMs: 3_000,
    })
    expect(detectChatActivityDrift(10_000, 9_000, 2_000)).toEqual({
      isAhead: false,
      driftMs: 1_000,
    })
  })

  it('keeps group and direct phone variants scoped for lookup', () => {
    expect(getZapiPhoneVariants('120363025555555555@g.us', true)).toEqual([
      '120363025555555555-group',
      '120363025555555555@g.us',
    ])
    expect(getZapiPhoneVariants('+55 11 99999-9999')).toContain('5511999999999')
  })

  it('keeps detailed reconciliation focused on recent chats', () => {
    const now = Date.UTC(2026, 3, 20, 12, 0)
    const lookbackMs = 7 * 24 * 60 * 60 * 1000

    expect(
      filterRecentChats(
        [
          { phone: 'recent', name: null, isGroup: false, lastMessageAtMs: now - 60_000 },
          { phone: 'old', name: null, isGroup: false, lastMessageAtMs: now - lookbackMs - 1 },
          { phone: 'empty', name: null, isGroup: false, lastMessageAtMs: null },
        ],
        lookbackMs,
        now
      ).map((chat) => chat.phone)
    ).toEqual(['recent'])
  })

  it('syncs metadata activity only for conversations without stored messages or activity', () => {
    expect(
      shouldSyncEmptyConversationActivity({
        zapiLastMessageAtMs: Date.UTC(2026, 3, 17, 12, 0),
        latestMessageAtMs: null,
        lastInboundAtMs: null,
        lastOutboundAtMs: null,
      })
    ).toBe(true)

    expect(
      shouldSyncEmptyConversationActivity({
        zapiLastMessageAtMs: Date.UTC(2026, 3, 17, 12, 0),
        latestMessageAtMs: Date.UTC(2026, 3, 17, 11, 59),
        lastInboundAtMs: null,
        lastOutboundAtMs: null,
      })
    ).toBe(false)

    expect(
      shouldSyncEmptyConversationActivity({
        zapiLastMessageAtMs: Date.UTC(2026, 3, 17, 12, 0),
        latestMessageAtMs: null,
        lastInboundAtMs: Date.UTC(2026, 3, 17, 11, 59),
        lastOutboundAtMs: null,
      })
    ).toBe(false)
  })
})
