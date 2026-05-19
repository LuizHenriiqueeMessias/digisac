import { describe, it, expect } from 'vitest'

import type { ZApiMessagePayload } from '../types/zapi.js'
import {
  extractContactBody,
  extractVCardName,
  extractVCardPhones,
} from './vCardParser.js'

function basePayload(overrides: Partial<ZApiMessagePayload> = {}): ZApiMessagePayload {
  return {
    instanceId: 'inst',
    messageId: 'msg',
    phone: '120363@g.us',
    connectedPhone: '5511',
    senderName: 'sender',
    fromMe: false,
    isGroup: true,
    type: 'ReceivedCallback',
    ...overrides,
  } as ZApiMessagePayload
}

describe('extractContactBody', () => {
  it('returns empty string when no contact data is present', () => {
    expect(extractContactBody(basePayload())).toBe('')
  })

  it('formats a single contact with displayName + structured phones', () => {
    const body = extractContactBody(
      basePayload({
        contact: { displayName: 'Luiza', phones: ['+55 11 99999-0000'] },
      })
    )
    expect(body).toBe('📇 Contato: Luiza\n📞 +55 11 99999-0000')
  })

  it('falls back to vCard FN when displayName is empty', () => {
    const vCard = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Maria Silva', 'TEL:+55 11 98888-7777', 'END:VCARD'].join('\n')
    const body = extractContactBody(basePayload({ contact: { displayName: '', vCard } }))
    expect(body).toBe('📇 Contato: Maria Silva\n📞 +55 11 98888-7777')
  })

  it('renders multiple structured phones on separate lines for a single contact', () => {
    const body = extractContactBody(
      basePayload({
        contact: {
          displayName: 'João',
          phones: ['+55 11 91111-1111', '+55 11 92222-2222'],
        },
      })
    )
    expect(body).toBe('📇 Contato: João\n📞 +55 11 91111-1111\n📞 +55 11 92222-2222')
  })

  it('omits the phone line when no phones are provided', () => {
    expect(
      extractContactBody(basePayload({ contact: { displayName: 'Pedro', phones: [] } }))
    ).toBe('📇 Contato: Pedro')
  })

  it('renders "Sem nome" when no name source is available', () => {
    const body = extractContactBody(
      basePayload({ contact: { phones: ['+55 11 90000-0000'] } })
    )
    expect(body).toBe('📇 Contato: Sem nome\n📞 +55 11 90000-0000')
  })

  it('formats multiple contacts as a bulleted list with count header', () => {
    const body = extractContactBody(
      basePayload({
        contacts: [
          { displayName: 'Ana', phones: ['+55 11 91111-0000'] },
          { displayName: 'Bruno', phones: ['+55 11 92222-0000'] },
        ],
      })
    )
    expect(body).toBe(
      '📇 Contatos compartilhados (2):\n• Ana — +55 11 91111-0000\n• Bruno — +55 11 92222-0000'
    )
  })

  it('joins multiple phones with a comma in the list view', () => {
    const body = extractContactBody(
      basePayload({
        contacts: [
          { displayName: 'Ana', phones: ['+55 11 91111-0000', '+55 11 91111-9999'] },
          { displayName: 'Bruno', phones: [] },
        ],
      })
    )
    expect(body).toBe(
      '📇 Contatos compartilhados (2):\n• Ana — +55 11 91111-0000, +55 11 91111-9999\n• Bruno'
    )
  })

  it('combines singular `contact` and plural `contacts` if both are present', () => {
    const body = extractContactBody(
      basePayload({
        contact: { displayName: 'Solo', phones: ['+1 555 111 2222'] },
        contacts: [
          { displayName: 'Bonus', phones: ['+1 555 333 4444'] },
        ],
      })
    )
    expect(body).toBe(
      '📇 Contatos compartilhados (2):\n• Solo — +1 555 111 2222\n• Bonus — +1 555 333 4444'
    )
  })

  it('trims displayName whitespace', () => {
    expect(
      extractContactBody(
        basePayload({ contact: { displayName: '   Carlos   ', phones: ['+55 11 90000-0001'] } })
      )
    ).toBe('📇 Contato: Carlos\n📞 +55 11 90000-0001')
  })

  // Current behavior: empty entries fall through to the 'Sem nome' default
  // before the filter, so they render as bulleted "Sem nome" rows instead of
  // being dropped. Tests capture this so a future PR that tightens the filter
  // can intentionally update the expectation.
  it('renders empty entries as "Sem nome" alongside real ones (current behavior)', () => {
    const body = extractContactBody(
      basePayload({
        contacts: [
          { displayName: '', vCard: '', phones: [] },
          { displayName: 'Real', phones: ['+55 11 90000-0002'] },
        ],
      })
    )
    expect(body).toBe(
      '📇 Contatos compartilhados (2):\n• Sem nome\n• Real — +55 11 90000-0002'
    )
  })

  it('still renders "Sem nome" lines when every entry is empty (current behavior)', () => {
    const body = extractContactBody(
      basePayload({
        contacts: [
          { displayName: '', vCard: '', phones: [] },
          { displayName: '   ', phones: [] },
        ],
      })
    )
    expect(body).toBe('📇 Contatos compartilhados (2):\n• Sem nome\n• Sem nome')
  })

  // Pending behaviors: documenting the *intended* filter semantics for a
  // future cleanup PR. Convert these from `it.todo` to `it` once the parser
  // applies the 'Sem nome' default *after* the empty-entries filter.
  it.todo('drops entries with no usable data and keeps only the real ones')
  it.todo('returns empty string when every entry is empty')

  it('extracts phones from vCard when phones array is absent', () => {
    const vCard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:João da Silva',
      'TEL;type=CELL;type=VOICE;waid=5511999990000:+55 11 99999-0000',
      'END:VCARD',
    ].join('\n')

    const body = extractContactBody(basePayload({ contact: { vCard } }))
    expect(body).toBe('📇 Contato: João da Silva\n📞 +55 11 99999-0000')
  })

  it('extracts multiple TEL lines from a vCard', () => {
    const vCard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Loja Pozze',
      'TEL;type=CELL:+55 11 91111-0000',
      'TEL;type=WORK:+55 11 92222-0000',
      'END:VCARD',
    ].join('\n')

    const body = extractContactBody(basePayload({ contact: { vCard } }))
    expect(body).toBe(
      '📇 Contato: Loja Pozze\n📞 +55 11 91111-0000\n📞 +55 11 92222-0000'
    )
  })
})

