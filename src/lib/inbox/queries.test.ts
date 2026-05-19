import { describe, expect, it } from 'vitest'
import { dedupeConversationsByContactSquad, filterConversations, getInboxContactDisplayName } from './queries'
import { sortConversationsByActivity } from './conversation-search'
import { ADSCALE_SUPPORT_ACCOUNT_ID } from '@/lib/zapi/accounts'
import type { ConversationWithContact } from '@/types/inbox'

function makeConversation(
  overrides: Partial<ConversationWithContact> & {
    id: string
    contactName: string | null
    phone?: string
  }
): ConversationWithContact {
  const { id, contactName, phone, ...rest } = overrides

  return {
    id,
    status: 'open',
    squad_id: 'squad-1',
    last_inbound_at: '2026-03-31T12:00:00.000Z',
    last_outbound_at: '2026-03-31T11:59:00.000Z',
    unread_count: 0,
    contact: {
      id: `contact-${id}`,
      name: contactName ?? '',
      phone: phone ?? '5511999999999',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'Todos os squads',
    },
    last_message: [],
    ...rest,
  }
}

describe('filterConversations', () => {
  const conversations = [
    makeConversation({
      id: 'conv-1',
      contactName: 'Goquadros - TikTok Shop Elevate',
    }),
    makeConversation({
      id: 'conv-2',
      contactName: 'ThaBeauty - Shopee',
    }),
    makeConversation({
      id: 'conv-3',
      contactName: 'MiniBoo - Shopee Elevate',
    }),
  ]

  it('returns every conversation when the search is empty', () => {
    expect(filterConversations(conversations, '')).toHaveLength(3)
    expect(filterConversations(conversations, '   ')).toHaveLength(3)
  })

  it('matches by display name with case-insensitive partial search', () => {
    expect(filterConversations(conversations, 'elevate').map((conversation) => conversation.id)).toEqual(
      expect.arrayContaining(['conv-1', 'conv-3'])
    )
    expect(filterConversations(conversations, 'elevate')).toHaveLength(2)

    expect(filterConversations(conversations, 'SHOP').map((conversation) => conversation.id)).toEqual(
      expect.arrayContaining(['conv-1', 'conv-2', 'conv-3'])
    )
    expect(filterConversations(conversations, 'SHOP')).toHaveLength(3)

    expect(
      filterConversations(conversations, 'beauty').map((conversation) => conversation.id)
    ).toEqual(['conv-2'])
  })

  it('ignores extra spaces during search', () => {
    expect(
      filterConversations(conversations, '  tiktok   shop  ').map((conversation) => conversation.id)
    ).toEqual(['conv-1'])
  })

  it('never searches by opaque group ids', () => {
    const groupConversation = makeConversation({
      id: 'conv-4',
      contactName: '12036340949485731-group',
      phone: '12036340949485731-group',
    })

    expect(filterConversations([groupConversation], '12036340949485731')).toHaveLength(0)
  })

  it('prioritizes stronger text matches over newer activity', () => {
    const ranked = filterConversations(
      [
        makeConversation({
          id: 'conv-prefix',
          contactName: 'Elevate Prime',
          updated_at: '2026-03-31T08:00:00.000Z',
        }),
        makeConversation({
          id: 'conv-token',
          contactName: 'Mercado Livre Elevate',
          updated_at: '2026-03-31T10:00:00.000Z',
        }),
        makeConversation({
          id: 'conv-recent',
          contactName: 'Pump Jump Moda Fit - Shopee Elevate',
          updated_at: '2026-03-31T12:00:00.000Z',
        }),
      ],
      'eleva'
    )

    expect(ranked.map((conversation) => conversation.id)).toEqual([
      'conv-prefix',
      'conv-token',
      'conv-recent',
    ])
  })

  it('orders generic suffix matches by the primary group/contact name', () => {
    const ranked = filterConversations(
      [
        makeConversation({
          id: 'conv-creators',
          contactName: 'Creators Elevate',
        }),
        makeConversation({
          id: 'conv-kdm',
          contactName: 'KDM - Elevate',
        }),
        makeConversation({
          id: 'conv-a3e',
          contactName: 'A3E - Elevate Mercado Livre',
        }),
        makeConversation({
          id: 'conv-real',
          contactName: 'Elevate Prime',
        }),
      ],
      'elevate'
    )

    expect(ranked.map((conversation) => conversation.id)).toEqual([
      'conv-real',
      'conv-a3e',
      'conv-creators',
      'conv-kdm',
    ])
  })

  it('uses alphabetical order before activity inside the same match bucket', () => {
    const ranked = filterConversations(
      [
        makeConversation({
          id: 'conv-zeta',
          contactName: 'Zeta Elevate',
          updated_at: '2026-03-31T09:00:00.000Z',
        }),
        makeConversation({
          id: 'conv-alpha',
          contactName: 'Alpha Elevate',
          updated_at: '2026-03-31T12:00:00.000Z',
        }),
      ],
      'elevate'
    )

    expect(ranked.map((conversation) => conversation.id)).toEqual(['conv-alpha', 'conv-zeta'])
  })
})

