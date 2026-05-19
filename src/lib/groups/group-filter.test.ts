import { describe, expect, it } from 'vitest'
import { filterVisibleGroups, getGroupRoutingIssueKind, groupHasMondayRoutingIssue } from './group-filter'

const groups = [
  {
    name: 'Noblis - Elevate',
    phone: '120363422835024985-group',
    default_squad_id: 'zero-id',
  },
  {
    name: 'ColoriBaby - Elevate Mercado livre',
    phone: '120363421708589202-group',
    default_squad_id: 'ml-id',
  },
  {
    name: 'Brilhante Joias - Elevate',
    phone: '120363405090834265-group',
    default_squad_id: 'joias-id',
  },
  {
    name: 'A3E - Elevate Mercado livre',
    phone: '120363404520820417-group',
    default_squad_id: 'a3e-id',
  },
  {
    name: 'Vittalyx - Elevate',
    phone: '120363406364266793-group',
    default_squad_id: null,
  },
  {
    name: 'Outro Grupo',
    phone: '120363400000000000-group',
    default_squad_id: null,
  },
]

describe('filterVisibleGroups', () => {
  it('finds linked groups even when the active tab is unlinked', () => {
    const result = filterVisibleGroups(groups, 'nob', 'unlinked')

    expect(result).toEqual([
      expect.objectContaining({ name: 'Noblis - Elevate' }),
    ])
  })

  it('matches accent-insensitive search terms', () => {
    const result = filterVisibleGroups(groups, 'noblis', 'all')

    expect(result).toEqual([
      expect.objectContaining({ name: 'Noblis - Elevate' }),
    ])
  })

  it('still applies the selected tab when search is empty', () => {
    const result = filterVisibleGroups(groups, '', 'linked')

    expect(result).toEqual([
      expect.objectContaining({ name: 'Noblis - Elevate' }),
      expect.objectContaining({ name: 'ColoriBaby - Elevate Mercado livre' }),
      expect.objectContaining({ name: 'Brilhante Joias - Elevate' }),
      expect.objectContaining({ name: 'A3E - Elevate Mercado livre' }),
    ])
  })

  it('matches names even when the search adds spaces that are missing in the group title', () => {
    const result = filterVisibleGroups(groups, 'Colori Baby Mercado Livre', 'unlinked')

    expect(result).toEqual([
      expect.objectContaining({ name: 'ColoriBaby - Elevate Mercado livre' }),
    ])
  })

  it('matches partially overlapping descriptive names for marketplace groups', () => {
    const result = filterVisibleGroups(groups, 'Brilhante Joias Mercado Livre', 'unlinked')

    expect(result).toEqual([
      expect.objectContaining({ name: 'Brilhante Joias - Elevate' }),
    ])
  })

  it('matches marketplace variants when the key business tokens overlap', () => {
    const result = filterVisibleGroups(groups, 'A3E Lentes de contato - mercado Livre', 'unlinked')

    expect(result).toEqual([
      expect.objectContaining({ name: 'A3E - Elevate Mercado livre' }),
    ])
  })

  it('prioritizes groups whose displayed name starts with the search term', () => {
    const result = filterVisibleGroups([
      {
        name: '4leader - Shopee Elevate',
        phone: '120363427864777974-group',
        default_squad_id: 'jaguar-id',
      },
      {
        name: 'A3E - Elevate Mercado livre',
        phone: '120363404520820417-group',
        default_squad_id: 'a3e-id',
      },
      {
        name: 'Elevate Ecom',
        phone: '120363424845649627-group',
        default_squad_id: 'jaguar-id',
      },
    ], 'elevate', 'all')

    expect(result[0]).toEqual(expect.objectContaining({ name: 'Elevate Ecom' }))
  })

  it('lists groups that still need a squad or Monday board', () => {
    const result = filterVisibleGroups([
      {
        name: 'Novo Cliente - Shopee',
        phone: '120363499999999999-group',
        default_squad_id: null,
      },
      {
        name: 'Cliente Sem Monday - Shopee',
        phone: '120363488888888888-group',
        default_squad_id: 'jaguar-id',
        linked_squads: [{ id: 'jaguar-id', name: 'Jaguar' }],
        monday_interaction_links: [],
      },
      {
        name: 'Cliente OK - Shopee',
        phone: '120363477777777777-group',
        default_squad_id: 'jaguar-id',
        linked_squads: [{ id: 'jaguar-id', name: 'Jaguar' }],
        monday_interaction_links: [{ squad_id: 'jaguar-id' }],
      },
    ], '', 'attention')

    expect(result).toEqual([
      expect.objectContaining({ name: 'Novo Cliente - Shopee' }),
      expect.objectContaining({ name: 'Cliente Sem Monday - Shopee' }),
    ])
  })

  it('does not flag shared operational groups as missing Monday routing', () => {
    expect(groupHasMondayRoutingIssue({
      name: 'Grupo Next - Geral',
      phone: '120363466666666666-group',
      default_squad_id: null,
      is_shared_support_group: true,
    })).toBe(false)
  })

  it('classifies whether a pending group is missing squad or Monday routing', () => {
    expect(getGroupRoutingIssueKind({
      name: 'Novo Cliente - Shopee',
      phone: '120363499999999999-group',
      default_squad_id: null,
    })).toBe('missing_squad')

    expect(getGroupRoutingIssueKind({
      name: 'Cliente Sem Monday - Shopee',
      phone: '120363488888888888-group',
      default_squad_id: 'jaguar-id',
      linked_squads: [{ id: 'jaguar-id', name: 'Jaguar' }],
      monday_interaction_links: [],
    })).toBe('missing_monday')
  })
})
