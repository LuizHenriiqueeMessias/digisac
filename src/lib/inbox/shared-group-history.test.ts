import { describe, expect, it } from 'vitest'
import {
  filterSharedGroupMessagesForSquad,
  isMessageVisibleInSquad,
  mergeSharedGroupMessagePages,
} from './shared-group-history'

const message = (overrides: Partial<Parameters<typeof isMessageVisibleInSquad>[0]> & { id: string }) => ({
  id: overrides.id,
  conversation_id: overrides.conversation_id ?? null,
  body: overrides.body ?? 'Mensagem',
  direction: overrides.direction ?? 'inbound',
  external_id: overrides.external_id ?? null,
  sender_name: overrides.sender_name ?? null,
  created_at: overrides.created_at ?? '2026-04-09T09:00:00.000Z',
})

describe('shared group history visibility', () => {
  it('hides outbound messages that belong to another squad', () => {
    expect(
      isMessageVisibleInSquad(
        message({ id: 'msg-judah', direction: 'outbound', sender_name: 'Milena / Judá' }),
        'Black Panther'
      )
    ).toBe(false)

    expect(
      isMessageVisibleInSquad(
        message({ id: 'msg-judah', direction: 'outbound', sender_name: 'Milena / Judá' }),
        'Judá'
      )
    ).toBe(true)
  })

  it('uses the prefixed body when sender_name is unavailable', () => {
    expect(
      isMessageVisibleInSquad(
        message({ id: 'msg-body', direction: 'outbound', body: '*Milena / Judá:* Bom dia' }),
        'Black Panther'
      )
    ).toBe(false)
  })

  it('keeps legacy outbound messages without squad identity instead of hiding group history', () => {
    expect(
      isMessageVisibleInSquad(
        message({ id: 'legacy-copy', direction: 'outbound', body: '*Milena:* Bom dia', sender_name: null }),
        'Black Panther'
      )
    ).toBe(true)

    expect(
      isMessageVisibleInSquad(
        message({
          id: 'zapi-source',
          direction: 'outbound',
          body: '*Milena:* Bom dia',
          sender_name: null,
          external_id: 'msg-zapi-source',
        }),
        'Judá'
      )
    ).toBe(true)
  })

  it('filters outbound messages from other squads before displaying shared group history', () => {
    const filtered = filterSharedGroupMessagesForSquad(
      [
        message({ id: 'client-inbound', direction: 'inbound', sender_name: 'Cliente' }),
        message({ id: 'own-outbound', direction: 'outbound', sender_name: 'Yuri / Black Panther' }),
        message({ id: 'other-outbound', direction: 'outbound', sender_name: 'Milena / Juda' }),
        message({ id: 'legacy-outbound', direction: 'outbound', sender_name: 'Milena' }),
      ],
      'Black Panther'
    )

    expect(filtered.map((item) => item.id)).toEqual([
      'client-inbound',
      'own-outbound',
      'legacy-outbound',
    ])
  })

  it('does not confuse profile names that contain slash with the current squad name', () => {
    expect(
      isMessageVisibleInSquad(
        message({ id: 'codehub-profile', direction: 'outbound', sender_name: 'CodeHub / TI' }),
        'Jaguar'
      )
    ).toBe(false)

    expect(
      isMessageVisibleInSquad(
        message({ id: 'codehub-squad', direction: 'outbound', sender_name: 'CodeHub / TI' }),
        'CODEHUB / TI'
      )
    ).toBe(true)

    expect(
      isMessageVisibleInSquad(
        message({ id: 'codehub-jaguar', direction: 'outbound', sender_name: 'CodeHub / TI / Jaguar' }),
        'Jaguar'
      )
    ).toBe(true)
  })

  it('keeps inbound and outbound messages from every linked group conversation during merge', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'current-outbound',
          direction: 'outbound',
          sender_name: 'Yuri / Black Panther',
          created_at: '2026-04-09T09:02:00.000Z',
        }),
        message({
          id: 'wrong-current-outbound',
          direction: 'outbound',
          sender_name: 'Milena / Judá',
          created_at: '2026-04-09T09:03:00.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'sibling-inbound',
          direction: 'inbound',
          sender_name: 'Cliente',
          created_at: '2026-04-09T09:01:00.000Z',
        }),
        message({
          id: 'sibling-outbound',
          direction: 'outbound',
          sender_name: 'Milena / Judá',
          created_at: '2026-04-09T09:04:00.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual([
      'sibling-inbound',
      'current-outbound',
      'wrong-current-outbound',
      'sibling-outbound',
    ])
  })

  it('dedupes inbound group copies persisted in sibling conversations', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'source-inbound',
          conversation_id: 'conv-fox',
          direction: 'inbound',
          external_id: 'zapi-inbound-id',
          sender_name: 'Kaio Fernandes',
          body: '@all alguem pegou um mouse por engano?',
          created_at: '2026-05-07T14:14:02.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'sibling-copy',
          conversation_id: 'conv-triage',
          direction: 'inbound',
          external_id: null,
          sender_name: 'Kaio Fernandes',
          body: '@all alguem pegou um mouse por engano?',
          created_at: '2026-05-07T14:14:02.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual(['source-inbound'])
  })

  it('keeps repeated inbound messages when WhatsApp sends different ids', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'first-inbound',
          conversation_id: 'conv-fox',
          direction: 'inbound',
          external_id: 'zapi-first',
          sender_name: 'Kaio Fernandes',
          body: 'ok',
          created_at: '2026-05-07T14:14:02.000Z',
        }),
        message({
          id: 'second-inbound',
          conversation_id: 'conv-fox',
          direction: 'inbound',
          external_id: 'zapi-second',
          sender_name: 'Kaio Fernandes',
          body: 'ok',
          created_at: '2026-05-07T14:14:02.000Z',
        }),
      ],
      siblingMessages: [],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id).sort()).toEqual(['first-inbound', 'second-inbound'])
  })

  it('dedupes weak outbound webhook echoes against the persisted agent message', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'persisted-agent-message',
          direction: 'outbound',
          sender_name: 'Maria Gabriela / Financeiro',
          body: 'Boa tarde, Joao. Tudo bem?',
          created_at: '2026-04-13T15:27:20.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'weak-webhook-echo',
          direction: 'outbound',
          sender_name: null,
          body: 'Boa tarde, Joao. Tudo bem?',
          created_at: '2026-04-13T15:27:23.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual(['persisted-agent-message'])
  })

  it('dedupes weak outbound webhook echoes even when the transport prefix differs from the persisted sender name', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'persisted-agent-message',
          direction: 'outbound',
          external_id: 'msg-app-route',
          sender_name: 'Joacir Benini - Monkey / Monkey',
          body: '*Joacir Benini - Monkey / Monkey:* Boa tarde pessoal, tudo bem com voces??',
          created_at: '2026-04-13T20:02:32.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'weak-webhook-echo',
          direction: 'outbound',
          external_id: null,
          sender_name: null,
          body: '*Joacir Benini - Monkey:* Boa tarde pessoal, tudo bem com voces??',
          created_at: '2026-04-13T20:02:33.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual(['persisted-agent-message'])
  })

  it('keeps two rich outbound messages from different agents even when content is equal', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'maria-message',
          direction: 'outbound',
          sender_name: 'Maria Gabriela / Financeiro',
          body: 'Bom dia',
          created_at: '2026-04-13T15:27:20.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'yuri-message',
          direction: 'outbound',
          sender_name: 'Yuri Rosa / Black Panther',
          body: 'Bom dia',
          created_at: '2026-04-13T15:27:22.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual(['maria-message', 'yuri-message'])
  })

  it('dedupes the same rich outbound message copied into sibling group conversations', () => {
    const merged = mergeSharedGroupMessagePages({
      currentMessages: [
        message({
          id: 'crow-current',
          conversation_id: 'conv-crow',
          direction: 'outbound',
          sender_name: 'Alexandre / Crow',
          body: 'Segue a solicitacao de envio para o Full:',
          created_at: '2026-04-29T16:17:00.000Z',
        }),
      ],
      siblingMessages: [
        message({
          id: 'crow-sibling-copy',
          conversation_id: 'conv-black-panther',
          direction: 'outbound',
          sender_name: 'Alexandre / Crow',
          body: 'Segue a solicitacao de envio para o Full:',
          created_at: '2026-04-29T16:17:03.000Z',
        }),
      ],
      pageSize: 50,
    })

    expect(merged.map((item) => item.id)).toEqual(['crow-sibling-copy'])
  })
})
