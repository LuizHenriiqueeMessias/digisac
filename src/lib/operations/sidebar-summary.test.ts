import { describe, expect, it } from 'vitest'
import type { ConversationWithContact } from '@/types/inbox'
import { buildOperationSidebarSummary } from './sidebar-summary'

function makeConversation(
  overrides: Partial<ConversationWithContact> & { id: string }
): ConversationWithContact {
  const { id, ...rest } = overrides

  return {
    id,
    status: 'open',
    squad_id: 'squad-1',
    created_at: '2026-04-14T09:00:00.000-03:00',
    updated_at: '2026-04-14T09:00:00.000-03:00',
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

describe('buildOperationSidebarSummary', () => {
  it('marks operation as critical when a client passes 50 business minutes', () => {
    const now = new Date('2026-04-14T12:00:00.000-03:00').getTime()
    const summary = buildOperationSidebarSummary([
      makeConversation({
        id: 'critical',
        last_inbound_at: '2026-04-14T10:50:00.000-03:00',
      }),
      makeConversation({
        id: 'watch',
        last_inbound_at: '2026-04-14T11:15:00.000-03:00',
      }),
    ], now)

    expect(summary.status).toBe('critical')
    expect(summary.openCount).toBe(2)
    expect(summary.waitingCount).toBe(2)
    expect(summary.lateCount).toBe(1)
    expect(summary.watchCount).toBe(1)
    expect(summary.backlogCount).toBe(0)
    expect(summary.totalLateCount).toBe(1)
    expect(summary.squads[0]).toMatchObject({
      squadName: 'Black Panther',
      openCount: 2,
      lateCount: 1,
      watchCount: 1,
      oldestWaitMinutes: 70,
    })
  })

  it('marks operation as watch before the 50 minute limit', () => {
    const now = new Date('2026-04-14T12:00:00.000-03:00').getTime()
    const summary = buildOperationSidebarSummary([
      makeConversation({
        id: 'watch',
        last_inbound_at: '2026-04-14T11:15:00.000-03:00',
      }),
    ], now)

    expect(summary.status).toBe('watch')
    expect(summary.watchCount).toBe(1)
    expect(summary.lateCount).toBe(0)
  })

  it('does not mark watch or critical outside business hours', () => {
    const afterHours = new Date('2026-04-14T18:30:00.000-03:00').getTime()
    const summary = buildOperationSidebarSummary([
      makeConversation({
        id: 'late-after-hours',
        last_inbound_at: '2026-04-14T16:00:00.000-03:00',
      }),
    ], afterHours)

    expect(summary.status).toBe('stable')
    expect(summary.businessWindowActive).toBe(false)
    expect(summary.watchCount).toBe(0)
    expect(summary.lateCount).toBe(0)
    expect(summary.backlogCount).toBe(0)
    expect(summary.waitingCount).toBe(1)
  })

  it('keeps old backlog separate from active late clients', () => {
    const now = new Date('2026-04-13T12:00:00.000-03:00').getTime()
    const summary = buildOperationSidebarSummary([
      makeConversation({
        id: 'backlog',
        last_inbound_at: '2026-04-10T09:00:00.000-03:00',
      }),
    ], now)

    expect(summary.status).toBe('stable')
    expect(summary.lateCount).toBe(0)
    expect(summary.backlogCount).toBe(1)
    expect(summary.totalLateCount).toBe(1)
    expect(summary.statusDescription).toBe('Sem atraso novo; 1 pendencia antiga no backlog.')
    expect(summary.squads[0]).toMatchObject({
      lateCount: 0,
      backlogCount: 1,
    })
  })

  it('sorts squads with late clients first', () => {
    const now = new Date('2026-04-14T12:00:00.000-03:00').getTime()
    const summary = buildOperationSidebarSummary([
      makeConversation({
        id: 'fresh-big',
        squad_id: 'squad-1',
        squad: { id: 'squad-1', name: 'Black Panther' },
      }),
      makeConversation({
        id: 'late-small',
        squad_id: 'squad-2',
        squad: { id: 'squad-2', name: 'Financeiro' },
        last_inbound_at: '2026-04-14T10:30:00.000-03:00',
      }),
    ], now)

    expect(summary.squads.map((squad) => squad.squadName)).toEqual([
      'Financeiro',
      'Black Panther',
    ])
  })
})
