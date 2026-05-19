import { describe, expect, it } from 'vitest'
import {
  collectMentionIdentifiersForText,
  getMentionTriggerAtCursor,
  normalizeMentionAllTransportText,
  participantMatchesMentionQuery,
  replaceMentionLabelsWithIdentifiers,
  upsertMentionSelection,
  type MentionableParticipant,
} from './mention-compose'

const participants: MentionableParticipant[] = [
  {
    phone: '5511999999999',
    lid: '167074278191165@lid',
    name: 'Yuri Monkey',
    aliases: ['Yuri', 'Administrador'],
  },
  {
    phone: '5543999999999',
    name: 'Kaio Fernandes',
    aliases: ['Kaio', 'KF'],
  },
]

describe('mention-compose', () => {
  it('detects the active mention fragment at the cursor', () => {
    expect(getMentionTriggerAtCursor('Oi @Yur', 7)).toEqual({
      triggerIndex: 3,
      query: 'yur',
    })
    expect(getMentionTriggerAtCursor('email@dominio.com', 17)).toBeNull()
    expect(getMentionTriggerAtCursor('Oi Yuri', 7)).toBeNull()
  })

  it('matches participants accent-insensitively and with aliases', () => {
    expect(participantMatchesMentionQuery(participants[0], 'yuri')).toBe(true)
    expect(participantMatchesMentionQuery(participants[0], 'administrador')).toBe(true)
    expect(participantMatchesMentionQuery(participants[1], 'fernandes')).toBe(true)
    expect(participantMatchesMentionQuery(participants[1], 'monkey')).toBe(false)
  })

  it('replaces visible labels with mention identifiers', () => {
    const selections = upsertMentionSelection([], participants[0])
    expect(
      replaceMentionLabelsWithIdentifiers('Oi @Yuri Monkey tudo bem?', selections)
    ).toBe('Oi @5511999999999 tudo bem?')
  })

  it('keeps @todos compact in the transport text', () => {
    expect(
      replaceMentionLabelsWithIdentifiers('@todos preciso de voces', [], participants)
    ).toBe('@todos preciso de voces')
  })

  it('normalizes @todos to a compact transport label', () => {
    expect(
      normalizeMentionAllTransportText('@todos preciso de voces')
    ).toBe('Todos preciso de voces')

    expect(
      normalizeMentionAllTransportText('@todos')
    ).toBe('Todos')
  })

  it('collects identifiers from explicit mentions and @todos', () => {
    const selections = [
      ...upsertMentionSelection([], participants[0]),
      ...upsertMentionSelection([], participants[1]),
    ]

    expect(
      collectMentionIdentifiersForText('Oi @Yuri Monkey e @Kaio Fernandes', participants, selections)
    ).toEqual(['5511999999999', '5543999999999'])

    expect(
      collectMentionIdentifiersForText('@todos preciso de voces', participants, selections)
    ).toEqual(['5511999999999', '5543999999999'])
  })

  it('ignores participants without a usable mention identifier', () => {
    expect(
      collectMentionIdentifiersForText('@todos preciso de voces', [
        ...participants,
        { phone: '', name: 'Contato sem telefone' },
      ], [])
    ).toEqual(['5511999999999', '5543999999999'])
  })
})
