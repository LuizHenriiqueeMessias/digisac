import { describe, expect, it } from 'vitest'
import type { ConversationWithContact } from '@/types/inbox'
import {
  buildInternalLateAlert,
  buildInternalLateAlertSnapshot,
  getInternalAlertBusinessWaitMinutes,
  isInternalBacklogConversation,
  isInternalLateAlertConversation,
  isInternalLateAlertWindowActive,
} from './internal-late-alert'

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
      id: `contact-${id}`,
      name: id,
      phone: '5511999999999',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'Black Panther',
    },
    last_message: [],
    ...rest,
  }
}

describe('buildInternalLateAlert', () => {
  const now = new Date('2026-04-14T12:00:00.000-03:00').getTime()

  it('returns an empty state when there are no late conversations', () => {
    const alert = buildInternalLateAlert([
      makeConversation({
        id: 'fresh',
        last_inbound_at: '2026-04-14T11:20:00.000-03:00',
      }),
      makeConversation({
        id: 'answered',
        last_inbound_at: '2026-04-14T10:00:00.000-03:00',
        last_outbound_at: '2026-04-14T10:15:00.000-03:00',
      }),
    ], now)

    expect(alert).toEqual({
      count: 0,
      oldestConversationId: null,
      oldestContactName: null,
      oldestSquadName: null,
      oldestWaitMinutes: null,
      averageWaitMinutes: null,
    })
  })

  it('summarizes late clients and identifies the oldest one', () => {
    const alert = buildInternalLateAlert([
      makeConversation({
        id: 'thirty-five',
        contact: {
          id: 'contact-35',
          name: 'Cliente Trinta',
          phone: '5511888888888',
          avatar_url: null,
        },
        last_inbound_at: '2026-04-14T11:05:00.000-03:00',
      }),
      makeConversation({
        id: 'seventy',
        contact: {
          id: 'contact-70',
          name: 'Cliente Setenta',
          phone: '5511777777777',
          avatar_url: null,
        },
        squad: {
          id: 'squad-2',
          name: 'Juda',
        },
        last_inbound_at: '2026-04-14T10:50:00.000-03:00',
      }),
      makeConversation({
        id: 'answered',
        last_inbound_at: '2026-04-14T10:30:00.000-03:00',
        last_outbound_at: '2026-04-14T11:30:00.000-03:00',
      }),
    ], now)

    expect(alert).toEqual({
      count: 2,
      oldestConversationId: 'seventy',
      oldestContactName: 'Cliente Setenta',
      oldestSquadName: 'Juda',
      oldestWaitMinutes: 70,
      averageWaitMinutes: 63,
    })
  })

  it('returns the late conversations with the summary in a single scan', () => {
    const snapshot = buildInternalLateAlertSnapshot([
      makeConversation({
        id: 'late',
        last_inbound_at: '2026-04-14T10:50:00.000-03:00',
      }),
      makeConversation({
        id: 'fresh',
        last_inbound_at: '2026-04-14T11:40:00.000-03:00',
      }),
    ], now)

    expect(snapshot.count).toBe(1)
    expect(snapshot.conversations.map((conversation) => conversation.id)).toEqual(['late'])
  })

  it('does not trigger outside Monday to Friday 09:00-18:00 in Sao Paulo', () => {
    const lateConversation = makeConversation({
      id: 'late-after-hours',
      last_inbound_at: '2026-04-14T16:30:00.000-03:00',
    })

    const afterHours = new Date('2026-04-14T18:01:00.000-03:00').getTime()
    const weekend = new Date('2026-04-18T10:00:00.000-03:00').getTime()

    expect(isInternalLateAlertWindowActive(afterHours)).toBe(false)
    expect(isInternalLateAlertWindowActive(weekend)).toBe(false)
    expect(isInternalLateAlertConversation(lateConversation, afterHours)).toBe(false)
    expect(buildInternalLateAlert([lateConversation], afterHours).count).toBe(0)
    expect(buildInternalLateAlert([lateConversation], weekend).count).toBe(0)
  })

  it('counts waiting time only inside business hours across work days', () => {
    const conversation = makeConversation({
      id: 'overnight',
      last_inbound_at: '2026-04-13T17:30:00.000-03:00',
    })

    const nextDay = new Date('2026-04-14T09:20:00.000-03:00').getTime()
    const alert = buildInternalLateAlert([conversation], nextDay)

    expect(getInternalAlertBusinessWaitMinutes(conversation, nextDay)).toBe(50)
    expect(alert.count).toBe(1)
    expect(alert.oldestWaitMinutes).toBe(50)
  })

  it('skips weekend minutes when carrying a wait into Monday', () => {
    const conversation = makeConversation({
      id: 'weekend',
      last_inbound_at: '2026-04-10T17:30:00.000-03:00',
    })

    const monday = new Date('2026-04-13T09:20:00.000-03:00').getTime()

    expect(getInternalAlertBusinessWaitMinutes(conversation, monday)).toBe(50)
    expect(isInternalLateAlertConversation(conversation, monday)).toBe(true)
  })

  it('starts counting after-hours inbound messages on the next business window', () => {
    const conversation = makeConversation({
      id: 'after-hours-inbound',
      last_inbound_at: '2026-04-13T19:00:00.000-03:00',
    })

    const beforeThreshold = new Date('2026-04-14T09:49:00.000-03:00').getTime()
    const atThreshold = new Date('2026-04-14T09:50:00.000-03:00').getTime()

    expect(getInternalAlertBusinessWaitMinutes(conversation, beforeThreshold)).toBe(49)
    expect(isInternalLateAlertConversation(conversation, beforeThreshold)).toBe(false)
    expect(getInternalAlertBusinessWaitMinutes(conversation, atThreshold)).toBe(50)
    expect(isInternalLateAlertConversation(conversation, atThreshold)).toBe(true)
  })

  it('keeps old backlog out of the active late alert', () => {
    const conversation = makeConversation({
      id: 'old-backlog',
      last_inbound_at: '2026-04-10T09:00:00.000-03:00',
    })

    const monday = new Date('2026-04-13T12:00:00.000-03:00').getTime()
    const alert = buildInternalLateAlert([conversation], monday)

    expect(getInternalAlertBusinessWaitMinutes(conversation, monday)).toBe(720)
    expect(isInternalLateAlertConversation(conversation, monday)).toBe(false)
    expect(isInternalBacklogConversation(conversation, monday)).toBe(true)
    expect(alert.count).toBe(0)
  })
})