describe('getInboxContactDisplayName', () => {
  it('disambiguates unnamed TikTok groups with a stable short suffix', () => {
    expect(
      getInboxContactDisplayName(
        makeConversation({
          id: 'conv-tiktok-group',
          contactName: 'Grupo',
          phone: '120363425062055287-group',
          support_account_id: '00000000-0000-0000-0000-000000000002',
        })
      )
    ).toBe('Grupo TikTok 5287')
  })

  it('disambiguates unnamed ADSCALE groups with a stable short suffix', () => {
    expect(
      getInboxContactDisplayName(
        makeConversation({
          id: 'conv-adscale-group',
          contactName: 'Grupo',
          phone: '120363425062055432-group',
          support_account_id: ADSCALE_SUPPORT_ACCOUNT_ID,
        })
      )
    ).toBe('Grupo ADSCALE 5432')
  })
})

describe('dedupeConversationsByContactSquad', () => {
  it('sorts by latest message activity instead of metadata updated_at', () => {
    const metadataTouchedOldMessage = makeConversation({
      id: 'metadata-touched-old-message',
      contactName: 'Cliente antigo',
      created_at: '2026-04-01T09:00:00.000Z',
      updated_at: '2026-04-12T11:59:00.000Z',
      last_message: [
        {
          body: 'mensagem antiga',
          created_at: '2026-04-08T09:00:00.000Z',
          direction: 'inbound',
        },
      ],
    })
    const realRecentMessage = makeConversation({
      id: 'real-recent-message',
      contactName: 'Cliente recente',
      created_at: '2026-04-01T09:00:00.000Z',
      updated_at: '2026-04-08T09:00:00.000Z',
      last_message: [
        {
          body: 'mensagem de hoje',
          created_at: '2026-04-12T11:00:00.000Z',
          direction: 'inbound',
        },
      ],
    })

    expect(
      sortConversationsByActivity([
        metadataTouchedOldMessage,
        realRecentMessage,
      ]).map((conversation) => conversation.id)
    ).toEqual(['real-recent-message', 'metadata-touched-old-message'])
  })

  it('keeps only the newest open conversation for the same contact and squad', () => {
    const older = makeConversation({
      id: 'conv-older',
      contactName: 'Sorrikids - Mercado livre Elevate',
      updated_at: '2026-04-01T08:00:00.000Z',
      last_inbound_at: '2026-04-01T08:00:00.000Z',
      last_outbound_at: null,
      contact: {
        id: 'contact-sorrikids',
        name: 'Sorrikids - Mercado livre Elevate',
        phone: '120363405475930045-group',
        avatar_url: null,
      },
      squad_id: 'monkey',
    })
    const newer = makeConversation({
      id: 'conv-newer',
      contactName: 'Sorrikids - Mercado livre Elevate',
      updated_at: '2026-04-01T09:00:00.000Z',
      last_inbound_at: '2026-04-01T09:00:00.000Z',
      last_outbound_at: null,
      contact: {
        id: 'contact-sorrikids',
        name: 'Sorrikids - Mercado livre Elevate',
        phone: '120363405475930045-group',
        avatar_url: null,
      },
      squad_id: 'monkey',
    })
    const anotherSquad = makeConversation({
      id: 'conv-other-squad',
      contactName: 'Sorrikids - Mercado livre Elevate',
      updated_at: '2026-04-01T07:00:00.000Z',
      last_inbound_at: '2026-04-01T07:00:00.000Z',
      last_outbound_at: null,
      contact: {
        id: 'contact-sorrikids',
        name: 'Sorrikids - Mercado livre Elevate',
        phone: '120363405475930045-group',
        avatar_url: null,
      },
      squad_id: 'black-panther',
    })

    expect(
      dedupeConversationsByContactSquad([older, newer, anotherSquad]).map(
        (conversation) => conversation.id
      )
    ).toEqual(['conv-newer', 'conv-other-squad'])
  })

  it('dedupes duplicated contact rows by phone inside the same squad', () => {
    const olderDuplicate = makeConversation({
      id: 'conv-older-duplicate',
      contactName: 'Joao Miguel',
      updated_at: '2026-04-13T13:25:00.000Z',
      last_inbound_at: '2026-04-13T13:25:00.000Z',
      contact: {
        id: 'contact-joao-a',
        name: 'Joao Miguel',
        phone: '+55 47 99999-1111',
        avatar_url: null,
      },
      squad_id: 'jaguar',
    })
    const newerDuplicate = makeConversation({
      id: 'conv-newer-duplicate',
      contactName: 'Joao Miguel',
      updated_at: '2026-04-13T14:36:00.000Z',
      last_inbound_at: '2026-04-13T14:36:00.000Z',
      contact: {
        id: 'contact-joao-b',
        name: 'Joao Miguel',
        phone: '554799991111@c.us',
        avatar_url: null,
      },
      squad_id: 'jaguar',
    })
    const anotherSquad = makeConversation({
      id: 'conv-another-squad',
      contactName: 'Joao Miguel',
      updated_at: '2026-04-13T14:00:00.000Z',
      last_inbound_at: '2026-04-13T14:00:00.000Z',
      contact: {
        id: 'contact-joao-c',
        name: 'Joao Miguel',
        phone: '554799991111',
        avatar_url: null,
      },
      squad_id: 'monkey',
    })

    expect(
      dedupeConversationsByContactSquad([
        olderDuplicate,
        newerDuplicate,
        anotherSquad,
      ]).map((conversation) => conversation.id)
    ).toEqual(['conv-newer-duplicate', 'conv-another-squad'])
  })

  it('dedupes group phones across Z-API and WhatsApp jid formats', () => {
    const olderGroup = makeConversation({
      id: 'conv-group-older',
      contactName: 'Grupo duplicado',
      updated_at: '2026-04-13T10:00:00.000Z',
      last_inbound_at: '2026-04-13T10:00:00.000Z',
      contact: {
        id: 'contact-group-a',
        name: 'Grupo duplicado',
        phone: '120363420140630075@g.us',
        avatar_url: null,
      },
      squad_id: 'monkey',
    })
    const newerGroup = makeConversation({
      id: 'conv-group-newer',
      contactName: 'Grupo duplicado',
      updated_at: '2026-04-13T11:00:00.000Z',
      last_inbound_at: '2026-04-13T11:00:00.000Z',
      contact: {
        id: 'contact-group-b',
        name: 'Grupo duplicado',
        phone: '120363420140630075-group',
        avatar_url: null,
      },
      squad_id: 'monkey',
    })

    expect(
      dedupeConversationsByContactSquad([olderGroup, newerGroup]).map(
        (conversation) => conversation.id
      )
    ).toEqual(['conv-group-newer'])
  })

  it('uses the latest message timestamp when conversation updated_at is stale', () => {
    const staleConversationWithLatestMessage = makeConversation({
      id: 'conv-latest-message',
      contactName: 'Sorrikids - Mercado livre Elevate',
      updated_at: '2026-04-01T08:00:00.000Z',
      contact: {
        id: 'contact-sorrikids',
        name: 'Sorrikids - Mercado livre Elevate',
        phone: '120363405475930045-group',
        avatar_url: null,
      },
      squad_id: 'monkey',
      last_message: [
        {
          body: 'mensagem nova',
          created_at: '2026-04-01T11:00:00.000Z',
          direction: 'inbound',
        },
      ],
    })
    const touchedConversationWithOldMessage = makeConversation({
      id: 'conv-newer-row-old-message',
      contactName: 'Sorrikids - Mercado livre Elevate',
      updated_at: '2026-04-01T10:00:00.000Z',
      contact: {
        id: 'contact-sorrikids',
        name: 'Sorrikids - Mercado livre Elevate',
        phone: '120363405475930045-group',
        avatar_url: null,
      },
      squad_id: 'monkey',
      last_message: [
        {
          body: 'mensagem antiga',
          created_at: '2026-04-01T09:00:00.000Z',
          direction: 'inbound',
        },
      ],
    })

    expect(
      dedupeConversationsByContactSquad([
        touchedConversationWithOldMessage,
        staleConversationWithLatestMessage,
      ]).map((conversation) => conversation.id)
    ).toEqual(['conv-latest-message'])
  })
})
