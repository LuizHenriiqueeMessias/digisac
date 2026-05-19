import { describe, expect, it, vi } from 'vitest'
import {
  canAccessSquad,
  fetchAccessibleSquadIds,
  fetchManagedSquads,
  userHasConversationAccess,
  userHasSquadAccess,
} from './squad-access'

describe('squad-access', () => {
  it('gives admins global squad access', async () => {
    const from = vi.fn()
    const supabase = { from } as never

    await expect(fetchAccessibleSquadIds(supabase, 'user-1', 'admin')).resolves.toBeNull()
    await expect(fetchAccessibleSquadIds(supabase, 'user-1', 'supervisor')).resolves.toBeNull()
    expect(from).not.toHaveBeenCalled()
  })

  it('loads managed squads for supervisors from membership plus head mapping', async () => {
    const eqMembership = vi.fn().mockResolvedValue({
      data: [
        { squads: { id: 'squad-1', name: 'Jaguar' } },
      ],
      error: null,
    })
    const selectMembership = vi.fn(() => ({ eq: eqMembership }))

    const orderSquads = vi.fn().mockResolvedValue({
      data: [
        { id: 'squad-1', name: 'Jaguar' },
        { id: 'squad-2', name: 'Monkey' },
      ],
      error: null,
    })
    const selectSquads = vi.fn(() => ({ order: orderSquads }))

    const from = vi.fn((table: string) => {
      if (table === 'squad_members') {
        return { select: selectMembership }
      }

      if (table === 'squads') {
        return { select: selectSquads }
      }

      throw new Error(`Unexpected table: ${table}`)
    })

    const supabase = { from } as never

    await expect(fetchManagedSquads(supabase, 'user-1', 'daviaguiar@gmail.com')).resolves.toEqual([
      { id: 'squad-1', name: 'Jaguar' },
      { id: 'squad-2', name: 'Monkey' },
    ])
  })

  it('restricts supervisor access when the secondary inbox scope is own', async () => {
    const eqMembership = vi.fn().mockResolvedValue({
      data: [],
      error: null,
    })
    const selectMembership = vi.fn(() => ({ eq: eqMembership }))

    const orderSquads = vi.fn().mockResolvedValue({
      data: [
        { id: 'jaguar-id', name: 'Jaguar' },
      ],
      error: null,
    })
    const selectSquads = vi.fn(() => ({ order: orderSquads }))

    const from = vi.fn((table: string) => {
      if (table === 'squad_members') {
        return { select: selectMembership }
      }

      if (table === 'squads') {
        return { select: selectSquads }
      }

      throw new Error(`Unexpected table: ${table}`)
    })

    const supabase = { from } as never

    await expect(
      fetchAccessibleSquadIds(supabase, 'user-1', 'supervisor', {
        userEmail: 'lucasepho@gmail.com',
        supervisorScope: 'OWN',
      })
    ).resolves.toEqual(['jaguar-id'])

    await expect(
      userHasSquadAccess(supabase, 'user-1', 'supervisor', 'jaguar-id', {
        userEmail: 'lucasepho@gmail.com',
        supervisorScope: 'OWN',
      })
    ).resolves.toBe(true)

    await expect(
      userHasSquadAccess(supabase, 'user-1', 'supervisor', 'other-id', {
        userEmail: 'lucasepho@gmail.com',
        supervisorScope: 'OWN',
      })
    ).resolves.toBe(false)
  })

  it('loads squad memberships for non-admin roles', async () => {
    const eq = vi.fn().mockResolvedValue({
      data: [
        { squad_id: 'squad-1' },
        { squad_id: 'squad-2' },
        { squad_id: 'squad-1' },
      ],
      error: null,
    })
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    const supabase = { from } as never

    await expect(fetchAccessibleSquadIds(supabase, 'user-1', 'agent')).resolves.toEqual([
      'squad-1',
      'squad-2',
    ])
  })

  it('checks squad visibility against the accessible list', () => {
    expect(canAccessSquad(null, 'squad-1')).toBe(true)
    expect(canAccessSquad(['squad-1'], 'squad-1')).toBe(true)
    expect(canAccessSquad(['squad-1'], 'squad-2')).toBe(false)
    expect(canAccessSquad(['squad-1'], null)).toBe(false)
  })

  it('checks direct access to a specific squad conversation', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { squad_id: 'squad-1' },
      error: null,
    })
    const eqSecond = vi.fn(() => ({ maybeSingle }))
    const eqFirst = vi.fn(() => ({ eq: eqSecond }))
    const select = vi.fn(() => ({ eq: eqFirst }))
    const from = vi.fn(() => ({ select }))
    const supabase = { from } as never

    await expect(userHasSquadAccess(supabase, 'user-1', 'agent', 'squad-1')).resolves.toBe(true)
    await expect(userHasSquadAccess(supabase, 'user-1', 'agent', 'squad-2')).resolves.toBe(false)
    await expect(userHasSquadAccess(supabase, 'user-1', 'supervisor', 'squad-2')).resolves.toBe(true)
  })

  it('lets common attendants open any conversation from their own squad', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { squad_id: 'squad-1' },
      error: null,
    })
    const eqSecond = vi.fn(() => ({ maybeSingle }))
    const eqFirst = vi.fn(() => ({ eq: eqSecond }))
    const select = vi.fn(() => ({ eq: eqFirst }))
    const from = vi.fn(() => ({ select }))
    const supabase = { from } as never

    await expect(
      userHasConversationAccess(supabase, 'user-1', 'agent', {
        squad_id: 'squad-1',
        contact_id: 'contact-1',
        assigned_user_id: 'user-1',
      })
    ).resolves.toBe(true)

    await expect(
      userHasConversationAccess(supabase, 'user-1', 'agent', {
        squad_id: 'squad-1',
        contact_id: 'contact-1',
        assigned_user_id: 'user-2',
      })
    ).resolves.toBe(true)
  })
})
