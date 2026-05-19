import { describe, expect, it } from 'vitest'
import {
  getTeamWaitingMinutes,
  isTeamWaitingForResponse,
  sortTeamPendingConversations,
  type TeamPendingConversation,
} from './team-pending'

describe('dashboard team pending conversations', () => {
  it('detects conversations waiting after the latest customer message', () => {
    const now = new Date('2026-04-14T15:30:00.000Z').getTime()

    expect(getTeamWaitingMinutes({
      last_inbound_at: '2026-04-14T15:00:00.000Z',
      last_outbound_at: '2026-04-14T14:55:00.000Z',
      unread_count: 0,
    }, now)).toBe(30)
  })

  it('does not flag conversations already answered by the team', () => {
    expect(isTeamWaitingForResponse({
      last_inbound_at: '2026-04-14T15:00:00.000Z',
      last_outbound_at: '2026-04-14T15:02:00.000Z',
      unread_count: 0,
    })).toBe(false)
  })

  it('keeps unread conversations visible even when timestamps are incomplete', () => {
    expect(getTeamWaitingMinutes({
      last_inbound_at: null,
      last_outbound_at: null,
      unread_count: 2,
    })).toBe(1)
  })

  it('sorts oldest pending clients first', () => {
    const rows: TeamPendingConversation[] = [
      pending('newer', 10, 4),
      pending('older', 90, 1),
      pending('same-wait-more-unread', 90, 5),
    ]

    expect(sortTeamPendingConversations(rows).map((row) => row.contactName)).toEqual([
      'same-wait-more-unread',
      'older',
      'newer',
    ])
  })
})

function pending(contactName: string, waitingMinutes: number, unreadCount: number): TeamPendingConversation {
  return {
    conversationId: contactName,
    squadId: 'team',
    squadName: 'Team',
    contactName,
    contactPhone: '5511999999999',
    unreadCount,
    waitingMinutes,
    businessWaitMinutes: waitingMinutes,
    isCurrentLate: waitingMinutes >= 50 && waitingMinutes < 540,
    isBacklog: waitingMinutes >= 540,
    lastInboundAt: '2026-04-14T15:00:00.000Z',
  }
}
