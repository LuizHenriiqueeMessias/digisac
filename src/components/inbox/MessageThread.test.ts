import { describe, expect, it } from 'vitest'
import {
  flattenMessagePagesForDisplay,
  findQuotedMessageTargetId,
  getMessageAuthorKey,
  getParticipantAvatarSyncKey,
  getThreadResizeCompensationMode,
  mergeLatestMessagePageIntoInfiniteData,
  mergeVisibleMessages,
  orderParticipantsForAvatarRefresh,
  resolveParticipantAvatarUrl,
  resolveQuotedReplySenderNameFromHistory,
} from './MessageThread'
import type { MessageRow } from '@/types/inbox'
import type { InfiniteData } from '@tanstack/react-query'

function makeMessage(overrides: Partial<MessageRow>): MessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: 'ext-1',
    direction: 'outbound',
    body: 'Opa',
    sender_name: null,
    status: 'sent',
    created_at: '2026-04-17T14:17:00Z',
    body_tsv: null,
    media_type: null,
    media_url: null,
    ...overrides,
  }
}

describe('getMessageAuthorKey', () => {
  it('keeps outbound messages from different attendants separated', () => {
    expect(getMessageAuthorKey(makeMessage({ sender_name: 'Rafael / Jaguar' }))).not.toBe(
      getMessageAuthorKey(makeMessage({ sender_name: 'Machado' }))
    )
  })

  it('uses the outbound body prefix when the persisted sender is generic', () => {
    expect(
      getMessageAuthorKey(
        makeMessage({
          sender_name: 'Suporte Elevate',
          body: '*Machado:* Opa',
        })
      )
    ).toBe('outbound:machado')
  })
})

describe('resolveParticipantAvatarUrl', () => {
  it('returns the exact avatar when sender name matches exactly', () => {
    expect(resolveParticipantAvatarUrl('Yuri', { yuri: 'https://cdn.test/yuri.png' })).toBe(
      'https://cdn.test/yuri.png'
    )
  })

  it('returns null when a short sender name could match multiple participants', () => {
    expect(
      resolveParticipantAvatarUrl('Yuri', {
        'yuri comercial': 'https://cdn.test/yuri-comercial.png',
        'yuri atendimento': 'https://cdn.test/yuri-atendimento.png',
      })
    ).toBeNull()
  })

  it('keeps a unique strong match when only one candidate fits', () => {
    expect(
      resolveParticipantAvatarUrl('Yuri Comercial', {
        'yuri comercial saint germain': 'https://cdn.test/yuri-comercial.png',
        maria: 'https://cdn.test/maria.png',
      })
    ).toBe('https://cdn.test/yuri-comercial.png')
  })
})

describe('getParticipantAvatarSyncKey', () => {
  it('scopes participant avatar sync by support account to avoid cross-account collisions', () => {
    expect(getParticipantAvatarSyncKey('5511999999999', 'account-elevax')).toBe(
      'participant:account-elevax:5511999999999'
    )
    expect(getParticipantAvatarSyncKey('5511999999999', null)).toBe(
      'participant:default:5511999999999'
    )
  })
})

describe('orderParticipantsForAvatarRefresh', () => {
  it('prioritizes participants that match the visible sender phone', () => {
    const ordered = orderParticipantsForAvatarRefresh(
      [
        { phone: '5511988888888', name: 'Marina', avatarUrl: null, aliases: ['Marina'] },
        { phone: '5511999999999', name: 'Bruna', avatarUrl: null, aliases: ['Bruna'] },
      ],
      [
        makeMessage({
          direction: 'inbound',
          sender_phone: '5511999999999',
          sender_name: 'Bruna',
        }),
      ]
    )

    expect(ordered[0]?.phone).toBe('5511999999999')
  })

  it('prioritizes participants that best match the visible sender name when phone is absent', () => {
    const ordered = orderParticipantsForAvatarRefresh(
      [
        { phone: '5511988888888', name: 'Marina', avatarUrl: null, aliases: ['Marina Rocha'] },
        { phone: '5511999999999', name: 'Joao Miguel', avatarUrl: null, aliases: ['Joao Miguel'] },
        { phone: '5511977777777', name: 'Bruna', avatarUrl: null, aliases: ['Bruna Lima'] },
      ],
      [
        makeMessage({
          direction: 'inbound',
          sender_phone: null,
          sender_name: 'Bruna',
        }),
      ]
    )

    expect(ordered[0]?.name).toBe('Bruna')
  })
})

