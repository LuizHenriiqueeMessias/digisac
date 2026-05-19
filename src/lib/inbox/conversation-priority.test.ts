import { describe, expect, it } from 'vitest'
import {
  getWaitingElapsedCalendarDays,
  getWaitingElapsedMinutes,
  isLateForTeamResponse,
  sortInboxConversations,
} from './conversation-priority'
import type { ConversationWithContact } from '@/types/inbox'

function makeConversation(
  overrides: Partial<ConversationWithContact> & { id: string }
): ConversationWithContact {
  const { id, ...rest } = overrides

  return {
    id,
    status: 'open',
    squad_id: 'squad-1',
    created_at: '2026-04-12T10:00:00.000Z',
    updated_at: '2026-04-12T10:00:00.000Z',
    last_inbound_at: null,
    last_outbound_at: null,
    unread_count: 0,
    contact: {
      id: `contact-${overrides.id}`,
      name: overrides.id,
      phone: '5511999999999',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'Squad',
    },
    last_message: [],
    ...rest,
  }
}

describe('conversation priority', () => {
  const now = new Date('2026-04-12T12:00:00.000Z').getTime()

  it('returns null when the latest outbound already answered the inbound', () => {
    const conversation = makeConversation({
      id: 'answered',
      last_inbound_at: '2026-04-12T11:00:00.000Z',
      last_outbound_at: '2026-04-12T11:10:00.000Z',
    })

    expect(getWaitingElapsedMinutes(conversation, now)).toBeNull()
  })

  it('detects conversations that are late for team response', () => {
    expect(isLateForTeamResponse(makeConversation({
      id: 'late',
      last_inbound_at: '2026-04-12T11:20:00.000Z',
      last_outbound_at: null,
    }), now, 30)).toBe(true)

    expect(isLateForTeamResponse(makeConversation({
      id: 'fresh',
      last_inbound_at: '2026-04-12T11:45:00.000Z',
      last_outbound_at: null,
    }), now, 30)).toBe(false)
  })

  it('puts longest unanswered conversations before answered recent conversations', () => {
    const sorted = sortInboxConversations(
      [
        makeConversation({
          id: 'answered-recent',
          updated_at: '2026-04-12T11:59:00.000Z',
          last_inbound_at: '2026-04-12T11:30:00.000Z',
          last_outbound_at: '2026-04-12T11:45:00.000Z',
        }),
        makeConversation({
          id: 'waiting-short',
          last_inbound_at: '2026-04-12T11:30:00.000Z',
          last_outbound_at: null,
        }),
        makeConversation({
          id: 'waiting-long',
          last_inbound_at: '2026-04-12T10:00:00.000Z',
          last_outbound_at: null,
        }),
      ],
      now
    )

    expect(sorted.map((conversation) => conversation.id)).toEqual([
      'waiting-long',
      'waiting-short',
      'answered-recent',
    ])
  })

  it('keeps pinned conversations above the normal waiting order', () => {
    const sorted = sortInboxConversations(
      [
        makeConversation({
          id: 'waiting-long',
          last_inbound_at: '2026-04-12T10:00:00.000Z',
          last_outbound_at: null,
        }),
        makeConversation({
          id: 'pinned-answered',
          is_pinned: true,
          updated_at: '2026-04-12T09:00:00.000Z',
          last_inbound_at: '2026-04-12T08:00:00.000Z',
          last_outbound_at: '2026-04-12T08:05:00.000Z',
        }),
      ],
      now
    )

    expect(sorted.map((conversation) => conversation.id)).toEqual([
      'pinned-answered',
      'waiting-long',
    ])
  })

  it('orders answered conversations by real message activity instead of metadata updates', () => {
    const sorted = sortInboxConversations(
      [
        makeConversation({
          id: 'metadata-touched-old-message',
          created_at: '2026-04-01T09:00:00.000Z',
          updated_at: '2026-04-12T11:59:00.000Z',
          last_message: [
            {
              body: 'mensagem antiga',
              created_at: '2026-04-08T09:00:00.000Z',
              direction: 'inbound',
            },
          ],
        }),
        makeConversation({
          id: 'real-recent-message',
          created_at: '2026-04-01T09:00:00.000Z',
          updated_at: '2026-04-08T09:00:00.000Z',
          last_message: [
            {
              body: 'mensagem de hoje',
              created_at: '2026-04-12T11:00:00.000Z',
              direction: 'inbound',
            },
          ],
        }),
      ],
      now
    )

    expect(sorted.map((conversation) => conversation.id)).toEqual([
      'real-recent-message',
      'metadata-touched-old-message',
    ])
  })

  it('counts old waiting badges by Sao Paulo calendar days', () => {
    const reference = new Date('2026-04-15T10:00:00.000-03:00').getTime()
    const conversation = makeConversation({
      id: 'calendar-waiting',
      last_inbound_at: '2026-04-11T23:30:00.000-03:00',
      last_outbound_at: null,
    })

    expect(getWaitingElapsedMinutes(conversation, reference)).toBe(4950)
    expect(Math.floor(getWaitingElapsedMinutes(conversation, reference)! / 60 / 24)).toBe(3)
    expect(getWaitingElapsedCalendarDays(conversation, reference)).toBe(4)
  })
})
