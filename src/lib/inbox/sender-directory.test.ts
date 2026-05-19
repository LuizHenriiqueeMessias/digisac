import { describe, expect, it } from 'vitest'
import {
  buildSenderDirectory,
  resolveSenderFromDirectory,
} from './sender-directory'

describe('sender-directory', () => {
  it('resolves a single-squad agent name to name and squad', () => {
    const directory = buildSenderDirectory(
      [{ user_id: 'user-1', full_name: 'Jessica' }],
      [{ user_id: 'user-1', squad_name: 'Black Panther' }]
    )

    expect(resolveSenderFromDirectory('Jessica', directory)).toBe('Jessica / Black Panther')
  })

  it('does not guess a squad when an agent belongs to multiple squads', () => {
    const directory = buildSenderDirectory(
      [{ user_id: 'user-1', full_name: 'CodeHub / TI' }],
      [
        { user_id: 'user-1', squad_name: 'Black Panther' },
        { user_id: 'user-1', squad_name: 'Jaguar' },
      ]
    )

    expect(resolveSenderFromDirectory('CodeHub / TI', directory)).toBe('CodeHub / TI')
  })

  it('normalizes accents and spacing while matching names', () => {
    const directory = buildSenderDirectory(
      [{ user_id: 'user-1', full_name: 'Luiz Méssias' }],
      [{ user_id: 'user-1', squad_name: 'Judá' }]
    )

    expect(resolveSenderFromDirectory(' luiz messias ', directory)).toBe('Luiz Méssias / Judá')
  })
})