describe('resolveQuotedReplySenderNameFromHistory', () => {
  it('recovers the inbound sender name for quote-only replies from earlier thread history', () => {
    const quotedMessage = makeMessage({
      id: 'msg-yuri',
      direction: 'inbound',
      body: 'Eu sou o Yuri da sg',
      sender_name: 'Yuri',
    })
    const replyMessage = makeMessage({
      id: 'msg-joao',
      direction: 'outbound',
      body: '*Joao Miguel:*\n> Eu sou o Yuri da sg\n\nman',
      sender_name: 'Joao Miguel',
    })

    expect(
      resolveQuotedReplySenderNameFromHistory(replyMessage, 1, [quotedMessage, replyMessage], 'Contato')
    ).toBe('Yuri')
  })

  it('shows Voce when the quote-only reply matches a previous outbound message', () => {
    const quotedMessage = makeMessage({
      id: 'msg-outbound',
      direction: 'outbound',
      body: '*Guilherme Elevate:* Pode comprar um dominio?',
      sender_name: 'Guilherme Elevate',
    })
    const replyMessage = makeMessage({
      id: 'msg-reply',
      direction: 'outbound',
      body: '*Guilherme Elevate:*\n> Pode comprar um dominio?\n\nAham, pega aqueles baratinho ne',
      sender_name: 'Guilherme Elevate',
    })

    expect(
      resolveQuotedReplySenderNameFromHistory(replyMessage, 1, [quotedMessage, replyMessage], 'Contato')
    ).toBe('Voce')
  })
})

describe('findQuotedMessageTargetId', () => {
  it('finds the original message for an explicit quoted reply', () => {
    const originalMessage = makeMessage({
      id: 'msg-original',
      direction: 'inbound',
      body: 'Podemos seguir com a campanha',
      sender_name: 'Cliente',
    })
    const replyMessage = makeMessage({
      id: 'msg-reply',
      direction: 'outbound',
      body: '*Maria:*\n*Respondendo a Cliente:*\n> Podemos seguir com a campanha\n\nPerfeito, vamos seguir.',
      sender_name: 'Maria',
    })

    expect(
      findQuotedMessageTargetId(replyMessage, 1, [originalMessage, replyMessage], 'Contato')
    ).toBe('msg-original')
  })

  it('does not jump to messages after the reply', () => {
    const replyMessage = makeMessage({
      id: 'msg-reply',
      direction: 'outbound',
      body: '*Maria:*\n*Respondendo a Cliente:*\n> Mensagem futura\n\nok',
      sender_name: 'Maria',
    })
    const futureMessage = makeMessage({
      id: 'msg-future',
      direction: 'inbound',
      body: 'Mensagem futura',
      sender_name: 'Cliente',
      created_at: '2026-04-17T14:18:00Z',
    })

    expect(
      findQuotedMessageTargetId(replyMessage, 0, [replyMessage, futureMessage], 'Contato')
    ).toBeNull()
  })
})

describe('mergeVisibleMessages', () => {
  it('keeps only the successful retry when a failed outbound attempt is followed by the same sent message', () => {
    const failedAttempt = makeMessage({
      id: 'msg-failed',
      external_id: null,
      direction: 'outbound',
      sender_name: 'Rafael / Jaguar',
      status: 'failed',
      created_at: '2026-04-22T19:41:07Z',
      body: '*Rafael / Jaguar:*\nSobre as demandas:\n\nElas seguem em andamento, junto com as otimizações.',
    })
    const successfulRetry = makeMessage({
      id: 'msg-sent',
      external_id: 'ext-sent',
      direction: 'outbound',
      sender_name: 'Rafael / Jaguar',
      status: 'read',
      created_at: '2026-04-22T19:44:32Z',
      body: '*Rafael / Jaguar:*\nSobre as demandas:\n\nElas seguem em andamento, junto com as otimizações.',
    })

    expect(mergeVisibleMessages([failedAttempt, successfulRetry], [])).toEqual([
      expect.objectContaining({
        id: 'msg-sent',
        status: 'read',
        external_id: 'ext-sent',
      }),
    ])
  })

  it('keeps both real outbound messages when the same text is sent twice in sequence', () => {
    const firstMessage = makeMessage({
      id: 'msg-1',
      external_id: 'ext-1',
      direction: 'outbound',
      sender_name: 'Machado / Jaguar',
      status: 'sent',
      created_at: '2026-04-28T22:26:00Z',
      body: '*Machado / Jaguar:* ok',
    })
    const secondMessage = makeMessage({
      id: 'msg-2',
      external_id: 'ext-2',
      direction: 'outbound',
      sender_name: 'Machado / Jaguar',
      status: 'delivered',
      created_at: '2026-04-28T22:26:40Z',
      body: '*Machado / Jaguar:* ok',
    })

    expect(mergeVisibleMessages([firstMessage, secondMessage], []).map((message) => message.id)).toEqual([
      'msg-1',
      'msg-2',
    ])
  })
})

