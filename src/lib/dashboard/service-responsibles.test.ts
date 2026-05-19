import { describe, expect, it } from 'vitest'
import {
  markSquadServiceResponsibleMembers,
  normalizeSquadServiceResponsibleIds,
  summarizeSquadServiceResponsiblePerformance,
} from './service-responsibles'
import type { TeamMemberPerformance } from './team-performance'

function member(overrides: Partial<TeamMemberPerformance>): TeamMemberPerformance {
  return {
    userId: 'user-1',
    agentName: 'Bianca',
    role: 'agent',
    avgMinutes: null,
    messageCount: 0,
    sentMessages: 0,
    failedMessages: 0,
    customerResponses: 0,
    pendingConversations: 0,
    latePendingConversations: 0,
    status: 'idle',
    note: 'Sem respostas no periodo.',
    ...overrides,
  }
}

describe('squad service responsibles', () => {
  it('normalizes selected user ids without duplicates or blank values', () => {
    expect(normalizeSquadServiceResponsibleIds([' user-a ', '', null, 'user-a', 'user-b'])).toEqual([
      'user-a',
      'user-b',
    ])
  })

  it('marks the official service responsibles in the member list', () => {
    const members = [
      { userId: 'user-a', agentName: 'Bianca' },
      { userId: 'user-b', agentName: 'Jessica' },
    ]

    expect(markSquadServiceResponsibleMembers(members, ['user-b'])).toEqual([
      { userId: 'user-a', agentName: 'Bianca', isServiceResponsible: false },
      { userId: 'user-b', agentName: 'Jessica', isServiceResponsible: true },
    ])
  })

  it('summarizes only selected service responsibles', () => {
    const summary = summarizeSquadServiceResponsiblePerformance([
      member({
        userId: 'user-a',
        isServiceResponsible: true,
        pendingConversations: 4,
        latePendingConversations: 1,
        sentMessages: 12,
        failedMessages: 2,
        customerResponses: 7,
      }),
      member({
        userId: 'user-b',
        isServiceResponsible: false,
        pendingConversations: 9,
        latePendingConversations: 5,
        sentMessages: 20,
        failedMessages: 8,
        customerResponses: 11,
      }),
    ])

    expect(summary).toEqual({
      selectedCount: 1,
      pendingConversations: 4,
      latePendingConversations: 1,
      sentMessages: 12,
      failedMessages: 2,
      customerResponses: 7,
    })
  })
})
