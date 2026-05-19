import { describe, expect, it } from 'vitest'

process.env.SUPABASE_URL ??= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key'

const { mondayInteractionCheckInternals } = await import('./mondayInteractionChecks.js')

const {
  buildMondayInteractionRemovalPlan,
  buildMondayInteractionProvisionPlan,
  buildMondayInteractionCheckPlan,
  filterMondayInteractionRoutesByGroupFilter,
  findMatchingItem,
  mergeMondayInteractionRoutes,
  MONDAY_INTERACTION_ROUTES,
  isBeforeInteractionStartDate,
  isTouchDateKey,
  listRemainingInteractionDateKeys,
  namesMatch,
} = mondayInteractionCheckInternals

function makeRoute(groupName: string) {
  return {
    squadName: 'Black Panther',
    personName: 'Jessica',
    boardId: 'board-jessica',
    groups: [groupName],
  }
}

function makeItem(overrides: Partial<{
  id: string
  name: string
  statusText: string | null
  dateText: string | null
}> = {}) {
  return {
    id: overrides.id ?? 'item-1',
    name: overrides.name ?? 'Livny',
    url: null,
    column_values: [
      {
        id: 'status',
        text: overrides.statusText ?? null,
        type: 'status',
      },
      {
        id: 'date4',
        text: overrides.dateText ?? '2026-05-04',
        type: 'date',
      },
    ],
  }
}

describe('monday interaction date guards', () => {
  it('runs only on Monday, Wednesday, and Friday by default', () => {
    expect(isTouchDateKey('2026-05-04')).toBe(true)
    expect(isTouchDateKey('2026-05-06')).toBe(true)
    expect(isTouchDateKey('2026-05-08')).toBe(true)
    expect(isTouchDateKey('2026-05-05')).toBe(false)
  })

  it('can defer production runs until the configured start date', () => {
    expect(isBeforeInteractionStartDate('2026-05-01', '2026-05-04')).toBe(true)
    expect(isBeforeInteractionStartDate('2026-05-04', '2026-05-04')).toBe(false)
    expect(isBeforeInteractionStartDate('2026-05-06', '2026-05-04')).toBe(false)
    expect(isBeforeInteractionStartDate('2026-05-01', '')).toBe(false)
  })

  it('lists only the remaining Monday, Wednesday, and Friday dates in the current month', () => {
    expect(listRemainingInteractionDateKeys(new Date('2026-05-07T19:00:00.000Z'))).toEqual([
      '2026-05-08',
      '2026-05-11',
      '2026-05-13',
      '2026-05-15',
      '2026-05-18',
      '2026-05-20',
      '2026-05-22',
      '2026-05-25',
      '2026-05-27',
      '2026-05-29',
    ])
  })
})

