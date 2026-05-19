import { describe, expect, it } from 'vitest'
import { deriveConversationActivityPatch } from './conversation-integrity'

describe('conversation-integrity', () => {
  it('repairs stale conversation activity from the latest real messages', () => {
    expect(
      deriveConversationActivityPatch(
        {
          created_at: '2026-04-17T09:00:00.000Z',
          updated_at: '2026-04-17T10:00:00.000Z',
          last_inbound_at: '2026-04-17T09:30:00.000Z',
          last_outbound_at: '2026-04-17T09:45:00.000Z',
        },
        [
          {
            created_at: '2026-04-17T17:53:00.000Z',
            direction: 'inbound',
            status: 'sent',
          },
          {
            created_at: '2026-04-17T17:48:00.000Z',
            direction: 'outbound',
            status: 'sent',
          },
        ]
      )
    ).toEqual({
      updated_at: '2026-04-17T17:53:00.000Z',
      last_inbound_at: '2026-04-17T17:53:00.000Z',
      last_outbound_at: '2026-04-17T17:48:00.000Z',
    })
  })

  it('does not let failed outbound messages mark a client as answered', () => {
    expect(
      deriveConversationActivityPatch(
        {
          created_at: '2026-04-17T09:00:00.000Z',
          updated_at: '2026-04-17T14:41:00.000Z',
          last_inbound_at: '2026-04-17T14:40:00.000Z',
          last_outbound_at: null,
        },
        [
          {
            created_at: '2026-04-17T14:46:00.000Z',
            direction: 'outbound',
            status: 'failed',
          },
          {
            created_at: '2026-04-17T14:40:00.000Z',
            direction: 'inbound',
            status: 'sent',
          },
        ]
      )
    ).toEqual({
      updated_at: '2026-04-17T14:46:00.000Z',
      last_inbound_at: '2026-04-17T14:40:00.000Z',
      last_outbound_at: null,
    })
  })

  it('returns null when the conversation is already consistent', () => {
    expect(
      deriveConversationActivityPatch(
        {
          created_at: '2026-04-17T09:00:00.000Z',
          updated_at: '2026-04-17T11:00:00.000Z',
          last_inbound_at: '2026-04-17T10:00:00.000Z',
          last_outbound_at: '2026-04-17T11:00:00.000Z',
        },
        [
          {
            created_at: '2026-04-17T11:00:00.000Z',
            direction: 'outbound',
            status: 'sent',
          },
          {
            created_at: '2026-04-17T10:00:00.000Z',
            direction: 'inbound',
            status: 'sent',
          },
        ]
      )
    ).toBeNull()
  })
})
