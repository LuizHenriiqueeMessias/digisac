import { describe, expect, it } from 'vitest'
import { buildDashboardActionCenter } from './action-center'
import type { SquadOperationalSummary } from './squad-summaries'
import type { TeamMemberPerformance } from './team-performance'
import type { TeamPendingConversation } from './team-pending'

function summary(overrides: Partial<SquadOperationalSummary> = {}): SquadOperationalSummary {
  return {
    squadId: 'black-panther',
    squadName: 'Black Panther',
    openConversations: 4,
    taggedOpenConversations: 4,
    untaggedOpenConversations: 0,
    unansweredConversations: 0,
    activeSlaAlerts: 0,
    watchConversations: 0,
    lateConversations: 0,
    backlogConversations: 0,
    oldestBusinessWaitMinutes: null,
    failedMessages: 0,
    sentMessages: 10,
    customerResponses: 5,
    memberCount: 2,
    openPerMember: 2,
    targetFirstResponseMinutes: 30,
    warningOpenPerMember: 8,
    criticalOpenPerMember: 14,
    warningFailedMessages: 1,
    criticalFailedMessages: 3,
    status: 'stable',
    note: 'Operacao dentro do esperado.',
    ...overrides,
  }
}

function member(overrides: Partial<TeamMemberPerformance> = {}): TeamMemberPerformance {
  return {
    userId: 'u1',
    agentName: 'Jessica',
    role: 'agent',
    avgMinutes: 10,
    messageCount: 3,
    sentMessages: 12,
    failedMessages: 0,
    customerResponses: 4,
    pendingConversations: 0,
    latePendingConversations: 0,
    status: 'on_target',
    note: 'Dentro da meta de 30m.',
    ...overrides,
  }
}

function pending(overrides: Partial<TeamPendingConversation> = {}): TeamPendingConversation {
  return {
    conversationId: 'c1',
    squadId: 'black-panther',
    squadName: 'Black Panther',
    contactName: 'Cliente A',
    contactPhone: '5511999999999',
    unreadCount: 2,
    waitingMinutes: 42,
    businessWaitMinutes: 42,
    isCurrentLate: false,
    isBacklog: false,
    lastInboundAt: '2026-04-14T12:00:00.000Z',
    ...overrides,
  }
}

describe('dashboard action center', () => {
  it('prioritizes the oldest late client conversation', () => {
    const state = buildDashboardActionCenter({
      squadSummaries: [
        summary({
          unansweredConversations: 1,
          lateConversations: 1,
          status: 'critical',
          note: '1 cliente acima de 50 min uteis hoje.',
        }),
      ],
      pendingConversations: [pending({ waitingMinutes: 55, businessWaitMinutes: 55, isCurrentLate: true })],
      teamMembers: [],
      slaActive: 0,
      selectedSquadId: 'black-panther',
      period: 'day',
    })

    expect(state.severity).toBe('critical')
    expect(state.items[0]).toMatchObject({
      kind: 'conversation',
      severity: 'critical',
      title: 'Responder atrasadas de hoje',
      actionLabel: 'Ver atrasadas',
      href: '/inbox?squad=black-panther&filter=late',
    })
  })

  it('surfaces active SLA and agent support actions without repeating the same team alert', () => {
    const state = buildDashboardActionCenter({
      squadSummaries: [summary({ activeSlaAlerts: 2, status: 'critical', note: '2 SLAs ativos agora.' })],
      pendingConversations: [],
      teamMembers: [
        member({
          userId: 'u2',
          agentName: 'Maria Gabriela',
          pendingConversations: 3,
          latePendingConversations: 1,
          status: 'late',
        }),
      ],
      slaActive: 2,
      selectedSquadId: 'black-panther',
      period: 'week',
    })

    expect(state.statusLabel).toBe('Acao do dia')
    expect(state.items.map((item) => item.kind)).toEqual(['sla', 'agent'])
    expect(state.items[1]).toMatchObject({
      title: 'Apoiar Maria Gabriela',
      href: '/dashboard?period=week&squad=black-panther&agent=Maria+Gabriela',
    })
  })

  it('keeps backlog and data quality as cleanup actions outside daily urgency', () => {
    const state = buildDashboardActionCenter({
      squadSummaries: [summary({ backlogConversations: 3, status: 'warning', note: '3 pendencias antigas para limpar.' })],
      pendingConversations: [],
      teamMembers: [],
      slaActive: 0,
      dataQuality: {
        generatedAt: '2026-04-14T12:00:00.000Z',
        openConversations: 10,
        duplicateContactSquadPairs: 1,
        duplicateOpenConversationRows: 2,
        zeroDirectMessageOpenConversations: 1,
        unlinkedNamedGroups: 1,
        duplicateSamples: [],
        zeroDirectMessageSamples: [],
        unlinkedNamedGroupSamples: [],
      },
      selectedSquadId: undefined,
      period: 'day',
    })

    expect(state.items.map((item) => item.kind)).toContain('backlog')
    expect(state.items.map((item) => item.kind)).toContain('quality')
  })

  it('keeps a stable follow-up action when there is no urgent work', () => {
    const state = buildDashboardActionCenter({
      squadSummaries: [summary()],
      pendingConversations: [],
      teamMembers: [member()],
      slaActive: 0,
      selectedSquadId: undefined,
      period: 'day',
    })

    expect(state).toMatchObject({
      severity: 'stable',
      statusLabel: 'Dia saudavel',
    })
    expect(state.items).toEqual([
      expect.objectContaining({
        kind: 'stable',
        title: 'Black Panther com retorno ativo',
        href: '/dashboard?period=day&squad=black-panther',
      }),
    ])
  })
})
