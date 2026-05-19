import { describe, expect, it } from 'vitest'
import {
  buildTeamMemberCustomerResponseVolumes,
  buildTeamMemberPendingLoads,
  buildTeamMemberPerformance,
  formatTeamMemberResponseTime,
  getTeamMemberPerformanceStatus,
} from './team-performance'

describe('dashboard team member performance', () => {
  it('classifies members against the team response target', () => {
    expect(getTeamMemberPerformanceStatus(20, 5, 30)).toBe('on_target')
    expect(getTeamMemberPerformanceStatus(35, 5, 30)).toBe('watch')
    expect(getTeamMemberPerformanceStatus(50, 5, 30)).toBe('late')
    expect(getTeamMemberPerformanceStatus(null, 0, 30)).toBe('idle')
  })

  it('keeps members without messages visible in the team panel', () => {
    const rows = buildTeamMemberPerformance(
      [
        { userId: 'u1', agentName: 'Jessica', role: 'agent' },
        { userId: 'u2', agentName: 'Maria Gabriela', role: 'leader' },
      ],
      [
        { agentName: 'Jessica / Black Panther', avgMinutes: 18, messageCount: 7 },
      ],
      30,
      [
        { agentName: 'Jessica', sentMessages: 22, failedMessages: 0 },
      ],
      [
        { agentName: 'Jessica', customerResponses: 4 },
      ],
      [
        { agentName: 'Maria Gabriela', pendingConversations: 1, latePendingConversations: 0 },
      ]
    )

    expect(rows).toEqual([
      expect.objectContaining({
        agentName: 'Maria Gabriela',
        status: 'watch',
        messageCount: 0,
        sentMessages: 0,
        failedMessages: 0,
        customerResponses: 0,
        pendingConversations: 1,
      }),
      expect.objectContaining({
        agentName: 'Jessica',
        status: 'on_target',
        messageCount: 7,
        sentMessages: 22,
        failedMessages: 0,
        customerResponses: 4,
        pendingConversations: 0,
      }),
    ])
  })

  it('surfaces failed sends per attendant as attention status', () => {
    const rows = buildTeamMemberPerformance(
      [
        { userId: 'u1', agentName: 'Jessica', role: 'agent' },
      ],
      [],
      30,
      [
        { agentName: 'Jessica', sentMessages: 3, failedMessages: 2 },
      ]
    )

    expect(rows[0]).toEqual(expect.objectContaining({
      agentName: 'Jessica',
      failedMessages: 2,
      status: 'watch',
      note: '2 falhas de envio no periodo.',
    }))
  })

  it('attributes customer responses to the last agent who sent before the inbound', () => {
    const rows = buildTeamMemberCustomerResponseVolumes(
      [
        {
          conversationId: 'c1',
          direction: 'outbound',
          senderName: 'Jessica / Black Panther',
          createdAt: '2026-04-14T11:55:00.000Z',
          status: 'sent',
        },
        {
          conversationId: 'c1',
          direction: 'inbound',
          senderName: 'Cliente',
          createdAt: '2026-04-14T12:02:00.000Z',
        },
        {
          conversationId: 'c2',
          direction: 'outbound',
          senderName: 'Maria Gabriela / Financeiro',
          createdAt: '2026-04-14T12:05:00.000Z',
          status: 'sent',
        },
        {
          conversationId: 'c2',
          direction: 'inbound',
          senderName: 'Cliente',
          createdAt: '2026-04-14T12:07:00.000Z',
        },
        {
          conversationId: 'c2',
          direction: 'inbound',
          senderName: 'Cliente',
          createdAt: '2026-04-14T12:09:00.000Z',
        },
      ],
      '2026-04-14T12:00:00.000Z'
    )

    expect(rows).toEqual([
      { agentName: 'Maria Gabriela', customerResponses: 2 },
      { agentName: 'Jessica', customerResponses: 1 },
    ])
  })

  it('attributes pending conversations to the last outbound agent before the client', () => {
    const rows = buildTeamMemberPendingLoads(
      [
        {
          conversationId: 'c1',
          waitingMinutes: 12,
          lastInboundAt: '2026-04-14T12:30:00.000Z',
        },
        {
          conversationId: 'c2',
          waitingMinutes: 46,
          lastInboundAt: '2026-04-14T12:35:00.000Z',
        },
      ],
      [
        {
          conversationId: 'c1',
          direction: 'outbound',
          senderName: 'Jessica / Black Panther',
          createdAt: '2026-04-14T12:10:00.000Z',
          status: 'sent',
        },
        {
          conversationId: 'c2',
          direction: 'outbound',
          senderName: 'Jessica / Black Panther',
          createdAt: '2026-04-14T12:20:00.000Z',
          status: 'sent',
        },
        {
          conversationId: 'c2',
          direction: 'outbound',
          senderName: 'Maria / Financeiro',
          createdAt: '2026-04-14T12:40:00.000Z',
          status: 'sent',
        },
      ]
    )

    expect(rows).toEqual([
      { agentName: 'Jessica', pendingConversations: 2, latePendingConversations: 1 },
    ])
  })

  it('formats response time consistently', () => {
    expect(formatTeamMemberResponseTime(null)).toBe('--')
    expect(formatTeamMemberResponseTime(2.5)).toBe('2m 30s')
  })
})
