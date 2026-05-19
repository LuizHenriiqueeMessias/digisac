import { describe, expect, it } from 'vitest'
import {
  buildDataQualitySnapshot,
  buildDuplicateConversationCleanupPlan,
  buildUnlinkedNamedGroupSamples,
  buildZeroDirectMessageSamples,
  findDuplicateOpenConversations,
  type DataQualityConversationRow,
} from './data-quality-core'

function conversation(overrides: Partial<DataQualityConversationRow>): DataQualityConversationRow {
  return {
    id: 'conversation-1',
    contact_id: 'contact-1',
    squad_id: 'squad-1',
    status: 'open',
    created_at: '2026-04-14T10:00:00.000Z',
    updated_at: '2026-04-14T10:00:00.000Z',
    last_inbound_at: null,
    last_outbound_at: null,
    contact: { id: 'contact-1', name: 'Jessica', phone: '5511999999999' },
    squad: { id: 'squad-1', name: 'Black Panther' },
    ...overrides,
  }
}

describe('data-quality-core', () => {
  it('keeps the newest open conversation and reports the older duplicates', () => {
    const groups = findDuplicateOpenConversations([
      conversation({
        id: 'old-conversation',
        updated_at: '2026-04-14T09:00:00.000Z',
      }),
      conversation({
        id: 'new-conversation',
        updated_at: '2026-04-14T11:00:00.000Z',
      }),
      conversation({
        id: 'other-squad',
        squad_id: 'squad-2',
        squad: { id: 'squad-2', name: 'Financeiro' },
      }),
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      contactId: 'contact-1',
      squadId: 'squad-1',
      contactName: 'Jessica',
      squadName: 'Black Panther',
      count: 2,
      keepConversationId: 'new-conversation',
      duplicateConversationIds: ['old-conversation'],
    })
  })

  it('builds zero-message samples with contact and squad labels', () => {
    const rows = [
      conversation({ id: 'with-message' }),
      conversation({
        id: 'without-message',
        contact: null,
        squad: null,
        updated_at: '2026-04-14T12:00:00.000Z',
      }),
    ]
    const messageCounts = new Map([
      ['with-message', 3],
      ['without-message', 0],
    ])

    expect(buildZeroDirectMessageSamples(rows, messageCounts, 5)).toEqual([
      {
        conversationId: 'without-message',
        contactName: 'Contato sem nome',
        contactPhone: null,
        squadName: 'Squad desconhecido',
        updatedAt: '2026-04-14T12:00:00.000Z',
        lastInboundAt: null,
        lastOutboundAt: null,
      },
    ])
  })

  it('summarizes duplicate and zero-message totals for operations', () => {
    const rows = [
      conversation({ id: 'duplicate-old', updated_at: '2026-04-14T09:00:00.000Z' }),
      conversation({ id: 'duplicate-new', updated_at: '2026-04-14T11:00:00.000Z' }),
      conversation({ id: 'empty-conversation', contact_id: 'contact-2', contact: { id: 'contact-2', name: 'Maria', phone: null } }),
    ]
    const messageCounts = new Map([
      ['duplicate-old', 2],
      ['duplicate-new', 2],
      ['empty-conversation', 0],
    ])

    const snapshot = buildDataQualitySnapshot(rows, messageCounts, {
      generatedAt: '2026-04-14T13:00:00.000Z',
      unlinkedNamedGroupRows: [
        {
          contactId: 'group-1',
          contactName: 'Dilla moda',
          contactPhone: '120363425475687597-group',
          linkedSquadName: 'Jaguar',
          linkedConversationStatus: 'closed',
          updatedAt: '2026-04-14T13:00:00.000Z',
        },
      ],
    })

    expect(snapshot).toMatchObject({
      generatedAt: '2026-04-14T13:00:00.000Z',
      openConversations: 3,
      duplicateContactSquadPairs: 1,
      duplicateOpenConversationRows: 1,
      zeroDirectMessageOpenConversations: 1,
      unlinkedNamedGroups: 1,
    })
    expect(snapshot.duplicateSamples[0]?.keepConversationId).toBe('duplicate-new')
    expect(snapshot.zeroDirectMessageSamples[0]?.conversationId).toBe('empty-conversation')
    expect(snapshot.unlinkedNamedGroupSamples[0]?.contactName).toBe('Dilla moda')
  })

  it('caps unlinked named group samples to the configured limit', () => {
    expect(
      buildUnlinkedNamedGroupSamples([
        {
          contactId: 'group-1',
          contactName: 'Dilla moda',
          contactPhone: '120363425475687597-group',
          linkedSquadName: 'Jaguar',
          linkedConversationStatus: 'closed',
          updatedAt: '2026-04-14T13:00:00.000Z',
        },
        {
          contactId: 'group-2',
          contactName: 'Outro grupo',
          contactPhone: '120363425475687598-group',
          linkedSquadName: null,
          linkedConversationStatus: null,
          updatedAt: '2026-04-14T14:00:00.000Z',
        },
      ], 1)
    ).toEqual([
      {
        contactId: 'group-1',
        contactName: 'Dilla moda',
        contactPhone: '120363425475687597-group',
        linkedSquadName: 'Jaguar',
        linkedConversationStatus: 'closed',
        updatedAt: '2026-04-14T13:00:00.000Z',
      },
    ])
  })

  it('plans duplicate cleanup without closing the kept conversation', () => {
    const plan = buildDuplicateConversationCleanupPlan([
      conversation({ id: 'older', updated_at: '2026-04-14T09:00:00.000Z' }),
      conversation({ id: 'newer', updated_at: '2026-04-14T11:00:00.000Z' }),
      conversation({ id: 'closed', status: 'closed', updated_at: '2026-04-14T12:00:00.000Z' }),
    ], 'newer')

    expect(plan).toEqual({
      keepConversationId: 'newer',
      closeConversationIds: ['older'],
      reason: 'ready',
    })
  })

  it('falls back to the newest open conversation when the requested keep id is stale', () => {
    const plan = buildDuplicateConversationCleanupPlan([
      conversation({ id: 'older', updated_at: '2026-04-14T09:00:00.000Z' }),
      conversation({ id: 'newer', updated_at: '2026-04-14T11:00:00.000Z' }),
    ], 'already-closed')

    expect(plan).toEqual({
      keepConversationId: 'newer',
      closeConversationIds: ['older'],
      reason: 'ready',
    })
  })

  it('does not create a cleanup plan when there is no duplicate left', () => {
    expect(buildDuplicateConversationCleanupPlan([
      conversation({ id: 'only-open' }),
      conversation({ id: 'closed', status: 'closed' }),
    ])).toEqual({
      keepConversationId: 'only-open',
      closeConversationIds: [],
      reason: 'not_duplicate',
    })
  })
})
