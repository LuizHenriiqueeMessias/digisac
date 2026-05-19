import { describe, expect, it } from 'vitest'
import { buildZapiRetryRequest, extractZapiMessageId } from './outbound-retry'

describe('outbound-retry', () => {
  it('builds a text retry request', () => {
    expect(buildZapiRetryRequest({
      phone: '5511999999999',
      body: '*Jessica:* Oi',
      mediaType: null,
      mediaUrl: null,
    })).toEqual({
      endpointPath: '/send-text',
      payload: {
        phone: '5511999999999',
        message: '*Jessica:* Oi',
      },
    })
  })

  it('builds an image retry request with caption', () => {
    expect(buildZapiRetryRequest({
      phone: '120363000000000000-group',
      body: '*Maria:* comprovante',
      mediaType: 'image',
      mediaUrl: 'https://storage.example.com/media/outbound/photo.jpg',
    })).toEqual({
      endpointPath: '/send-image',
      payload: {
        phone: '120363000000000000-group',
        image: 'https://storage.example.com/media/outbound/photo.jpg',
        imageUrl: 'https://storage.example.com/media/outbound/photo.jpg',
        caption: '*Maria:* comprovante',
      },
    })
  })

  it('builds a document retry request using the file extension from the URL', () => {
    expect(buildZapiRetryRequest({
      phone: '5511888888888',
      body: '',
      mediaType: 'document',
      mediaUrl: 'https://storage.example.com/media/outbound/proposta.final.pdf',
    })).toEqual({
      endpointPath: '/send-document/pdf',
      payload: {
        phone: '5511888888888',
        document: 'https://storage.example.com/media/outbound/proposta.final.pdf',
        fileName: 'proposta.final',
      },
    })
  })

  it('builds an audio retry request', () => {
    expect(buildZapiRetryRequest({
      phone: '5511999999999',
      body: '',
      mediaType: 'audio',
      mediaUrl: 'https://storage.example.com/audio.mp3',
    })).toEqual({
      endpointPath: '/send-audio',
      payload: {
        phone: '5511999999999',
        audio: 'https://storage.example.com/audio.mp3',
        audioUrl: 'https://storage.example.com/audio.mp3',
      },
    })
  })

  it('builds a video retry request using the documented Z-API payload', () => {
    expect(buildZapiRetryRequest({
      phone: '5511999999999',
      body: '*Jessica:* Video pronto',
      mediaType: 'video',
      mediaUrl: 'https://storage.example.com/video.mp4',
    })).toEqual({
      endpointPath: '/send-video',
      payload: {
        phone: '5511999999999',
        video: 'https://storage.example.com/video.mp4',
        caption: '*Jessica:* Video pronto',
        async: true,
      },
    })
  })

  it('extracts the available Z-API message id', () => {
    expect(extractZapiMessageId({ messageId: 'msg-1', zaapId: 'zap-1' })).toBe('msg-1')
    expect(extractZapiMessageId({ zaapId: 'zap-1' })).toBe('zap-1')
    expect(extractZapiMessageId({ id: 'id-1' })).toBe('id-1')
    expect(extractZapiMessageId({ messageId: '' })).toBeNull()
  })
})