describe('flattenMessagePagesForDisplay', () => {
  it('renders older infinite-query pages before the latest page', () => {
    const latestPage = [
      makeMessage({ id: 'msg-3', created_at: '2026-04-17T14:03:00Z' }),
      makeMessage({ id: 'msg-4', created_at: '2026-04-17T14:04:00Z' }),
    ]
    const olderPage = [
      makeMessage({ id: 'msg-1', created_at: '2026-04-17T14:01:00Z' }),
      makeMessage({ id: 'msg-2', created_at: '2026-04-17T14:02:00Z' }),
    ]

    expect(flattenMessagePagesForDisplay([latestPage, olderPage]).map((message) => message.id)).toEqual([
      'msg-1',
      'msg-2',
      'msg-3',
      'msg-4',
    ])
  })
})

describe('mergeLatestMessagePageIntoInfiniteData', () => {
  it('keeps cached latest-page messages when a realtime resync returns a temporarily incomplete page', () => {
    const current = {
      pages: [[
        makeMessage({ id: 'msg-3', external_id: 'ext-3', created_at: '2026-04-17T14:03:00Z', body: 'terceira' }),
        makeMessage({ id: 'msg-4', external_id: 'ext-4', created_at: '2026-04-17T14:04:00Z', body: 'quarta' }),
      ], [
        makeMessage({ id: 'msg-1', external_id: 'ext-1', created_at: '2026-04-17T14:01:00Z', body: 'primeira' }),
        makeMessage({ id: 'msg-2', external_id: 'ext-2', created_at: '2026-04-17T14:02:00Z', body: 'segunda' }),
      ]],
      pageParams: [null, '2026-04-17T14:03:00Z'],
    } satisfies InfiniteData<MessageRow[], string | null>

    const latestPage = [
      makeMessage({ id: 'msg-4', external_id: 'ext-4', created_at: '2026-04-17T14:04:00Z', body: 'quarta' }),
    ]

    const merged = mergeLatestMessagePageIntoInfiniteData(current, latestPage)

    expect(merged.pages[0].map((message) => message.id)).toEqual(['msg-3', 'msg-4'])
    expect(merged.pages[1].map((message) => message.id)).toEqual(['msg-1', 'msg-2'])
  })
})

describe('getThreadResizeCompensationMode', () => {
  const anchor = {
    messageId: 'msg-20',
    topOffset: 18,
    messageCount: 20,
    lastMessageId: 'msg-20',
  }

  it('sticks to the bottom when the same message set resizes near the latest message', () => {
    expect(
      getThreadResizeCompensationMode(anchor, 20, 'msg-20', true, true, false)
    ).toBe('stick-bottom')
  })

  it('preserves the current anchor when only the rendered heights changed mid-thread', () => {
    expect(
      getThreadResizeCompensationMode(anchor, 20, 'msg-20', false, false, false)
    ).toBe('preserve-anchor')
  })

  it('ignores resize compensation when the visible message set changed', () => {
    expect(
      getThreadResizeCompensationMode(anchor, 21, 'msg-21', false, false, false)
    ).toBe('none')
  })

  it('ignores resize compensation while older pages are still being prepended', () => {
    expect(
      getThreadResizeCompensationMode(anchor, 20, 'msg-20', false, false, true)
    ).toBe('none')
  })
})
