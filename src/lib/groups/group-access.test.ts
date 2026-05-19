import { describe, expect, it } from 'vitest'
import {
  canViewGroupInCatalog,
  canEditGroupAssignment,
  extractMembershipSquads,
  resolveManageableSquads,
} from './group-access'

describe('group-access', () => {
  it('extracts squad rows from membership joins', () => {
    expect(
      extractMembershipSquads([
        {
          squads: { id: 'monkey', name: 'Monkey' },
        },
        {
          squads: [{ id: 'jaguar', name: 'Jaguar' }],
        },
      ])
    ).toEqual([
      { id: 'monkey', name: 'Monkey' },
      { id: 'jaguar', name: 'Jaguar' },
    ])
  })

  it('adds head-transfer squads to manageable squads', () => {
    const membershipSquads = [{ id: 'monkey', name: 'Monkey' }]
    const allSquads = [
      { id: 'monkey', name: 'Monkey' },
      { id: 'sphynx', name: 'Sphynx' },
    ]

    expect(
      resolveManageableSquads('viniciusberteloni@gmail.com', membershipSquads, allSquads, false)
    ).toEqual([
      { id: 'monkey', name: 'Monkey' },
      { id: 'sphynx', name: 'Sphynx' },
    ])
  })

  it('allows edits only for unlinked or manageable groups unless admin', () => {
    const manageableSquadIds = new Set(['jaguar'])

    expect(canEditGroupAssignment(null, manageableSquadIds, false)).toBe(true)
    expect(canEditGroupAssignment('jaguar', manageableSquadIds, false)).toBe(true)
    expect(canEditGroupAssignment('monkey', manageableSquadIds, false)).toBe(false)
    expect(canEditGroupAssignment('monkey', manageableSquadIds, true)).toBe(true)
  })

  it('keeps linked groups visible in the catalog for managers even when they belong to another squad', () => {
    const manageableSquadIds = new Set(['black-panther'])

    expect(canViewGroupInCatalog('monkey', manageableSquadIds, false, true)).toBe(true)
    expect(canViewGroupInCatalog('monkey', manageableSquadIds, false, false)).toBe(false)
    expect(canViewGroupInCatalog(null, manageableSquadIds, false, false)).toBe(true)
  })

  it('keeps multi-squad groups visible when any linked squad is manageable', () => {
    const manageableSquadIds = new Set(['black-panther'])

    expect(
      canViewGroupInCatalog(['monkey', 'black-panther'], manageableSquadIds, false, false)
    ).toBe(true)
    expect(canViewGroupInCatalog(['monkey', 'sphynx'], manageableSquadIds, false, false)).toBe(false)
    expect(canViewGroupInCatalog([], manageableSquadIds, false, false)).toBe(true)
  })
})
