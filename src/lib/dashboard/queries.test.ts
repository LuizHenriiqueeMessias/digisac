import { describe, expect, it } from 'vitest'
import {
  buildSquadOperationalSummaries,
  getSquadHealthStatus,
  type SquadOperationalSummary,
} from './squad-summaries'
import { createDefaultSquadDashboardSettings } from './settings'

describe('dashboard squad operational summaries', () => {
  it('prioritizes critical and warning squads before stable squads', () => {
    const summaries = buildSquadOperationalSummaries(
      [
        { id: 'stable', name: 'Financeiro' },
        { id: 'critical', name: 'Monkey' },
        { id: 'warning', name: 'Black Panther' },
      ],
      new Map([
        ['stable', { openConversations: 3, sentMessages: 8, memberCount: 2 }],
        ['critical', { openConversations: 9, activeSlaAlerts: 1, sentMessages: 4, memberCount: 3 }],
        ['warning', { openConversations: 2, failedMessages: 1, sentMessages: 6, memberCount: 2 }],
      ])
    )

    expect(summaries.map((summary) => summary.squadName)).toEqual([
      'Monkey',
      'Black Panther',
      'Financeiro',
    ])
    expect(statuses(summaries)).toEqual(['critical', 'warning', 'stable'])
  })

  it('keeps squads with no current activity visible as stable rows', () => {
    const summaries = buildSquadOperationalSummaries(
      [{ id: 'empty', name: 'Judah' }],
      new Map()
    )

    expect(summaries).toEqual([
      {
        squadId: 'empty',
        squadName: 'Judah',
        openConversations: 0,
        taggedOpenConversations: 0,
        untaggedOpenConversations: 0,
        unansweredConversations: 0,
        activeSlaAlerts: 0,
        watchConversations: 0,
        lateConversations: 0,
        backlogConversations: 0,
        oldestBusinessWaitMinutes: null,
        failedMessages: 0,
        sentMessages: 0,
        customerResponses: 0,
        memberCount: 0,
        openPerMember: 0,
        targetFirstResponseMinutes: 30,
        warningOpenPerMember: 8,
        criticalOpenPerMember: 14,
        warningFailedMessages: 1,
        criticalFailedMessages: 3,
        status: 'stable',
        note: 'Operacao dentro do esperado.',
      },
    ])
  })

  it('keeps customer responses separated from sent team messages', () => {
    const summaries = buildSquadOperationalSummaries(
      [{ id: 'team', name: 'Black Panther' }],
      new Map([
        ['team', { customerResponses: 7, sentMessages: 11, openConversations: 2, memberCount: 2 }],
      ])
    )

    expect(summaries[0]).toMatchObject({
      squadName: 'Black Panther',
      customerResponses: 7,
      sentMessages: 11,
    })
  })

  it('keeps tagged and untagged squad queues separated', () => {
    const summaries = buildSquadOperationalSummaries(
      [{ id: 'team', name: 'Jaguar' }],
      new Map([
        [
          'team',
          {
            openConversations: 7,
            taggedOpenConversations: 5,
            untaggedOpenConversations: 2,
            sentMessages: 4,
            memberCount: 2,
          },
        ],
      ])
    )

    expect(summaries[0]).toMatchObject({
      openConversations: 7,
      taggedOpenConversations: 5,
      untaggedOpenConversations: 2,
      status: 'warning',
      note: '2 clientes sem tag de responsavel.',
    })
  })

  it('marks open queues without members as critical before other warnings', () => {
    expect(getSquadHealthStatus({
      openConversations: 4,
      unansweredConversations: 0,
      activeSlaAlerts: 0,
      failedMessages: 2,
      sentMessages: 0,
      customerResponses: 0,
      memberCount: 0,
    })).toEqual({
      status: 'critical',
      note: 'Fila aberta sem membros vinculados.',
    })
  })

  it('uses per-member load thresholds to flag overloaded squads', () => {
    expect(getSquadHealthStatus({
      openConversations: 18,
      unansweredConversations: 0,
      activeSlaAlerts: 0,
      failedMessages: 0,
      sentMessages: 12,
      customerResponses: 4,
      memberCount: 2,
    })).toEqual({
      status: 'warning',
      note: 'Carga em atencao: 9 abertas por membro.',
    })

    expect(getSquadHealthStatus({
      openConversations: 30,
      unansweredConversations: 0,
      activeSlaAlerts: 0,
      failedMessages: 0,
      sentMessages: 12,
      customerResponses: 4,
      memberCount: 2,
    })).toEqual({
      status: 'critical',
      note: 'Carga alta: 15 abertas por membro.',
    })
  })

  it('flags teams with conversations waiting for an answer', () => {
    expect(getSquadHealthStatus({
      openConversations: 4,
      unansweredConversations: 2,
      activeSlaAlerts: 0,
      failedMessages: 0,
      sentMessages: 6,
      customerResponses: 3,
      memberCount: 2,
    })).toEqual({
      status: 'warning',
      note: '2 conversas sem resposta do team.',
    })
  })

  it('flags active late clients before backlog cleanup', () => {
    expect(getSquadHealthStatus({
      openConversations: 4,
      unansweredConversations: 2,
      activeSlaAlerts: 0,
      lateConversations: 1,
      failedMessages: 0,
      sentMessages: 6,
      customerResponses: 3,
      memberCount: 2,
    })).toEqual({
      status: 'critical',
      note: '1 cliente acima de 50 min uteis hoje.',
    })

    expect(getSquadHealthStatus({
      openConversations: 4,
      unansweredConversations: 0,
      activeSlaAlerts: 0,
      backlogConversations: 2,
      failedMessages: 0,
      sentMessages: 6,
      customerResponses: 3,
      memberCount: 2,
    })).toEqual({
      status: 'warning',
      note: '2 pendencias antigas para limpar.',
    })
  })

  it('allows dashboard thresholds to be tuned without changing summary data', () => {
    const summaries = buildSquadOperationalSummaries(
      [{ id: 'team', name: 'Jaguar' }],
      new Map([
        ['team', { openConversations: 18, sentMessages: 5, memberCount: 3 }],
      ]),
      {
        warningOpenPerMember: 5,
        criticalOpenPerMember: 7,
        warningFailedMessages: 2,
        criticalFailedMessages: 4,
      }
    )

    expect(summaries[0]).toMatchObject({
      openPerMember: 6,
      warningOpenPerMember: 5,
      criticalOpenPerMember: 7,
      status: 'warning',
      note: 'Carga em atencao: 6 abertas por membro.',
    })
  })

  it('applies dashboard settings independently for each squad', () => {
    const summaries = buildSquadOperationalSummaries(
      [
        { id: 'finance', name: 'Financeiro' },
        { id: 'sales', name: 'Vendas' },
      ],
      new Map([
        ['finance', { openConversations: 8, sentMessages: 4, memberCount: 2 }],
        ['sales', { openConversations: 8, sentMessages: 4, memberCount: 2 }],
      ]),
      new Map([
        [
          'finance',
          {
            ...createDefaultSquadDashboardSettings('finance'),
            warningOpenPerMember: 3,
            criticalOpenPerMember: 4,
            targetFirstResponseMinutes: 20,
          },
        ],
        [
          'sales',
          {
            ...createDefaultSquadDashboardSettings('sales'),
            warningOpenPerMember: 8,
            criticalOpenPerMember: 12,
            targetFirstResponseMinutes: 45,
          },
        ],
      ])
    )

    expect(summaries).toEqual([
      expect.objectContaining({
        squadName: 'Financeiro',
        targetFirstResponseMinutes: 20,
        status: 'critical',
        note: 'Carga alta: 4 abertas por membro.',
      }),
      expect.objectContaining({
        squadName: 'Vendas',
        targetFirstResponseMinutes: 45,
        status: 'stable',
      }),
    ])
  })
})

function statuses(rows: SquadOperationalSummary[]): Array<SquadOperationalSummary['status']> {
  return rows.map((row) => row.status)
}
