import { describe, expect, it } from 'vitest'
import {
  getIncomingMessageSoundKey,
  shouldPlayIncomingMessageSound,
} from './useNotificationSound'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'

describe('incoming message notification sound', () => {
  it('plays only for inbound messages in the selected support account', () => {
    expect(
      shouldPlayIncomingMessageSound({
        direction: 'inbound',
        support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
      })
    ).toBe(true)

    expect(
      shouldPlayIncomingMessageSound({
        direction: 'outbound',
        support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
      })
    ).toBe(false)

    expect(
      shouldPlayIncomingMessageSound(
        {
          direction: 'inbound',
          support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
        },
        DEFAULT_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)
  })

  it('treats legacy messages without support account as Elevax', () => {
    expect(
      shouldPlayIncomingMessageSound({
        direction: 'inbound',
        support_account_id: null,
      })
    ).toBe(true)
  })

  it('uses stable message identifiers for dedupe', () => {
    expect(
      getIncomingMessageSoundKey({
        id: 'row-1',
        message_id: 'message-1',
        external_id: 'external-1',
        conversation_id: 'conversation-1',
        created_at: '2026-04-16T12:00:00.000Z',
      })
    ).toBe('external-1')

    expect(
      getIncomingMessageSoundKey({
        id: 'row-1',
        message_id: null,
        external_id: null,
      })
    ).toBe('row-1')
  })
})
