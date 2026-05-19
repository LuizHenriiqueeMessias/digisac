import { describe, expect, it } from 'vitest'
import type { MessageRow } from '@/types/inbox'
import {
  buildReplyTarget,
  formatForwardedMessageBody,
  formatMessageDayLabel,
  formatReplyBody,
  formatReplyTransportBody,
  getMentionLookupKeys,
  getMessageCalendarDayKey,
  getConversationPreviewBody,
  hasRenderableMessageContent,
  isLikelyEditedMessageEcho,
  isSameRenderableMessage,
  normalizeMessageRow,
  pickPreferredRenderableMessage,
  parseMessageBody,
  resolveMentionDisplay,
  resolveMessageDirection,
} from './message-format'

describe('message-format', () => {
  it('parses forwarded marker without showing the marker text', () => {
    const parsed = parseMessageBody(
      `*Jessica / Black Panther:*\n${formatForwardedMessageBody('Mensagem original')}`,
      'outbound'
    )

    expect(parsed.isForwarded).toBe(true)
    expect(parsed.displayBody).toBe('Mensagem original')
  })

  it('parses reply messages and strips outbound prefix from display', () => {
    const parsed = parseMessageBody(
      '*Talisson:* *Respondendo a Augusto:*\n> Pode mandar o link\n\nFechado, vou enviar agora',
      'outbound'
    )

    expect(parsed.reply).toEqual({
      senderName: 'Augusto',
      excerpt: 'Pode mandar o link',
    })
    expect(parsed.displayBody).toBe('Fechado, vou enviar agora')
  })

  it('parses outbound transport-style replies without exposing the raw quote marker', () => {
    const parsed = parseMessageBody(
      '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
      'outbound'
    )

    expect(parsed.reply).toEqual({
      senderName: 'Mensagem respondida',
      excerpt: 'Eu sou o Yuri da sg',
    })
    expect(parsed.displayBody).toBe('man')
  })

  it('strips legacy outbound prefixes with the colon after the bold marker', () => {
    const parsed = parseMessageBody(
      '*Yuri Rosa*: Cara a gente tem como metrica que segunda feira e um dia ruim',
      'outbound'
    )

    expect(parsed.displayBody).toBe('Cara a gente tem como metrica que segunda feira e um dia ruim')
  })

  it('formats reply bodies in a readable quoted style', () => {
    expect(
      formatReplyBody('Segue a resposta', {
        messageId: 'msg-1',
        senderName: 'Augusto',
        excerpt: 'Pode mandar o link',
      })
    ).toBe('*Respondendo a Augusto:*\n> Pode mandar o link\n\nSegue a resposta')
  })

  it('formats transport reply bodies without repeating the replied sender header', () => {
    expect(
      formatReplyTransportBody('Segue a resposta', {
        messageId: 'msg-1',
        senderName: 'Augusto',
        excerpt: 'Pode mandar o link',
      })
    ).toBe('> Pode mandar o link\n\nSegue a resposta')
  })

  it('builds a reply target with media fallback', () => {
    expect(
      buildReplyTarget({
        id: 'msg-2',
        external_id: 'msg-ext-2',
        body: '',
        direction: 'inbound',
        media_type: 'image',
        sender_name: null,
      }, 'Contato teste')
    ).toEqual({
      messageId: 'msg-2',
      externalMessageId: 'msg-ext-2',
      senderName: 'Contato teste',
      excerpt: 'Imagem',
    })
  })

  it('treats sticker fallback bodies as figurinhas in replies and previews', () => {
    expect(
      buildReplyTarget({
        id: 'msg-sticker',
        external_id: null,
        body: '[[_sticker_]]',
        direction: 'inbound',
        media_type: 'image',
        sender_name: null,
      }, 'Contato teste')
    ).toEqual({
      messageId: 'msg-sticker',
      externalMessageId: null,
      senderName: 'Contato teste',
      excerpt: 'Figurinha',
    })

    expect(
      getConversationPreviewBody({
        body: '[[_sticker_]]',
        direction: 'inbound',
        media_type: 'image',
      })
    ).toBe('Figurinha')
  })

  it('strips sticker fallback sentinels even when hidden characters are present', () => {
    const parsed = parseMessageBody('\uFEFF[[_sticker_]]\n', 'inbound')

    expect(parsed.displayBody).toBe('')
    expect(
      getConversationPreviewBody({
        body: '\uFEFF[[_sticker_]]',
        direction: 'inbound',
        media_type: 'image',
      })
    ).toBe('Figurinha')
  })

  it('keeps regular images labeled as images', () => {
    expect(
      getConversationPreviewBody({
        body: '',
        direction: 'inbound',
        media_type: 'image',
      })
    ).toBe('Imagem')
  })

  it('keeps conversation preview clean for reply messages', () => {
    expect(
      getConversationPreviewBody({
        body: '*Agente:* *Respondendo a Augusto:*\n> Pode mandar o link\n\nSegue a resposta',
        direction: 'outbound',
        media_type: null,
      })
    ).toBe('Voce: Segue a resposta')
  })

  it('keeps transport-style reply previews clean', () => {
    expect(
      getConversationPreviewBody({
        body: '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
        direction: 'outbound',
        media_type: null,
      })
    ).toBe('Voce: man')
  })

  // Group conversations get a "SenderName: " prefix on inbound messages,
  // matching how WhatsApp previews group chats in the conversation list.
  it('prepends sender name on inbound messages when showInboundSender is set', () => {
    expect(
      getConversationPreviewBody(
        {
          body: 'valeu',
          direction: 'inbound',
          sender_name: 'Igor Elevate',
          media_type: null,
        },
        { showInboundSender: true }
      )
    ).toBe('Igor Elevate: valeu')
  })

  it('does not prepend sender name when showInboundSender is omitted (default)', () => {
    expect(
      getConversationPreviewBody({
        body: 'valeu',
        direction: 'inbound',
        sender_name: 'Igor Elevate',
        media_type: null,
      })
    ).toBe('valeu')
  })

  it('still prepends "Voce: " for outbound messages even with showInboundSender', () => {
    expect(
      getConversationPreviewBody(
        {
          body: 'beleza',
          direction: 'outbound',
          sender_name: 'Atendente',
          media_type: null,
        },
        { showInboundSender: true }
      )
    ).toBe('Voce: beleza')
  })

  it('omits sender prefix when sender_name is missing', () => {
    expect(
      getConversationPreviewBody(
        {
          body: 'oi',
          direction: 'inbound',
          sender_name: null,
          media_type: null,
        },
        { showInboundSender: true }
      )
    ).toBe('oi')
  })

  it('omits sender prefix when sender_name is an opaque WhatsApp identifier', () => {
    expect(
      getConversationPreviewBody(
        {
          body: 'tudo bem',
          direction: 'inbound',
          sender_name: '5511999999999@lid',
          media_type: null,
        },
        { showInboundSender: true }
      )
    ).toBe('tudo bem')
  })

  it('drops agent suffix after slash from sender prefix', () => {
    expect(
      getConversationPreviewBody(
        {
          body: 'ok',
          direction: 'inbound',
          sender_name: 'Igor / Elevate',
          media_type: null,
        },
        { showInboundSender: true }
      )
    ).toBe('Igor: ok')
  })

  it('works with media labels when showInboundSender is set', () => {
    expect(
      getConversationPreviewBody(
        {
          body: '',
          direction: 'inbound',
          sender_name: 'Igor Elevate',
          media_type: 'image',
        },
        { showInboundSender: true }
      )
    ).toBe('Igor Elevate: Imagem')
  })

  it('treats blank rows without media as non-renderable', () => {
    expect(
      hasRenderableMessageContent({
        body: '',
        media_type: null,
        media_url: null,
      })
    ).toBe(false)

    expect(
      hasRenderableMessageContent({
        body: '',
        media_type: 'image',
        media_url: 'https://example.com/test.jpg',
      })
    ).toBe(true)
  })

  it('does not override explicit inbound direction just because the body has a sender prefix', () => {
    expect(
      resolveMessageDirection({
        direction: 'inbound',
        body: '*Administrador:* oi',
        sender_name: 'Administrador',
      })
    ).toBe('inbound')

    expect(
      normalizeMessageRow({
        id: 'msg-echo',
        conversation_id: 'conv-1',
        external_id: 'ext-1',
        direction: 'inbound',
        body: '*Administrador:* oi',
        sender_name: 'Administrador',
        status: 'sent',
        created_at: '2026-04-01T12:00:00Z',
        body_tsv: null,
        media_type: null,
        media_url: null,
      }).direction
    ).toBe('inbound')
  })

  it('still infers outbound for legacy rows without a valid direction', () => {
    expect(
      resolveMessageDirection({
        direction: '',
        body: '*Administrador:* oi',
        sender_name: 'Administrador',
      })
    ).toBe('outbound')
  })

  it('treats inbound echo and outbound persisted copy as the same renderable message', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-out',
          conversation_id: 'conv-1',
          external_id: 'ext-out',
          direction: 'outbound',
          body: '*Administrador:* oi',
          sender_name: 'Administrador',
          status: 'sent',
          created_at: '2026-04-01T12:00:00Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-echo',
          conversation_id: 'conv-1',
          external_id: 'ext-echo',
          direction: 'inbound',
          body: '*Administrador:* oi',
          sender_name: 'Administrador',
          status: 'sent',
          created_at: '2026-04-01T12:00:05Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('dedupes TikTok echoes that arrive as inbound without the agent prefix', () => {
    const outbound = {
      id: 'msg-outbound-yuri',
      conversation_id: 'conv-tiktok',
      external_id: 'msg-app-yuri',
      direction: 'outbound',
      body: '*Yuri Rosa / TikTok:* Bom dia pessoal, tudo bem?',
      sender_name: 'Yuri Rosa / TikTok',
      status: 'sent',
      created_at: '2026-04-16T16:34:00.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow
    const inboundEcho = {
      id: 'msg-inbound-echo',
      conversation_id: 'conv-tiktok',
      external_id: 'msg-zapi-echo',
      direction: 'inbound',
      body: 'Bom dia pessoal, tudo bem?',
      sender_name: 'Elevate Ecom',
      status: 'delivered',
      created_at: '2026-04-16T16:34:05.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow

    expect(isSameRenderableMessage(outbound, inboundEcho)).toBe(true)
    expect(pickPreferredRenderableMessage(outbound, inboundEcho)).toMatchObject({
      id: 'msg-outbound-yuri',
      direction: 'outbound',
      sender_name: 'Yuri Rosa / TikTok',
    })
  })

  it('treats weak outbound webhook echoes as the same renderable message as the persisted app copy', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-rich',
          conversation_id: 'conv-1',
          external_id: 'ext-rich',
          direction: 'outbound',
          body: '*Maria Gabriela:* Qualquer dúvida estou a disposição.',
          sender_name: 'Maria Gabriela',
          status: 'sent',
          created_at: '2026-04-09T12:28:44.233Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-weak',
          conversation_id: 'conv-1',
          external_id: null,
          direction: 'outbound',
          body: '*Maria Gabriela:* Qualquer dúvida estou a disposição.',
          sender_name: null,
          status: 'sent',
          created_at: '2026-04-09T12:28:44.002Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('keeps the richer reply envelope when a webhook echo arrives with quote-only transport text', () => {
    const persistedReply = {
      id: 'msg-rich-reply',
      conversation_id: 'conv-1',
      external_id: null,
      direction: 'outbound',
      body: '*Joao Miguel / Jaguar:*\n*Respondendo a Yuri:*\n> Eu sou o Yuri da sg\n\nman',
      sender_name: 'Joao Miguel / Jaguar',
      status: 'sent',
      created_at: '2026-04-22T13:31:00.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow
    const webhookEcho = {
      id: 'msg-echo-reply',
      conversation_id: 'conv-1',
      external_id: 'msg-ext-reply',
      direction: 'outbound',
      body: '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
      sender_name: null,
      status: 'delivered',
      created_at: '2026-04-22T13:31:04.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow

    expect(isSameRenderableMessage(persistedReply, webhookEcho)).toBe(true)
    expect(pickPreferredRenderableMessage(persistedReply, webhookEcho)).toMatchObject({
      id: 'msg-echo-reply',
      external_id: 'msg-ext-reply',
      body: '*Joao Miguel / Jaguar:*\n*Respondendo a Yuri:*\n> Eu sou o Yuri da sg\n\nman',
    })
  })

  it('dedupes weak outbound echoes even when shared group copies use different conversation ids', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-rich',
          conversation_id: 'conv-financeiro',
          external_id: null,
          direction: 'outbound',
          body: 'Boa tarde, Joao. Tudo bem?',
          sender_name: 'Maria Gabriela / Financeiro',
          status: 'sent',
          created_at: '2026-04-13T15:27:00.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-weak-echo',
          conversation_id: 'conv-linked-copy',
          external_id: null,
          direction: 'outbound',
          body: 'Boa tarde, Joao. Tudo bem?',
          sender_name: null,
          status: 'sent',
          created_at: '2026-04-13T15:27:03.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('dedupes inbound shared group copies across sibling conversations', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'source-inbound',
          conversation_id: 'conv-fox',
          external_id: '3A1430FF1D196F80C181',
          direction: 'inbound',
          body: '@all alguem pegou um mouse por engano?',
          sender_name: 'Kaio Fernandes',
          status: 'sent',
          created_at: '2026-05-07T14:14:02.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'sibling-copy',
          conversation_id: 'conv-triage',
          external_id: null,
          direction: 'inbound',
          body: '@all alguem pegou um mouse por engano?',
          sender_name: 'Kaio Fernandes',
          status: 'sent',
          created_at: '2026-05-07T14:14:02.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('keeps repeated inbound messages when WhatsApp provides two ids', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'first-inbound',
          conversation_id: 'conv-fox',
          external_id: 'zapi-first',
          direction: 'inbound',
          body: 'ok',
          sender_name: 'Kaio Fernandes',
          status: 'sent',
          created_at: '2026-05-07T14:14:02.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'second-inbound',
          conversation_id: 'conv-triage',
          external_id: 'zapi-second',
          direction: 'inbound',
          body: 'ok',
          sender_name: 'Kaio Fernandes',
          status: 'sent',
          created_at: '2026-05-07T14:14:02.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(false)
  })

  it('dedupes webhook echoes created after an outbound message edit', () => {
    const editedMessage = {
      id: 'msg-edited',
      conversation_id: 'conv-1',
      external_id: 'original-whatsapp-id',
      direction: 'outbound',
      body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* dfca',
      sender_name: 'AVANTI A / TI / TRIAGEM / SEM SQUAD',
      status: 'sent',
      created_at: '2026-04-16T13:40:00.000Z',
      edited_at: '2026-04-16T13:42:00.000Z',
      edited_by: 'user-1',
      original_body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* Novo Link ELEVAX',
      edit_count: 1,
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow
    const webhookEcho = {
      id: 'msg-echo',
      conversation_id: 'conv-1',
      external_id: 'new-webhook-id',
      direction: 'outbound',
      body: 'dfca',
      sender_name: null,
      status: 'sent',
      created_at: '2026-04-16T13:52:00.000Z',
      edited_at: null,
      edited_by: null,
      original_body: null,
      edit_count: 0,
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow

    expect(isLikelyEditedMessageEcho(editedMessage, webhookEcho)).toBe(true)
    expect(isSameRenderableMessage(editedMessage, webhookEcho)).toBe(true)
  })

  it('dedupes repeated failed outbound attempts with the same body in the same chat', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-failed-1',
          conversation_id: 'conv-1',
          external_id: null,
          direction: 'outbound',
          body: '*Bianca / Monkey:* Nao chega necessariamente a ser um problema, Kelly.',
          sender_name: 'Bianca / Monkey',
          status: 'failed',
          created_at: '2026-04-22T19:16:43.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-failed-2',
          conversation_id: 'conv-1',
          external_id: null,
          direction: 'outbound',
          body: '*Bianca / Monkey:* Nao chega necessariamente a ser um problema, Kelly.',
          sender_name: 'Bianca / Monkey',
          status: 'failed',
          created_at: '2026-04-22T19:17:38.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('dedupes a failed outbound attempt once the same message is later sent successfully', () => {
    const failedAttempt = {
      id: 'msg-failed',
      conversation_id: 'conv-1',
      external_id: null,
      direction: 'outbound',
      body: '*Rafael / Jaguar:*\nSobre as demandas:\n\nElas seguem em andamento, junto com as otimizações.',
      sender_name: 'Rafael / Jaguar',
      status: 'failed',
      created_at: '2026-04-22T19:41:07.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow
    const successfulRetry = {
      id: 'msg-sent',
      conversation_id: 'conv-1',
      external_id: 'ext-sent',
      direction: 'outbound',
      body: '*Rafael / Jaguar:*\nSobre as demandas:\n\nElas seguem em andamento, junto com as otimizações.',
      sender_name: 'Rafael / Jaguar',
      status: 'read',
      created_at: '2026-04-22T19:44:32.000Z',
      body_tsv: null,
      media_type: null,
      media_url: null,
    } satisfies MessageRow

    expect(isSameRenderableMessage(failedAttempt, successfulRetry)).toBe(true)
    expect(pickPreferredRenderableMessage(failedAttempt, successfulRetry)).toMatchObject({
      id: 'msg-sent',
      status: 'read',
      external_id: 'ext-sent',
    })
  })

  it('does not dedupe two real outbound messages with the same text sent close together', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-real-1',
          conversation_id: 'conv-1',
          external_id: 'ext-real-1',
          direction: 'outbound',
          body: '*Machado / Jaguar:* ok',
          sender_name: 'Machado / Jaguar',
          status: 'sent',
          created_at: '2026-04-28T22:26:00.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-real-2',
          conversation_id: 'conv-1',
          external_id: 'ext-real-2',
          direction: 'outbound',
          body: '*Machado / Jaguar:* ok',
          sender_name: 'Machado / Jaguar',
          status: 'delivered',
          created_at: '2026-04-28T22:26:40.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(false)
  })

  it('does not dedupe rich outbound messages from different conversations', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-financeiro',
          conversation_id: 'conv-financeiro',
          external_id: null,
          direction: 'outbound',
          body: 'Bom dia',
          sender_name: 'Maria Gabriela / Financeiro',
          status: 'sent',
          created_at: '2026-04-13T15:27:00.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-jaguar',
          conversation_id: 'conv-jaguar',
          external_id: null,
          direction: 'outbound',
          body: 'Bom dia',
          sender_name: 'Yuri Rosa / Jaguar',
          status: 'sent',
          created_at: '2026-04-13T15:27:03.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(false)
  })

  it('treats webhook echoes with tiny spacing differences as the same outbound message', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-rich',
          conversation_id: 'conv-1',
          external_id: 'ext-rich',
          direction: 'outbound',
          body: '*Maria Gabriela:*\nBom dia, pessoal! Tudo bem com vocês? \nPodemos encaminhar para vocês o link da shopee para acesso em novos dispositivos?',
          sender_name: 'Maria Gabriela',
          status: 'sent',
          created_at: '2026-04-09T12:49:18.145Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-weak',
          conversation_id: 'conv-1',
          external_id: null,
          direction: 'outbound',
          body: '*Maria Gabriela:*\nBom dia, pessoal! Tudo bem com vocês?\nPodemos encaminhar para vocês o link da shopee para acesso em novos dispositivos?',
          sender_name: null,
          status: 'sent',
          created_at: '2026-04-09T12:49:18.001Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('treats @todos and Todos outbound echoes as the same renderable message', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-route',
          conversation_id: 'conv-1',
          external_id: 'ext-route',
          direction: 'outbound',
          body: '*CodeHub / TI:* Todos, Digisac ON Qualquer duvida, bug ou sugestao, por favor, nos informe',
          sender_name: 'CodeHub / TI',
          status: 'sent',
          created_at: '2026-04-13T13:47:00.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-webhook',
          conversation_id: 'conv-1',
          external_id: 'ext-webhook',
          direction: 'outbound',
          body: '*CodeHub / TI:* @todos, Digisac ON Qualquer duvida, bug ou sugestao, por favor, nos informe',
          sender_name: null,
          status: 'sent',
          created_at: '2026-04-13T13:47:02.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('treats outbound webhook echoes as the same message when app and transport prefixes differ', () => {
    expect(
      isSameRenderableMessage(
        {
          id: 'msg-route',
          conversation_id: 'conv-1',
          external_id: 'ext-route',
          direction: 'outbound',
          body: '*Joacir Benini - Monkey / Monkey:* Boa tarde pessoal, tudo bem com voces??',
          sender_name: 'Joacir Benini - Monkey / Monkey',
          status: 'delivered',
          created_at: '2026-04-13T20:02:32.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        },
        {
          id: 'msg-webhook',
          conversation_id: 'conv-1',
          external_id: null,
          direction: 'outbound',
          body: '*Joacir Benini - Monkey:* Boa tarde pessoal, tudo bem com voces??',
          sender_name: null,
          status: 'sent',
          created_at: '2026-04-13T20:02:33.000Z',
          body_tsv: null,
          media_type: null,
          media_url: null,
        }
      )
    ).toBe(true)
  })

  it('resolves raw mention identifiers to display names', () => {
    expect(getMentionLookupKeys('5511999999999')).toContain('5511999999999@s.whatsapp.net')
    expect(
      resolveMentionDisplay('@115457898070138', {
        '115457898070138': 'E.Mendes',
      })
    ).toBe('@E.Mendes')
    expect(resolveMentionDisplay('@5511999999999')).toBe('@+55 (11) 99999-9999')
    expect(resolveMentionDisplay('@115457898070138')).toBe('@perfil 070138')
    expect(resolveMentionDisplay('@115457898070138', undefined, 'Yuri Monkey')).toBe('@perfil 070138')
  })

  it('keeps raw WhatsApp mention ids out of conversation previews', () => {
    expect(
      getConversationPreviewBody({
        body: '@94339711692876 @168839509704765 conferir cliente',
        direction: 'inbound',
        media_type: null,
      })
    ).toBe('@perfil 692876 @perfil 704765 conferir cliente')

    expect(
      getConversationPreviewBody({
        body: '@5511999999999, consegue olhar?',
        direction: 'outbound',
        media_type: null,
      })
    ).toBe('Voce: @+55 (11) 99999-9999, consegue olhar?')
  })

  it('builds a stable local calendar day key for message separators', () => {
    expect(getMessageCalendarDayKey('2026-04-10T01:30:00.000Z')).toBeTruthy()
    expect(getMessageCalendarDayKey('')).toBeNull()
  })

  it('formats message day labels with hoje, ontem and explicit dates', () => {
    const reference = new Date('2026-04-10T15:00:00-03:00')

    expect(formatMessageDayLabel('2026-04-10T09:30:00-03:00', reference)).toBe('Hoje')
    expect(formatMessageDayLabel('2026-04-09T23:30:00-03:00', reference)).toBe('Ontem')
    expect(formatMessageDayLabel('2026-04-07T12:00:00-03:00', reference)).toBe('07/04/2026')
  })
})