describe('extractVCardName', () => {
  it('returns empty string for undefined input', () => {
    expect(extractVCardName(undefined)).toBe('')
  })

  it('returns empty string when vCard has no FN line', () => {
    expect(extractVCardName('BEGIN:VCARD\nTEL:+55 11 91111-0000\nEND:VCARD')).toBe('')
  })

  it('extracts the FN value and trims whitespace', () => {
    expect(extractVCardName('BEGIN:VCARD\nFN:  Carla Souza  \nEND:VCARD')).toBe('Carla Souza')
  })

  it('handles FN line with no trailing whitespace', () => {
    expect(extractVCardName('FN:Diego')).toBe('Diego')
  })
})

describe('extractVCardPhones', () => {
  it('returns empty array for undefined input', () => {
    expect(extractVCardPhones(undefined)).toEqual([])
  })

  it('returns empty array when vCard has no TEL lines', () => {
    expect(extractVCardPhones('BEGIN:VCARD\nFN:NoPhone\nEND:VCARD')).toEqual([])
  })

  it('extracts a single TEL value', () => {
    expect(extractVCardPhones('TEL:+55 11 99999-0000')).toEqual(['+55 11 99999-0000'])
  })

  it('extracts TEL with type attributes', () => {
    const vCard = 'TEL;type=CELL;type=VOICE;waid=5511999990000:+55 11 99999-0000'
    expect(extractVCardPhones(vCard)).toEqual(['+55 11 99999-0000'])
  })

  it('extracts multiple TEL lines', () => {
    const vCard = [
      'TEL;type=CELL:+55 11 91111-0000',
      'TEL;type=WORK:+55 11 92222-0000',
    ].join('\n')
    expect(extractVCardPhones(vCard)).toEqual(['+55 11 91111-0000', '+55 11 92222-0000'])
  })

  it('accepts phones with parens and dashes', () => {
    expect(extractVCardPhones('TEL:(11) 99999-0000')).toEqual(['(11) 99999-0000'])
  })

  it('does not include the TEL prefix in the captured value', () => {
    const phones = extractVCardPhones('TEL;TYPE=HOME:5511988887777')
    expect(phones).toEqual(['5511988887777'])
  })
})
