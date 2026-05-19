import { describe, expect, it } from 'vitest'
import { extendMentionDisplayMap } from './participant-mentions'

describe('participant-mentions', () => {
  it('indexes both phone and lid identifiers for mention resolution', () => {
    const mentionMap = extendMentionDisplayMap({}, [
      {
        phone: '5511999999999',
        lid: '115457898070138@lid',
        name: 'Elthon Artelasse',
      },
    ])

    expect(mentionMap['5511999999999']).toBe('Elthon Artelasse')
    expect(mentionMap['5511999999999@s.whatsapp.net']).toBe('Elthon Artelasse')
    expect(mentionMap['115457898070138']).toBe('Elthon Artelasse')
    expect(mentionMap['115457898070138@lid']).toBe('Elthon Artelasse')
  })
})
