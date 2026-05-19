import { describe, expect, it } from 'vitest'
import { buildGroupSenderProfileKey } from '@/lib/group-utils'
import {
  attachObservedSenderAliases,
  buildAvatarCoverageKeys,
  buildSyntheticSenderCoverage,
  buildSyntheticSenderProfiles,
  mergeSenderProfiles,
} from './group-avatar-resolution'

describe('group-avatar-resolution', () => {
  it('keeps exact synthetic sender profiles for observed group names', () => {
    const groupPhone = '12036340949485731-group'
    const senderName = 'E.Mendes'
    const syntheticKey = buildGroupSenderProfileKey(groupPhone, senderName)
    const syntheticContactsByKey = new Map(
      syntheticKey
        ? [[
            syntheticKey,
            {
              phone: syntheticKey,
              name: senderName,
              avatar_url: 'https://cdn.example.com/e-mendes.png',
            },
          ]]
        : []
    )

    expect(
      buildSyntheticSenderProfiles(groupPhone, [senderName], syntheticContactsByKey)
    ).toEqual([
      {
        name: senderName,
        avatarUrl: 'https://cdn.example.com/e-mendes.png',
        aliases: [senderName],
      },
    ])
  })

  it('adds sender aliases only to the clearest participant match', () => {
    const participants = [
      {
        name: 'Eduardo Mendes',
        aliases: ['Eduardo Mendes', '554399999999'],
        avatarUrl: 'https://cdn.example.com/eduardo.png',
      },
      {
        name: 'Jonas Machado',
        aliases: ['Jonas Machado', '554388888888'],
        avatarUrl: 'https://cdn.example.com/jonas.png',
      },
    ]

    expect(attachObservedSenderAliases(participants, ['E.Mendes'])).toEqual([
      {
        ...participants[0],
        aliases: ['Eduardo Mendes', '554399999999', 'E.Mendes'],
      },
      participants[1],
    ])
  })

  it('does not attach ambiguous short names to multiple participants', () => {
    const participants = [
      {
        name: 'Maria Gabriela',
        aliases: ['Maria Gabriela'],
        avatarUrl: 'https://cdn.example.com/maria-g.png',
      },
      {
        name: 'Maria Clara',
        aliases: ['Maria Clara'],
        avatarUrl: 'https://cdn.example.com/maria-c.png',
      },
    ]

    expect(attachObservedSenderAliases(participants, ['Maria'])).toEqual(participants)
  })

  it('builds avatar coverage from participant aliases with avatar only', () => {
    const coverage = buildAvatarCoverageKeys([
      {
        aliases: ['Eduardo Mendes', 'E.Mendes'],
        avatarUrl: 'https://cdn.example.com/eduardo.png',
      },
      {
        aliases: ['Sem Foto'],
        avatarUrl: null,
      },
    ])

    expect(coverage.has('eduardo mendes')).toBe(true)
    expect(coverage.has('e mendes')).toBe(true)
    expect(coverage.has('sem foto')).toBe(false)
  })

  it('prefers earlier sender profiles when merging exact and fallback sources', () => {
    const merged = mergeSenderProfiles(
      [
        {
          name: 'E.Mendes',
          avatarUrl: 'https://cdn.example.com/exact.png',
          aliases: ['E.Mendes'],
        },
      ],
      [
        {
          name: 'E.Mendes',
          avatarUrl: 'https://cdn.example.com/fallback.png',
          aliases: ['Eduardo Mendes'],
        },
      ]
    )

    expect(merged).toEqual([
      {
        name: 'E.Mendes',
        avatarUrl: 'https://cdn.example.com/exact.png',
        aliases: ['E.Mendes'],
      },
    ])
  })

  it('blocks fuzzy fallback when a synthetic sender record already exists', () => {
    const groupPhone = '120363406364266793-group'
    const senderName = 'João Pedro'
    const syntheticKey = buildGroupSenderProfileKey(groupPhone, senderName)
    const syntheticContactsByKey = new Map(
      syntheticKey
        ? [[
            syntheticKey,
            {
              phone: syntheticKey,
              name: senderName,
              avatar_url: null,
            },
          ]]
        : []
    )

    expect(
      buildSyntheticSenderCoverage(groupPhone, [senderName], syntheticContactsByKey)
    ).toEqual(new Set(['joao pedro']))
  })
})
