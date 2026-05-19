import { describe, expect, it } from 'vitest'

process.env.SUPABASE_URL ??= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key'

const { groupRoutingIntegrityInternals } = await import('./groupRoutingIntegrity.js')

const { buildGroupRoutingIntegritySummary } = groupRoutingIntegrityInternals

const squads = [
  { id: 'squad-jaguar', name: 'Jaguar' },
  { id: 'squad-monkey', name: 'Monkey' },
  { id: 'squad-triage', name: 'TRIAGEM / SEM SQUAD' },
]

function makeConversation(overrides: Partial<{
  id: string
  contactId: string
  contactName: string
  contactPhone: string
  defaultSquadId: string | null
  squadId: string | null
  squadName: string | null
  supportAccountSlug: string
  supportAccountName: string
}> = {}) {
  const squadId = overrides.squadId ?? 'squad-jaguar'
  const squadName = overrides.squadName ?? 'Jaguar'

  return {
    id: overrides.id ?? 'conversation-1',
    updated_at: '2026-05-07T12:00:00.000Z',
    support_account_id: 'account-elevax',
    contact: {
      id: overrides.contactId ?? 'contact-1',
      name: overrides.contactName ?? 'Cliente - Shopee',
      phone: overrides.contactPhone ?? '120363400000000000-group',
      default_squad_id: overrides.defaultSquadId ?? null,
      support_account_id: 'account-elevax',
    },
    squad: squadId && squadName ? { id: squadId, name: squadName } : null,
    support_account: {
      slug: overrides.supportAccountSlug ?? 'elevax',
      name: overrides.supportAccountName ?? 'Elevax',
    },
  }
}

describe('group routing integrity', () => {
  it('does not mark a group as without squad when the open conversation has an operational squad', () => {
    const summary = buildGroupRoutingIntegritySummary({
      conversations: [
        makeConversation({
          contactName: 'Saint Germain 411289902 & Shopee',
          squadId: 'squad-jaguar',
          squadName: 'Jaguar',
        }),
      ],
      links: [],
      squads,
      members: [{ squad_id: 'squad-jaguar', role: 'leader', profiles: { role: 'leader' } }],
      now: new Date('2026-05-07T12:00:00.000Z'),
    })

    expect(summary.groupWithoutSquad).toBe(0)
    expect(summary.shopeeOutsideJaguar).toBe(0)
    expect(summary.issueCount).toBe(0)
  })

  it('keeps triage or sem squad conversations flagged as missing an operational squad', () => {
    const summary = buildGroupRoutingIntegritySummary({
      conversations: [
        makeConversation({
          contactName: 'Novo Cliente - Mercado Livre',
          squadId: 'squad-triage',
          squadName: 'TRIAGEM / SEM SQUAD',
        }),
      ],
      links: [],
      squads,
      members: [],
      now: new Date('2026-05-07T12:00:00.000Z'),
    })

    expect(summary.groupWithoutSquad).toBe(1)
    expect(summary.issueCount).toBe(1)
  })

  it('uses persisted group squad links as operational routing evidence', () => {
    const summary = buildGroupRoutingIntegritySummary({
      conversations: [
        makeConversation({
          contactId: 'contact-linked',
          contactName: 'WiseHealth - Mercado Livre',
          squadId: 'squad-triage',
          squadName: 'TRIAGEM / SEM SQUAD',
        }),
      ],
      links: [
        {
          contact_id: 'contact-linked',
          squad: { id: 'squad-monkey', name: 'Monkey' },
        },
      ],
      squads,
      members: [{ squad_id: 'squad-monkey', role: 'leader', profiles: { role: 'leader' } }],
      now: new Date('2026-05-07T12:00:00.000Z'),
    })

    expect(summary.groupWithoutSquad).toBe(0)
    expect(summary.meliInsideShopeeOrFox).toBe(0)
    expect(summary.issueCount).toBe(0)
  })

  it('does not audit internal support groups as client routing issues', () => {
    const summary = buildGroupRoutingIntegritySummary({
      conversations: [
        makeConversation({
          contactName: 'Gerente Shopee(Pump Jump 1 e )',
          squadId: 'squad-triage',
          squadName: 'TRIAGEM / SEM SQUAD',
        }),
        makeConversation({
          id: 'conversation-shared',
          contactId: 'contact-shared',
          contactName: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
          squadId: 'squad-triage',
          squadName: 'TRIAGEM / SEM SQUAD',
        }),
      ],
      links: [],
      squads,
      members: [],
      now: new Date('2026-05-07T12:00:00.000Z'),
    })

    expect(summary.groupWithoutSquad).toBe(0)
    expect(summary.shopeeOutsideJaguar).toBe(0)
    expect(summary.issueCount).toBe(0)
  })

  it('does not mark TikTok Shop groups in Fox as Mercado Livre groups in the wrong squad', () => {
    const summary = buildGroupRoutingIntegritySummary({
      conversations: [
        makeConversation({
          contactName: 'Petala - Mercado Livre + Tiktok Shop',
          squadId: 'squad-fox',
          squadName: 'Fox',
          supportAccountSlug: 'tiktok',
          supportAccountName: 'TikTok',
        }),
      ],
      links: [],
      squads: [...squads, { id: 'squad-fox', name: 'Fox' }],
      members: [{ squad_id: 'squad-fox', role: 'leader', profiles: { role: 'leader' } }],
      now: new Date('2026-05-07T12:00:00.000Z'),
    })

    expect(summary.tiktokOutsideFox).toBe(0)
    expect(summary.meliInsideShopeeOrFox).toBe(0)
    expect(summary.issueCount).toBe(0)
  })
})
