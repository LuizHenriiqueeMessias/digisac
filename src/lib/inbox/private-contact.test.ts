import { describe, expect, it } from 'vitest'
import {
  areEquivalentDirectContactPhones,
  buildDirectContactPhoneVariants,
  formatDirectContactPhone,
  getPrivateContactDisplayName,
  normalizeDirectContactPhone,
  participantMatchesPrivateSearch,
} from './private-contact'

describe('private-contact', () => {
  it('normalizes direct phones and rejects group/lid identifiers', () => {
    expect(normalizeDirectContactPhone('5511999999999')).toBe('5511999999999')
    expect(normalizeDirectContactPhone('5511999999999@s.whatsapp.net')).toBe('5511999999999')
    expect(normalizeDirectContactPhone('5511999999999@c.us')).toBe('5511999999999')
    expect(normalizeDirectContactPhone('120363422835024985-group')).toBeNull()
    expect(normalizeDirectContactPhone('167074278191165@lid')).toBeNull()
  })

  it('builds safe lookup variants for existing contacts', () => {
    expect(buildDirectContactPhoneVariants('5511999999999')).toEqual([
      '5511999999999',
      '+5511999999999',
      '5511999999999@c.us',
      '5511999999999@s.whatsapp.net',
      '551199999999',
      '+551199999999',
      '551199999999@c.us',
      '551199999999@s.whatsapp.net',
    ])
  })

  it('treats brazilian numbers with and without the ninth digit as the same contact', () => {
    expect(areEquivalentDirectContactPhones('5547997539380', '554797539380')).toBe(true)
    expect(areEquivalentDirectContactPhones('554797539380', '5547997539380@s.whatsapp.net')).toBe(true)
    expect(areEquivalentDirectContactPhones('5511999999999', '5511888888888')).toBe(false)
  })

  it('formats direct contact phones and falls back when name is missing', () => {
    expect(formatDirectContactPhone('5511999999999')).toBe('+55 11 99999-9999')
    expect(getPrivateContactDisplayName('', '5511999999999')).toBe('+55 11 99999-9999')
    expect(getPrivateContactDisplayName('Financeiro Avant', '5511999999999')).toBe('Financeiro Avant')
  })

  it('matches participants by name, alias and phone without depending on accents', () => {
    const participant = {
      phone: '5511999999999',
      name: 'Nóblis Financeiro',
      aliases: ['Noblis', 'Financeiro'],
    }

    expect(participantMatchesPrivateSearch(participant, 'noblis')).toBe(true)
    expect(participantMatchesPrivateSearch(participant, 'financeiro')).toBe(true)
    expect(participantMatchesPrivateSearch(participant, '9999')).toBe(true)
    expect(participantMatchesPrivateSearch(participant, 'jaguar')).toBe(false)
  })
})
