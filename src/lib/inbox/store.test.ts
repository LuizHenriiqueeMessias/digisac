import { beforeEach, describe, expect, it } from 'vitest'
import { useInboxStore } from './store'
import { ASSIGNEE_FILTER_ALL, ASSIGNEE_FILTER_UNASSIGNED } from './assignee-filter'
import type { MessageRow } from '@/types/inbox'

function createMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: 'msg-1',
    conversation_id: 'conv-1',
    external_id: null,
    direction: 'outbound',
    body: 'Teste',
    body_tsv: null,
    sender_name: 'Agente',
    status: 'sent',
    created_at: '2026-04-01T12:00:00.000Z',
    media_type: null,
    media_url: null,
    ...overrides,
  }
}

describe('useInboxStore threadLocalMessages', () => {
  beforeEach(() => {
    useInboxStore.setState({
      activeConversationId: null,
      squadFilter: 'ALL',
      inboxScope: 'ALL',
      quickFilter: 'all',
      assigneeFilter: ASSIGNEE_FILTER_ALL,
      unreadMap: {},
      conversationStats: {
        totalOpen: 0,
        waiting: 0,
        averageWaitMinutes: null,
        busiestSquadName: null,
        nextWaitingConversationId: null,
      },
      threadLocalMessages: {},
    })
  })

  it('reconcilia mensagem otimista com a confirmada do realtime sem duplicar', () => {
    const optimistic = createMessage({
      id: 'temp-1',
      external_id: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:00.000Z',
    })
    const confirmed = createMessage({
      id: 'real-1',
      external_id: 'ext-1',
      status: 'sent',
      created_at: '2026-04-01T12:00:01.000Z',
    })

    useInboxStore.getState().addThreadLocalMessage('conv-1', optimistic)
    useInboxStore.getState().upsertThreadLocalMessage('conv-1', confirmed)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toEqual([
      expect.objectContaining({
        id: 'real-1',
        external_id: 'ext-1',
        status: 'sent',
      }),
    ])
  })

  it('mantem duas mensagens otimistas iguais quando o usuario envia repetido', () => {
    const firstOptimistic = createMessage({
      id: 'temp-1',
      external_id: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:00.000Z',
    })
    const secondOptimistic = createMessage({
      id: 'temp-2',
      external_id: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:03.000Z',
    })

    useInboxStore.getState().addThreadLocalMessage('conv-1', firstOptimistic)
    useInboxStore.getState().addThreadLocalMessage('conv-1', secondOptimistic)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toHaveLength(2)
  })

  it('mantem imagens otimistas diferentes no mesmo envio', () => {
    const firstOptimistic = createMessage({
      id: 'temp-image-1',
      body: '',
      external_id: null,
      media_type: 'image',
      media_url: 'blob:http://localhost/image-1',
      sender_name: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:00.000Z',
    })
    const secondOptimistic = createMessage({
      id: 'temp-image-2',
      body: '',
      external_id: null,
      media_type: 'image',
      media_url: 'blob:http://localhost/image-2',
      sender_name: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:01.000Z',
    })

    useInboxStore.getState().upsertThreadLocalMessage('conv-1', firstOptimistic)
    useInboxStore.getState().upsertThreadLocalMessage('conv-1', secondOptimistic)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toEqual([
      expect.objectContaining({ id: 'temp-image-1', media_url: 'blob:http://localhost/image-1' }),
      expect.objectContaining({ id: 'temp-image-2', media_url: 'blob:http://localhost/image-2' }),
    ])
  })

  it('substitui o temp pelo real mesmo se o realtime chegar antes do POST confirmar', () => {
    const optimistic = createMessage({
      id: 'temp-1',
      external_id: null,
      status: 'pending',
      created_at: '2026-04-01T12:00:00.000Z',
    })
    const confirmed = createMessage({
      id: 'real-1',
      external_id: 'ext-1',
      status: 'sent',
      created_at: '2026-04-01T12:00:01.000Z',
    })

    useInboxStore.getState().addThreadLocalMessage('conv-1', optimistic)
    useInboxStore.getState().upsertThreadLocalMessage('conv-1', confirmed)
    useInboxStore.getState().replaceThreadLocalMessage('conv-1', optimistic.id, confirmed)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toHaveLength(1)
    expect(useInboxStore.getState().threadLocalMessages['conv-1'][0]).toEqual(
      expect.objectContaining({
        id: 'real-1',
        external_id: 'ext-1',
        status: 'sent',
      })
    )
  })

  it('reconcilia @todos otimista com Todos confirmado sem duplicar', () => {
    const optimistic = createMessage({
      id: 'temp-todos',
      external_id: null,
      status: 'pending',
      body: '@todos, Digisac ON',
      sender_name: null,
      created_at: '2026-04-13T13:47:00.000Z',
    })
    const confirmed = createMessage({
      id: 'real-todos',
      external_id: 'ext-todos',
      status: 'sent',
      body: 'Todos, Digisac ON',
      sender_name: 'CodeHub / TI',
      created_at: '2026-04-13T13:47:02.000Z',
    })

    useInboxStore.getState().addThreadLocalMessage('conv-1', optimistic)
    useInboxStore.getState().upsertThreadLocalMessage('conv-1', confirmed)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toHaveLength(1)
    expect(useInboxStore.getState().threadLocalMessages['conv-1'][0]).toEqual(
      expect.objectContaining({
        id: 'real-todos',
        external_id: 'ext-todos',
        body: 'Todos, Digisac ON',
      })
    )
  })

  it('reconcilia eco de edicao outbound sem criar nova mensagem local', () => {
    const edited = createMessage({
      id: 'msg-edited',
      external_id: 'original-whatsapp-id',
      body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* dfca',
      sender_name: 'AVANTI A / TI / TRIAGEM / SEM SQUAD',
      created_at: '2026-04-16T13:40:00.000Z',
      edited_at: '2026-04-16T13:42:00.000Z',
      edited_by: 'user-1',
      original_body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* Novo Link ELEVAX',
      edit_count: 1,
    })
    const webhookEcho = createMessage({
      id: 'msg-echo',
      external_id: 'new-webhook-id',
      body: 'dfca',
      sender_name: null,
      created_at: '2026-04-16T13:52:00.000Z',
      edited_at: null,
      edited_by: null,
      original_body: null,
      edit_count: 0,
    })

    useInboxStore.getState().upsertThreadLocalMessage('conv-1', edited)
    useInboxStore.getState().upsertThreadLocalMessage('conv-1', webhookEcho)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toHaveLength(1)
    expect(useInboxStore.getState().threadLocalMessages['conv-1'][0]).toEqual(
      expect.objectContaining({
        id: 'msg-edited',
        body: '*AVANTI A / TI / TRIAGEM / SEM SQUAD:* dfca',
        edited_at: '2026-04-16T13:42:00.000Z',
      })
    )
  })

  it('ignora upsert repetido da mesma mensagem confirmada sem recriar o estado', () => {
    const confirmed = createMessage({
      id: 'real-1',
      external_id: 'ext-1',
      status: 'sent',
      created_at: '2026-04-01T12:00:01.000Z',
    })

    useInboxStore.getState().upsertThreadLocalMessage('conv-1', confirmed)
    const previousMessages = useInboxStore.getState().threadLocalMessages['conv-1']

    useInboxStore.getState().upsertThreadLocalMessage('conv-1', confirmed)

    expect(useInboxStore.getState().threadLocalMessages['conv-1']).toBe(previousMessages)
  })
})

describe('useInboxStore assigneeFilter', () => {
  beforeEach(() => {
    useInboxStore.getState().resetSessionState()
  })

  it('guarda o responsavel selecionado para filtrar a inbox', () => {
    useInboxStore.getState().setAssigneeFilter('user-bianca')

    expect(useInboxStore.getState().assigneeFilter).toBe('user-bianca')
  })

  it('limpa o filtro de responsavel ao resetar a sessao', () => {
    useInboxStore.getState().setAssigneeFilter(ASSIGNEE_FILTER_UNASSIGNED)
    useInboxStore.getState().resetSessionState()

    expect(useInboxStore.getState().assigneeFilter).toBe(ASSIGNEE_FILTER_ALL)
  })
})
