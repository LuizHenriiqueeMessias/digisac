import { describe, expect, it } from 'vitest'
import { resolveAssigneeSquadId } from './assignment-squad'

describe('resolveAssigneeSquadId', () => {
  it('keeps agents inside their own squad when a conversation points elsewhere', () => {
    expect(
      resolveAssigneeSquadId({
        role: 'agent',
        userSquadIds: ['black-panther'],
        conversationSquadId: 'monkey',
      })
    ).toBe('black-panther')
  })

  it('uses the conversation squad when it belongs to the agent', () => {
    expect(
      resolveAssigneeSquadId({
        role: 'agent',
        userSquadIds: ['black-panther'],
        conversationSquadId: 'black-panther',
      })
    ).toBe('black-panther')
  })

  it('allows an explicit squad filter for supervisors', () => {
    expect(
      resolveAssigneeSquadId({
        role: 'supervisor',
        userSquadIds: [],
        conversationSquadId: 'monkey',
        requestedSquadFilter: 'black-panther',
      })
    ).toBe('black-panther')
  })

  it('keeps supervisors with one direct squad inside that squad by default', () => {
    expect(
      resolveAssigneeSquadId({
        role: 'supervisor',
        userSquadIds: ['tiktok'],
        conversationSquadId: 'monkey',
      })
    ).toBe('tiktok')
  })

  it('keeps admins on the conversation squad when no explicit squad was selected', () => {
    expect(
      resolveAssigneeSquadId({
        role: 'admin',
        userSquadIds: [],
        conversationSquadId: 'monkey',
      })
    ).toBe('monkey')
  })
})
