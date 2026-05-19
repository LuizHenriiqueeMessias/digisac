import { describe, expect, it } from 'vitest'
import type { MessageRow } from '@/types/inbox'
import {
  buildForwardMessagePayload,
  getForwardPreviewText,
  isForwardableMessage,
} from './message-forward'

function makeMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: 'ext-1',
    direction: 'inbound',
    body: 'Ola',
    sender_name: 'Cliente',
    status: 'sent',
    created_at: '2026-04-14T12:00:00.000Z',
    body_tsv: null,
    media_type: null,
    media_url: null,
    ...overrides,
  }
}

describe('message-forward', () => {
  it('builds a clean text payload without outbound agent prefix', () => {
    expect(
      buildForwardMessagePayload(
        makeMessage({
          direction: 'outbound',
          sender_name: 'Jessica / Black Panther',
          body: '*Jessica / Black Panther:* Mensagem para encaminhar',
        })
      )
    ).toEqual({
      text: 'Mensagem para encaminhar',
      displayText: 'Mensagem para encaminhar',
    })
  })

  it('forwards image media with the visible caption', () => {
    expect(
      buildForwardMessagePayload(
        makeMessage({
          body: 'Legenda da imagem',
          media_type: 'image',
          media_url: 'https://example.com/image.jpg',
        })
      )
    ).toEqual({
      text: 'Legenda da imagem',
      displayText: 'Legenda da imagem',
      mediaUrl: 'https://example.com/image.jpg',
      mediaType: 'image',
      caption: 'Legenda da imagem',
    })
  })

  it('uses document file name from the body when forwarding documents', () => {
    expect(
      buildForwardMessagePayload(
        makeMessage({
          body: 'contrato.pdf',
          media_type: 'document',
          media_url: 'https://example.com/storage/random.bin',
        })
      )
    ).toEqual({
      text: 'contrato.pdf',
      displayText: 'contrato.pdf',
      mediaUrl: 'https://example.com/storage/random.bin',
      mediaType: 'document',
      caption: 'contrato.pdf',
      fileName: 'contrato.pdf',
    })
  })

  it('does not treat @todos as a real mention while forwarding', () => {
    expect(
      buildForwardMessagePayload(makeMessage({ body: '@todos vamos revisar' }))
    ).toEqual({
      text: 'Todos vamos revisar',
      displayText: 'Todos vamos revisar',
    })
  })

  it('forwards audio media without requiring a caption', () => {
    expect(
      buildForwardMessagePayload(
        makeMessage({
          body: '',
          media_type: 'audio',
          media_url: 'https://example.com/a.ogg',
        })
      )
    ).toEqual({
      text: '',
      displayText: '',
      mediaUrl: 'https://example.com/a.ogg',
      mediaType: 'audio',
    })
    expect(isForwardableMessage(makeMessage({ body: '', media_type: 'audio', media_url: 'https://example.com/a.ogg' }))).toBe(true)
    expect(getForwardPreviewText(makeMessage({ body: '', media_type: 'audio', media_url: 'https://example.com/a.ogg' }))).toBe(
      'Audio'
    )
  })

  it('blocks sticker-only messages until transport support exists', () => {
    expect(isForwardableMessage(makeMessage({ body: '', media_type: 'sticker', media_url: 'https://example.com/s.webp' }))).toBe(false)
    expect(getForwardPreviewText(makeMessage({ body: '', media_type: 'sticker', media_url: 'https://example.com/s.webp' }))).toBe(
      'Mensagem sem encaminhamento disponivel'
    )
  })
})
