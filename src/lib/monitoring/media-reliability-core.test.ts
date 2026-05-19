import { describe, expect, it } from 'vitest'
import {
  buildMediaReliabilitySnapshot,
  type MediaReliabilityMessageRow,
} from './media-reliability-core'

function message(overrides: Partial<MediaReliabilityMessageRow>): MediaReliabilityMessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    body: 'arquivo.pdf',
    direction: 'outbound',
    status: 'sent',
    created_at: '2026-04-15T12:00:00.000Z',
    media_type: null,
    media_url: null,
    support_account_id: 'account-1',
    support_account: { name: 'WhatsApp', slug: 'elevax' },
    conversation: {
      id: 'conv-1',
      squad_id: 'squad-1',
      support_account_id: 'account-1',
      contact: { name: 'Cliente Teste', phone: '5511999999999' },
      squad: { name: 'Black Panther' },
    },
    ...overrides,
  }
}

describe('media reliability snapshot', () => {
  it('counts failed documents and media without URL as operational issues', () => {
    const failedDocument = message({
      id: 'failed-doc',
      status: 'failed',
      media_type: 'document',
      media_url: 'https://cdn.example.com/doc.pdf',
    })
    const brokenImage = message({
      id: 'broken-image',
      media_type: 'image',
      media_url: null,
    })
    const sentDocument = message({
      id: 'sent-doc',
      media_type: 'document',
      media_url: 'https://cdn.example.com/sent.pdf',
    })

    const snapshot = buildMediaReliabilitySnapshot(
      {
        failedOutboundRows: [failedDocument],
        mediaWithoutUrlRows: [brokenImage],
        documentRows: [failedDocument, sentDocument],
      },
      { generatedAt: '2026-04-15T12:05:00.000Z', period: 'day' }
    )

    expect(snapshot.failedOutboundCount).toBe(1)
    expect(snapshot.failedDocumentCount).toBe(1)
    expect(snapshot.mediaWithoutUrlCount).toBe(1)
    expect(snapshot.sentDocumentCount).toBe(1)
    expect(snapshot.samples.map((sample) => sample.messageId)).toEqual(['failed-doc', 'broken-image'])
  })
})
