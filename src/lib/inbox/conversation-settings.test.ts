import { describe, expect, it, vi } from 'vitest'
import {
  resolveAssignableMembersForRole,
  type ConversationSquadMember,
} from './conversation-settings'

vi.mock('server-only', () => ({}))

const members: ConversationSquadMember[] = [
  { userId: 'user-bianca', fullName: 'Bianca', role: 'agent' },
  { userId: 'user-mateus', fullName: 'Mateus', role: 'agent' },
  { userId: 'user-machado', fullName: 'Machado', role: 'agent' },
]

describe('resolveAssignableMembersForRole', () => {
  it('uses only official service responsibles when the squad has a roster', () => {
    const roster = new Map([['squad-black', new Set(['user-bianca', 'user-mateus'])]])

    const result = resolveAssignableMembersForRole(members, 'squad-black', roster, {
      role: 'supervisor',
      userId: 'supervisor-1',
    })

    expect(result.usesServiceResponsibleRoster).toBe(true)
    expect(result.members.map((member) => member.userId)).toEqual([
      'user-bianca',
      'user-mateus',
    ])
    expect(result.members.every((member) => member.isServiceResponsible)).toBe(true)
  })

  it('lets an official attendant tag only themself from the conversation menu', () => {
    const roster = new Map([['squad-black', new Set(['user-bianca', 'user-mateus'])]])

    const result = resolveAssignableMembersForRole(members, 'squad-black', roster, {
      role: 'agent',
      userId: 'user-bianca',
    })

    expect(result.members.map((member) => member.userId)).toEqual(['user-bianca'])
  })

  it('falls back to every squad member while no official roster is configured', () => {
    const result = resolveAssignableMembersForRole(members, 'squad-black', new Map(), {
      role: 'supervisor',
      userId: 'supervisor-1',
    })

    expect(result.usesServiceResponsibleRoster).toBe(false)
    expect(result.members.map((member) => member.userId)).toEqual([
      'user-bianca',
      'user-mateus',
      'user-machado',
    ])
  })
})
