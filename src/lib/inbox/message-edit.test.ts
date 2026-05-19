import { describe, expect, it } from 'vitest'
import {
  buildEditedOutboundBodies,
  getEditableMessageText,
  getMessageEditBlockReason,
  MESSAGE_EDIT_WINDOW_MS,
  validateEditedMessageText,
} from './message-edit'
import type { MessageRow } from '@/types/inbox'

function makeMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: 'ext-1',
    direction: 'outbound',
    body: '*Yuri:* Oi',
    sender_name: 'Yuri',
    status: 'sent',
    created_at: '2026-04-16T12:00:00.000Z',
    body_tsv: null,
    media_type: null,
    media_url: null,
    support_account_id: '00000000-0000-0000-0000-000000000001',
    ...overrides,
  }
}

describe('message-edit', () => {
  it('builds edited body preserving the outbound sender prefix', () => {
    const bodies = buildEditedOutboundBodies('*Yuri:* Texto antigo', 'Texto novo')

    expect(bodies.persistedBody).toBe('*Yuri:* Texto novo')
    expect(bodies.transportBody).toBe('Texto novo')
  })

  it('preserves reply context while replacing only the visible text', () => {
    const original = '*Yuri:*\n*Respondendo a Cliente:*\n> Guia antigo\n\nSegue aqui'
    const bodies = buildEditedOutboundBodies(original, 'Segue o PDF correto')

    expect(bodies.persistedBody).toBe(
      '*Yuri:*\n*Respondendo a Cliente:*\n> Guia antigo\n\nSegue o PDF correto'
    )
    expect(bodies.transportBody).toBe('Segue o PDF correto')
    expect(getEditableMessageText({ body: bodies.persistedBody, direction: 'outbound' })).toBe(
      'Segue o PDF correto'
    )
  })

  it('preserves quote-only reply context while replacing only the visible text', () => {
    const original = '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman'
    const bodies = buildEditedOutboundBodies(original, 'mensagem corrigida')

    expect(bodies.persistedBody).toBe('*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nmensagem corrigida')
    expect(bodies.transportBody).toBe('mensagem corrigida')
    expect(getEditableMessageText({ body: bodies.persistedBody, direction: 'outbound' })).toBe(
      'mensagem corrigida'
    )
  })

  it('keeps forwarded marker only in the persisted Elevax body', () => {
    const bodies = buildEditedOutboundBodies(
      '*Yuri:*\n[[_forwarded_]]\nMensagem original',
      'Mensagem corrigida'
    )

    expect(bodies.persistedBody).toBe('*Yuri:*\n[[_forwarded_]]\nMensagem corrigida')
    expect(bodies.transportBody).toBe('Mensagem corrigida')
  })

  it('allows a recent outbound text message with WhatsApp id', () => {
    const message = makeMessage()
    const now = new Date(message.created_at).getTime() + MESSAGE_EDIT_WINDOW_MS - 1000

    expect(getMessageEditBlockReason(message, now)).toBeNull()
  })

  it('blocks old messages after WhatsApp edit window', () => {
    const message = makeMessage()
    const now = new Date(message.created_at).getTime() + MESSAGE_EDIT_WINDOW_MS + 1000

    expect(getMessageEditBlockReason(message, now)).toBe(
      'O WhatsApp permite editar mensagens por ate 15 minutos.'
    )
  })

  it('blocks media messages for now', () => {
    const message = makeMessage({ media_type: 'image', media_url: 'https://example.com/a.png' })

    expect(getMessageEditBlockReason(message, new Date(message.created_at).getTime())).toBe(
      'Por enquanto, a edicao esta liberada apenas para mensagens de texto.'
    )
  })

  it('validates non-empty edited text', () => {
    expect(validateEditedMessageText('   ')).toBe('Digite o novo texto da mensagem.')
    expect(validateEditedMessageText('Texto ok')).toBeNull()
  })
})
