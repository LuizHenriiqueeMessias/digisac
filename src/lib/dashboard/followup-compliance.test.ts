import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { followupComplianceInternals } from './followup-compliance'

describe('followup-compliance', () => {
  it('flags fixed and movable Brazilian national holidays', () => {
    expect(followupComplianceInternals.isBrazilNationalHoliday('2026-11-20')).toBe(true)
    expect(followupComplianceInternals.isBrazilNationalHoliday('2026-04-03')).toBe(true)
    expect(followupComplianceInternals.isBrazilNationalHoliday('2026-04-06')).toBe(false)
  })

  it('builds only Monday, Wednesday and Friday touch dates', () => {
    expect(
      followupComplianceInternals.buildTouchDateKeys('2026-05-04', '2026-05-11')
    ).toEqual(['2026-05-04', '2026-05-06', '2026-05-08', '2026-05-11'])
  })

  it('reconstructs assignment intervals from audit events', () => {
    const intervals = followupComplianceInternals.buildAssignmentIntervals(
      {
        id: 'group-1',
        name: 'Bondai - Mercado Livre',
        phone: '5511999999999-group',
        created_at: '2026-04-20T12:00:00.000Z',
        default_squad_id: 'squad-b',
        support_account_id: 'support-1',
      },
      [
        {
          createdAt: '2026-05-07T17:00:00.000Z',
          contactId: 'group-1',
          fromSquadId: 'squad-a',
          toSquadId: 'squad-b',
        },
      ]
    )

    expect(intervals).toEqual([
      {
        squadId: 'squad-a',
        startAt: '2026-05-04T03:00:00.000Z',
        endAt: '2026-05-07T17:00:00.000Z',
      },
      {
        squadId: 'squad-b',
        startAt: '2026-05-07T17:00:00.000Z',
        endAt: null,
      },
    ])
  })

  it('marks same-day assignments after 12h as not applicable', () => {
    const cell = followupComplianceInternals.buildTouchCell({
      groupPhone: '5511999999999-group',
      squadId: 'squad-a',
      dateKey: '2026-05-04',
      label: 'seg 04/05',
      allIntervals: [
        {
          squadId: 'squad-a',
          startAt: '2026-05-04T15:30:00.000Z',
          endAt: null,
        },
      ],
      successByKey: new Map(),
      nowIso: '2026-05-04T18:30:00.000Z',
      todayKey: '2026-05-04',
      nowMinutes: 18 * 60,
    })

    expect(cell.status).toBe('na')
  })

  it('marks a closed touch day with no official message as missed', () => {
    const cell = followupComplianceInternals.buildTouchCell({
      groupPhone: '5511999999999-group',
      squadId: 'squad-a',
      dateKey: '2026-05-04',
      label: 'seg 04/05',
      allIntervals: [
        {
          squadId: 'squad-a',
          startAt: '2026-05-04T03:00:00.000Z',
          endAt: null,
        },
      ],
      successByKey: new Map(),
      nowIso: '2026-05-04T22:00:00.000Z',
      todayKey: '2026-05-04',
      nowMinutes: 20 * 60,
    })

    expect(cell.status).toBe('missed')
  })

  it('marks a valid official touch as success with actor and time', () => {
    const successByKey = new Map([
      [
        'squad-a::5511999999999-group::2026-05-04',
        {
          actorLabel: 'Igor Elevate',
          processedAt: '2026-05-04T18:20:00.000Z',
          processedTimeLabel: '15:20',
        },
      ],
    ])

    const cell = followupComplianceInternals.buildTouchCell({
      groupPhone: '5511999999999-group',
      squadId: 'squad-a',
      dateKey: '2026-05-04',
      label: 'seg 04/05',
      allIntervals: [
        {
          squadId: 'squad-a',
          startAt: '2026-05-04T03:00:00.000Z',
          endAt: null,
        },
      ],
      successByKey,
      nowIso: '2026-05-04T19:00:00.000Z',
      todayKey: '2026-05-04',
      nowMinutes: 18 * 60,
    })

    expect(cell).toMatchObject({
      status: 'success',
      actorLabel: 'Igor Elevate',
      processedTimeLabel: '15:20',
    })
  })

  it('keeps the current day pending while the cutoff has not closed', () => {
    const state = followupComplianceInternals.resolveOpenTouchState({
      groupPhone: '5511999999999-group',
      squadId: 'squad-a',
      allIntervals: [
        {
          squadId: 'squad-a',
          startAt: '2026-05-06T03:00:00.000Z',
          endAt: null,
        },
      ],
      successByKey: new Map(),
      nowIso: '2026-05-06T19:30:00.000Z',
      todayKey: '2026-05-06',
      nowMinutes: 16 * 60 + 30,
    })

    expect(state).toBe('pending')
  })
})