describe('monday interaction matching', () => {
  it('can restrict a test run to a single configured group', () => {
    const filtered = filterMondayInteractionRoutesByGroupFilter(MONDAY_INTERACTION_ROUTES, [
      'Essenza Viva Velas - Mercado Livre Elevate',
    ])

    expect(filtered).toEqual([
      expect.objectContaining({
        squadName: 'Crow',
        personName: 'Erick',
        boardId: '18411063064',
        groups: ['Essenza Viva Velas - Mercado Livre Elevate'],
      }),
    ])
  })

  it('routes Manalinda Mercado Livre only to Alexandre in Crow', () => {
    const filtered = filterMondayInteractionRoutesByGroupFilter(MONDAY_INTERACTION_ROUTES, [
      'Manalinda - Mercado Livre',
    ])

    expect(filtered).toEqual([
      expect.objectContaining({
        squadName: 'Crow',
        personName: 'Alexandre',
        boardId: '18411634305',
        groups: ['Manalinda - Mercado Livre'],
      }),
    ])
  })

  it('configures Fox TikTok Shop interactions for Yuri board discovery', () => {
    expect(MONDAY_INTERACTION_ROUTES).toContainEqual(
      expect.objectContaining({
        squadName: 'Fox',
        personName: 'Yuri',
        boardId: '18411652701',
        supportAccountSlug: 'tiktok',
        contactGroupNameIncludes: ['tiktok', 'tik tok', 'tts'],
      })
    )
  })

  it('configures Lucas Rosa as an allowed inbound actor for Jessica', () => {
    expect(MONDAY_INTERACTION_ROUTES).toContainEqual(
      expect.objectContaining({
        squadName: 'Black Panther',
        personName: 'Jessica',
        boardId: '18411032791',
        allowedInboundActorPhones: ['+55 51 9248-3433'],
        allowedInboundActorNames: ['Lucas Rosa'],
      })
    )
  })

  it('configures the current Maciel Mercado Livre groups and Lucas Rosa fallback', () => {
    const macielRoute = MONDAY_INTERACTION_ROUTES.find((route) =>
      route.squadName === 'Black Panther' && route.personName === 'Maciel'
    )

    expect(macielRoute).toMatchObject({
      boardId: '18411040891',
      allowedInboundActorPhones: ['+55 51 9248-3433'],
      allowedInboundActorNames: ['Lucas Rosa'],
    })
    expect(macielRoute?.groups).toEqual(expect.arrayContaining([
      'Utan - Mercado Livre',
      'TM dos Santos - Mercado Livre',
      '2Wave - Mercado Livre',
      'WiseHealth - Mercado Livre',
    ]))
  })

  it('matches group aliases with accents and alternate separators', () => {
    expect(
      namesMatch('Hilê / ClinicMais - Mercado Livre', 'Hilê (ClinicMais)', {
        strictMarket: true,
      })
    ).toBe(true)
  })

  it('does not mix marketplace variants for the same client', () => {
    expect(
      namesMatch('LV Store | DAFITI', 'LV Store - Mercado Livre', {
        strictMarket: true,
      })
    ).toBe(false)
  })

  it('routes Razzavena and My Modas Shopee to Gustavo in Jaguar', () => {
    const filtered = filterMondayInteractionRoutesByGroupFilter(MONDAY_INTERACTION_ROUTES, [
      'Razzavena - Shopee Elevate',
      'My Modas - Shopee Elevate',
    ])

    expect(filtered).toEqual([
      expect.objectContaining({
        squadName: 'Jaguar',
        personName: 'Gustavo',
        boardId: '18411087493',
        groups: ['Razzavena - Shopee Elevate', 'My Modas - Shopee Elevate'],
      }),
    ])
  })

  it('merges dynamic group routes with the configured responsible board route', () => {
    const merged = mergeMondayInteractionRoutes([
      {
        squadName: 'Jaguar',
        personName: 'Rafael',
        boardId: '18411064407',
        groups: ['Potere - Shopee'],
      },
      {
        squadName: 'Jaguar',
        personName: 'Rafael',
        boardId: '18411064407',
        groups: ['Grupo Novo - Shopee', 'Potere - Shopee'],
      },
    ])

    expect(merged).toEqual([
      expect.objectContaining({
        squadName: 'Jaguar',
        personName: 'Rafael',
        boardId: '18411064407',
        groups: ['Potere - Shopee', 'Grupo Novo - Shopee'],
      }),
    ])
  })

  it('plans future Monday items without duplicating existing group/date rows', () => {
    const plan = buildMondayInteractionProvisionPlan({
      groupName: 'Essenza Viva Velas - Mercado Livre Elevate',
      candidateDates: ['2026-05-08', '2026-05-11'],
      items: [
        makeItem({
          id: 'item-existing',
          name: 'Essenza Viva Velas',
          dateText: '2026-05-08',
        }),
      ],
      dateColumnId: 'date4',
    })

    expect(plan).toEqual({
      candidateDates: ['2026-05-08', '2026-05-11'],
      createDates: ['2026-05-11'],
      skippedItems: [
        {
          itemId: 'item-existing',
          itemName: 'Essenza Viva Velas',
          dateKey: '2026-05-08',
          reason: 'already_exists',
        },
      ],
    })
  })

  it('plans removal of future Monday items for a removed responsible', () => {
    const plan = buildMondayInteractionRemovalPlan({
      groupName: 'Elevate Ecom',
      candidateDates: ['2026-05-08', '2026-05-11'],
      items: [
        makeItem({
          id: 'item-remove',
          name: 'Elevate Ecom',
          dateText: '2026-05-08',
        }),
        makeItem({
          id: 'item-other',
          name: 'Outro Grupo',
          dateText: '2026-05-11',
        }),
      ],
      dateColumnId: 'date4',
    })

    expect(plan.archiveItems).toEqual([
      {
        item: expect.objectContaining({ id: 'item-remove', name: 'Elevate Ecom' }),
        dateKey: '2026-05-08',
      },
    ])
    expect(plan.skippedItems).toEqual([
      {
        itemId: null,
        itemName: null,
        dateKey: '2026-05-11',
        reason: 'not_found',
      },
    ])
  })
  it('routes the current Rafael Jaguar Shopee groups', () => {
    const rafaelGroups = [
      'Cattleya Moda - Shopee Elevate',
      'Flor de Lis - Shopee',
      'Harmonia Aromas - Shopee Elevate',
      'Argennti - Shopee',
      'Risty - Shopee',
      'Byelpe - Shopee Elevate',
      'Feita Mão - Shopee',
      'Stima Fashion - Shopee',
      'Foreli - Shopee - Elevate',
      'WiseHealth - Shopee',
      'Reino das Aves - Shopee',
      'Popoki - Shopee',
      'Fit Urban - Shopee',
      'Santa Paz - Shopee',
      'Petskin - Shopee',
      'Mizz - Shopee',
      'NFB - Shopee Elevate',
      'Meno É Mais - Shopee',
      'Dottie - Shopee Elevate',
      '2Wave - Shopee',
      'ThaBeauty - Shopee',
      'Javali - Shopee',
      'Tenqtê - Shopee',
      'Flor de Carlota - Shopee',
      'Malibu Glasses - Shopee',
      'A3E Lentes de Contato - Shopee',
      'Aize - Shopee Consultoria',
      'Not me Shoes - Shopee',
      'Foco Laser - Shopee Elevate',
      'TM dos Santos - Shopee',
      'Mima e Nina - Shopee',
      'Nouf - Shopee',
      'Livny - Shopee',
      'Potere - Shopee',
      'Prata Rara - Shopee',
      'Perfit - Shopee',
    ]
    const rafaelRoute = MONDAY_INTERACTION_ROUTES.find((route) =>
      route.squadName === 'Jaguar' && route.personName === 'Rafael'
    )

    expect(rafaelRoute).toMatchObject({
      squadName: 'Jaguar',
      personName: 'Rafael',
      boardId: '18411064407',
      groups: rafaelGroups,
    })
  })
  it('matches Feita Mão Shopee to the Monday item named Feita a mão', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          squadName: 'Jaguar',
          personName: 'Rafael',
          boardId: '18411064407',
          groups: ['Feita Mão - Shopee'],
        },
      ],
      contacts: [
        {
          id: 'contact-feita-mao',
          name: 'Feita Mão - Shopee',
          phone: '5511997777777-group',
        },
      ],
      outboundJobs: [
        {
          id: 'job-feita-mao',
          contact_phone: '5511997777777@g.us',
          source: 'outbound_job',
          actor_user_id: 'user-rafael',
          actor_name: 'Rafael',
          processed_at: '2026-05-04T20:21:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([['18411064407', [makeItem({ name: 'Feita a mão' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      route: { squadName: 'Jaguar', personName: 'Rafael', boardId: '18411064407' },
      groupName: 'Feita Mão - Shopee',
      item: { id: 'item-1', name: 'Feita a mão' },
      outboundJob: { id: 'job-feita-mao' },
    })
  })
  it('discovers dated Monday items even when the group is not configured in the route', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          squadName: 'Jaguar',
          personName: 'Rafael',
          boardId: 'board-rafael',
          groups: [],
        },
      ],
      contacts: [
        {
          id: 'contact-mizz',
          name: 'Mizz - Shopee',
          phone: '5511991111111-group',
          squadIds: ['squad-jaguar'],
        },
      ],
      outboundJobs: [
        {
          id: 'job-mizz',
          contact_phone: '5511991111111@g.us',
          source: 'outbound_job',
          actor_user_id: 'user-rafael',
          actor_name: 'Rafael',
          processed_at: '2026-05-04T20:27:00.000Z',
          squad_id: 'squad-jaguar',
        },
      ],
      mondayItemsByBoardId: new Map([['board-rafael', [makeItem({ name: 'Mizz' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
      discoverBoardItems: true,
      squadIdByName: new Map([['jaguar', 'squad-jaguar']]),
    })

    expect(plan.scannedGroups).toBe(1)
    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      route: { squadName: 'Jaguar', personName: 'Rafael', boardId: 'board-rafael' },
      groupName: 'Mizz',
      item: { id: 'item-1', name: 'Mizz' },
      outboundJob: { id: 'job-mizz', squad_id: 'squad-jaguar' },
      needsStatusUpdate: true,
    })
  })

  it('discovers TikTok Fox contact groups dynamically for Yuri', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          squadName: 'Fox',
          personName: 'Yuri',
          boardId: '18411652701',
          groups: [],
          supportAccountSlug: 'tiktok',
          contactGroupNameIncludes: ['tiktok', 'tik tok', 'tts'],
        },
      ],
      contacts: [
        {
          id: 'contact-dilla-tiktok',
          name: 'Dilla Moda - TikTok Shop Elevate',
          phone: '120363425239383814-group',
          supportAccountId: 'account-tiktok',
          squadIds: ['squad-fox'],
        },
        {
          id: 'contact-dilla-shopee',
          name: 'Dilla Moda - Shopee',
          phone: '120363000000000000-group',
          supportAccountId: 'account-elevax',
          squadIds: ['squad-jaguar'],
        },
      ],
      outboundJobs: [
        {
          id: 'job-dilla-tiktok',
          contact_phone: '120363425239383814@g.us',
          source: 'outbound_job',
          actor_user_id: 'user-yuri',
          actor_name: 'Yuri',
          processed_at: '2026-05-04T17:21:00.000Z',
          squad_id: 'squad-fox',
        },
      ],
      mondayItemsByBoardId: new Map([
        ['18411652701', [makeItem({ name: 'Dilla Moda' })]],
      ]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
      discoverBoardItems: false,
      squadIdByName: new Map([['fox', 'squad-fox']]),
      supportAccountIdBySlug: new Map([['tiktok', 'account-tiktok']]),
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      route: { squadName: 'Fox', personName: 'Yuri', boardId: '18411652701' },
      groupName: 'Dilla Moda - TikTok Shop Elevate',
      item: { id: 'item-1', name: 'Dilla Moda' },
      outboundJob: { id: 'job-dilla-tiktok' },
    })
  })

  it('does not count an interaction from another squad for the same group name', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          squadName: 'Jaguar',
          personName: 'Rafael',
          boardId: 'board-rafael',
          groups: [],
        },
      ],
      contacts: [
        {
          id: 'contact-crow',
          name: 'Saint Germain - Shopee',
          phone: '5511992222222-group',
          squadIds: ['squad-crow'],
        },
        {
          id: 'contact-jaguar',
          name: 'Saint Germain - Shopee',
          phone: '5511993333333-group',
          squadIds: ['squad-jaguar'],
        },
      ],
      outboundJobs: [
        {
          id: 'job-crow',
          contact_phone: '5511992222222-group',
          source: 'outbound_job',
          actor_user_id: 'user-crow',
          actor_name: 'Crow User',
          processed_at: '2026-05-04T12:00:00.000Z',
          squad_id: 'squad-crow',
        },
        {
          id: 'job-jaguar',
          contact_phone: '5511993333333-group',
          source: 'outbound_job',
          actor_user_id: 'user-rafael',
          actor_name: 'Rafael',
          processed_at: '2026-05-04T13:00:00.000Z',
          squad_id: 'squad-jaguar',
        },
      ],
      mondayItemsByBoardId: new Map([['board-rafael', [makeItem({ name: 'Saint Germain' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
      discoverBoardItems: true,
      squadIdByName: new Map([['jaguar', 'squad-jaguar']]),
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]?.contactPhones).toEqual(['5511993333333-group'])
    expect(plan.candidates[0]?.outboundJob).toMatchObject({ id: 'job-jaguar' })
  })

  it('keeps already-done Monday items auditable when the audit log is missing', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
          squadIds: ['squad-black-panther'],
        },
      ],
      outboundJobs: [
        {
          id: 'job-1',
          contact_phone: '5511999999999-group',
          source: 'outbound_job',
          actor_user_id: 'user-1',
          actor_name: 'Jessica',
          processed_at: '2026-05-04T12:30:00.000Z',
          squad_id: 'squad-black-panther',
        },
      ],
      mondayItemsByBoardId: new Map([[
        'board-jessica',
        [makeItem({ name: 'Livny', statusText: 'done' })],
      ]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
      doneStatusLabel: 'done',
      squadIdByName: new Map([['black panther', 'squad-black-panther']]),
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      item: { id: 'item-1', name: 'Livny' },
      needsStatusUpdate: false,
    })
  })
  it('matches a sent WhatsApp group message to the Monday item for that date', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'job-1',
          contact_phone: '5511999999999@g.us',
          source: 'outbound_job',
          actor_user_id: 'user-1',
          actor_name: 'Jessica',
          processed_at: '2026-05-04T12:30:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([['board-jessica', [makeItem({ name: 'Livny' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      groupName: 'Livny - Mercado Livre',
      item: { id: 'item-1', name: 'Livny' },
      outboundJob: { id: 'job-1' },
    })
  })

  it('skips items already checked in the audit log when Monday is already marked done', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'job-1',
          contact_phone: '5511999999999-group',
          source: 'outbound_job',
          actor_user_id: 'user-1',
          actor_name: 'Jessica',
          processed_at: '2026-05-04T12:30:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([
        ['board-jessica', [makeItem({ id: 'item-already-checked', statusText: 'DONE' })]],
      ]),
      checkedItemIds: new Set(['item-already-checked']),
      dateKey: '2026-05-04',
      doneStatusLabel: 'DONE',
    })

    expect(plan.candidates).toEqual([])
  })

  it('updates an audited item again when the Monday status is still blank', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'job-1',
          contact_phone: '5511999999999-group',
          source: 'outbound_job',
          actor_user_id: 'user-1',
          actor_name: 'Jessica',
          processed_at: '2026-05-04T12:30:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([
        ['board-jessica', [makeItem({ id: 'item-audited-but-blank', statusText: null })]],
      ]),
      checkedItemIds: new Set(['item-audited-but-blank']),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      item: { id: 'item-audited-but-blank' },
      needsStatusUpdate: true,
    })
  })

  it('accepts outbound messages persisted from the connected Z-API number', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Essenza Viva Velas - Mercado Livre Elevate')],
      contacts: [
        {
          id: 'contact-essenza',
          name: 'Essenza Viva Velas - Mercado Livre Elevate',
          phone: '5511888888888-group',
        },
      ],
      outboundJobs: [
        {
          id: 'msg-zapi-1',
          contact_phone: '5511888888888-group',
          source: 'outbound_message',
          actor_user_id: null,
          actor_name: null,
          processed_at: '2026-04-30T19:00:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([
        ['board-jessica', [makeItem({ name: 'Essenza Viva Velas', dateText: '2026-04-30' })]],
      ]),
      checkedItemIds: new Set(),
      dateKey: '2026-04-30',
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]?.outboundJob).toMatchObject({
      id: 'msg-zapi-1',
      source: 'outbound_message',
    })
  })

  it('accepts Lucas Rosa inbound group messages only on routes that allow him', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          ...makeRoute('Livny - Mercado Livre'),
          allowedInboundActorPhones: ['+55 51 9248-3433'],
          allowedInboundActorNames: ['Lucas Rosa'],
        },
      ],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'msg-lucas-1',
          contact_phone: '5511999999999-group',
          source: 'allowed_inbound_message',
          actor_user_id: null,
          actor_name: 'Lucas Rosa',
          processed_at: '2026-05-04T12:30:00.000Z',
          sender_phone: '555192483433@s.whatsapp.net',
        },
      ],
      mondayItemsByBoardId: new Map([['board-jessica', [makeItem({ name: 'Livny' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]?.outboundJob).toMatchObject({
      id: 'msg-lucas-1',
      source: 'allowed_inbound_message',
    })
  })

  it('accepts Lucas Rosa inbound group messages for Maciel groups', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [
        {
          squadName: 'Black Panther',
          personName: 'Maciel',
          boardId: '18411040891',
          groups: ['WiseHealth - Mercado Livre'],
          allowedInboundActorPhones: ['+55 51 9248-3433'],
          allowedInboundActorNames: ['Lucas Rosa'],
        },
      ],
      contacts: [
        {
          id: 'contact-wisehealth',
          name: 'WiseHealth - Mercado Livre',
          phone: '5511997777777-group',
          squadIds: ['squad-black-panther'],
        },
      ],
      outboundJobs: [
        {
          id: 'msg-lucas-wisehealth',
          contact_phone: '5511997777777-group',
          source: 'allowed_inbound_message',
          actor_user_id: null,
          actor_name: 'Lucas Rosa',
          processed_at: '2026-05-06T13:58:16.000Z',
          sender_phone: '555192483433@s.whatsapp.net',
          squad_id: 'squad-black-panther',
        },
      ],
      mondayItemsByBoardId: new Map([[
        '18411040891',
        [makeItem({ name: 'WiseHealth', dateText: '2026-05-06' })],
      ]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-06',
      squadIdByName: new Map([['black panther', 'squad-black-panther']]),
    })

    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0]).toMatchObject({
      route: { squadName: 'Black Panther', personName: 'Maciel', boardId: '18411040891' },
      groupName: 'WiseHealth - Mercado Livre',
      item: { name: 'WiseHealth' },
      outboundJob: { id: 'msg-lucas-wisehealth', source: 'allowed_inbound_message' },
    })
  })

  it('ignores allowed inbound message sources on routes without a matching actor rule', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'msg-lucas-1',
          contact_phone: '5511999999999-group',
          source: 'allowed_inbound_message',
          actor_user_id: null,
          actor_name: 'Lucas Rosa',
          processed_at: '2026-05-04T12:30:00.000Z',
          sender_phone: '555192483433@s.whatsapp.net',
        },
      ],
      mondayItemsByBoardId: new Map([['board-jessica', [makeItem({ name: 'Livny' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toEqual([])
  })

  it('ignores queued jobs without a squad actor', () => {
    const plan = buildMondayInteractionCheckPlan({
      routes: [makeRoute('Livny - Mercado Livre')],
      contacts: [
        {
          id: 'contact-livny',
          name: 'Livny - Mercado Livre',
          phone: '5511999999999-group',
        },
      ],
      outboundJobs: [
        {
          id: 'system-job',
          contact_phone: '5511999999999-group',
          source: 'outbound_job',
          actor_user_id: null,
          actor_name: null,
          processed_at: '2026-05-04T12:30:00.000Z',
        },
      ],
      mondayItemsByBoardId: new Map([['board-jessica', [makeItem({ name: 'Livny' })]]]),
      checkedItemIds: new Set(),
      dateKey: '2026-05-04',
    })

    expect(plan.candidates).toEqual([])
  })
})

describe('monday interaction matching by WhatsApp group JID', () => {
  function makeItemWithJid(id: string, jidText: string | null, name: string) {
    return {
      id,
      name,
      url: null,
      column_values: [
        { id: 'status', text: null, type: 'status' },
        { id: 'date4', text: '2026-05-04', type: 'date' },
        { id: 'text_mm2xgjna', text: jidText, type: 'text' },
      ],
    }
  }

  it('matches the item whose JID column equals the group phone even when the name does not match', () => {
    const items = [
      makeItemWithJid('item-jid', '120363405645818445-group', 'Totally Different Name'),
      makeItem({ id: 'item-name-match', name: 'Acme Brand - Mercado Livre' }),
    ]

    const matched = findMatchingItem('Acme Brand - Mercado Livre', items, {
      groupPhones: ['120363405645818445@g.us'],
      phoneColumnId: 'text_mm2xgjna',
    })

    expect(matched?.id).toBe('item-jid')
  })

  it('keeps name-based matching unchanged when no item has a matching JID column', () => {
    const items = [
      makeItemWithJid('item-empty-jid', '', 'Acme Brand'),
      makeItemWithJid('item-null-jid', null, 'Other Brand'),
    ]

    const withPhones = findMatchingItem('Acme Brand - Mercado Livre', items, {
      groupPhones: ['120363405645818445@g.us'],
      phoneColumnId: 'text_mm2xgjna',
    })
    const withoutPhones = findMatchingItem('Acme Brand - Mercado Livre', items)

    // Falls back to fuzzy name matching → the "Acme Brand" item wins in both cases.
    expect(withPhones?.id).toBe('item-empty-jid')
    expect(withPhones?.id).toBe(withoutPhones?.id)
  })
})
