import { describe, expect, it } from 'vitest'
import { formatDashboardMinutes, normalizeSquadDashboardSettings } from './settings'

describe('dashboard settings', () => {
  it('normalizes missing rows to safe defaults', () => {
    expect(normalizeSquadDashboardSettings(null)).toMatchObject({
      squadId: null,
      targetFirstResponseMinutes: 30,
      warningOpenPerMember: 8,
      criticalOpenPerMember: 14,
      warningFailedMessages: 1,
      criticalFailedMessages: 3,
      showResponseTimeCard: true,
      showAgentRanking: true,
    })
  })

  it('keeps critical thresholds above warning thresholds', () => {
    expect(
      normalizeSquadDashboardSettings({
        squad_id: 'squad-1',
        target_first_response_minutes: 0,
        warning_open_per_member: 9,
        critical_open_per_member: 5,
        warning_failed_messages: 4,
        critical_failed_messages: 1,
      })
    ).toMatchObject({
      squadId: 'squad-1',
      targetFirstResponseMinutes: 1,
      warningOpenPerMember: 9,
      criticalOpenPerMember: 9,
      warningFailedMessages: 4,
      criticalFailedMessages: 4,
    })
  })

  it('formats minute goals for compact dashboard labels', () => {
    expect(formatDashboardMinutes(30)).toBe('30m')
    expect(formatDashboardMinutes(60)).toBe('1h')
    expect(formatDashboardMinutes(95)).toBe('1h 35m')
  })
})
