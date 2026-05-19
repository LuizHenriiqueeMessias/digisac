import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZApiMessagePayload } from '../types/zapi.js'

const mockFrom = vi.fn()
const mockFetchZapiWithClientTokenFallback = vi.fn()
const mockRecordIntegrationAuditEvent = vi.fn()
const mockEnsureMondayRealtimeCompletionWebhook = vi.fn()

vi.mock('../lib/supabase.js', () => ({
  supabaseAdmin: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}))

vi.mock('../lib/zapiAccounts.js', async () => {
  const actual = await vi.importActual<typeof import('../lib/zapiAccounts.js')>(
    '../lib/zapiAccounts.js'
  )
  return {
    ...actual,
    fetchZapiWithClientTokenFallback: (...args: unknown[]) =>
      mockFetchZapiWithClientTokenFallback(...args),
  }
})

vi.mock('./integrationAudit.js', () => ({
  recordIntegrationAuditEvent: (...args: unknown[]) =>
    mockRecordIntegrationAuditEvent(...args),
}))

vi.mock('./mondayOverdueAlerts.js', () => ({
  ensureMondayRealtimeCompletionWebhook: (...args: unknown[]) =>
    mockEnsureMondayRealtimeCompletionWebhook(...args),
}))

function makePayload(
  overrides: Partial<ZApiMessagePayload> = {}
): ZApiMessagePayload {
  return {
    instanceId: 'inst-1',
    messageId: 'msg-1',
    phone: '120363123456@g.us',
    connectedPhone: '5511999999999',
    senderName: 'Igor Elevate',
    fromMe: false,
    isGroup: true,
    type: 'ReceivedCallback',
    text: { message: '' },
    momment: 1777380000000,
    status: 'RECEIVED',
    chatName: 'Crow - Elevate',
    groupName: 'Crow - Elevate',
    broadcast: false,
    isEdit: false,
    isStatusReply: false,
    waitingMessage: false,
    ...overrides,
  }
}

function createAuditEventsQuery(data: unknown[] = []) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data, error: null }),
  }

  return query
}

function createSupervisorBoard() {
  return {
    id: '18410906070',
    name: 'Alexandre - Crow',
    columns: [
      { id: 'descricao', title: 'Descrição', type: 'long_text' },
      { id: 'prazo', title: 'Prazo', type: 'date' },
      { id: 'nivel', title: 'Nível', type: 'status' },
      { id: 'origem', title: 'Origem', type: 'status' },
    ],
    groups: [
      { id: 'nivel_4', title: 'Resposta Imediata (Nível 4)' },
      { id: 'nivel_3', title: 'Com prazo externo (Nível 3)' },
      { id: 'nivel_2', title: 'Ciclo da semana (Nível 2)' },
      { id: 'nivel_1', title: 'Planejamento (Nível 1)' },
    ],
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()

  process.env.ENABLE_MONDAY_DEMAND_COMMAND = 'true'
  delete process.env.MONDAY_API_TOKEN
  delete process.env.MONDAY_BOARD_IDS
  delete process.env.MONDAY_WORKSPACE_IDS
  delete process.env.MONDAY_COMMAND_GROUPS
  delete process.env.MONDAY_COMMAND_GROUP_PHONES
  delete process.env.MONDAY_CLIENT_BOARD_ALIASES
  delete process.env.MONDAY_ACCOUNT_URL
  delete process.env.MONDAY_BASE_URL
  delete process.env.MONDAY_TARGET_GROUP_TITLES
  delete process.env.MONDAY_TARGET_GROUP_TITLES_LEVEL_1
  delete process.env.MONDAY_TARGET_GROUP_TITLES_LEVEL_2
  delete process.env.MONDAY_TARGET_GROUP_TITLES_LEVEL_3
  delete process.env.MONDAY_TARGET_GROUP_TITLES_LEVEL_4

  mockFrom.mockImplementation(() => createAuditEventsQuery())
  mockFetchZapiWithClientTokenFallback.mockResolvedValue({
    ok: true,
    status: 200,
  })
  mockRecordIntegrationAuditEvent.mockResolvedValue(true)
  mockEnsureMondayRealtimeCompletionWebhook.mockResolvedValue({
    status: 'created',
    webhookId: 'wh-1',
    url: 'https://api.elevax.test/webhook/monday',
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('monday demand command parser', () => {
  it('extracts the command body only after the /monday command', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.extractMondayCommandBody(
        ['*Lucas Rosa:*', '/monday', 'Cliente: Petala'].join('\n')
      )
    ).toBe('Cliente: Petala')

    expect(
      mondayDemandCommandInternals.extractMondayCommandBody(
        ['Cliente: Petala', 'Tarefa: Banner'].join('\n')
      )
    ).toBeNull()
  })

  it('returns a clear invalid state when only the slash command is sent', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.parseMondayDemandCommand('/monday')
    ).toEqual({
      status: 'invalid',
      reason: 'Voce enviou so o gatilho do comando, mas faltou preencher os campos.',
    })
  })

  it('parses the expected command and requires pessoa plus nível', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )
    const result = mondayDemandCommandInternals.parseMondayDemandCommand(
      [
        '/monday',
        'Cliente: Dilla moda',
        'Tarefa: ola dilla',
        'Descrição: sla man',
        'com segunda linha',
        'Prazo: 30/04',
        'Pessoa: Alexandre',
        'Nível: 3',
      ].join('\n'),
      new Date('2026-04-28T12:00:00.000Z')
    )

    expect(result).toEqual({
      status: 'valid',
      command: {
        client: 'Dilla moda',
        task: 'ola dilla',
        description: 'sla man\ncom segunda linha',
        dueDate: '2026-04-30',
        personName: 'Alexandre',
        level: 3,
      },
    })
  })

  it('rejects aliases and the old label-only format', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.parseMondayDemandCommand(
        [
          '/demanda',
          'Cliente: Petala',
          'Tarefa: Ajustar Mercado Livre',
          'Descrição: Criar banner',
          'Prazo: 30/04',
          'Pessoa: Alexandre',
          'Nível: 1',
        ].join('\n')
      )
    ).toEqual({
      status: 'not-command',
    })

    expect(
      mondayDemandCommandInternals.parseMondayDemandCommand(
        [
          'Cliente: Petala',
          'Tarefa: Ajustar Mercado Livre',
          'Descrição: Criar banner',
          'Prazo: 30/04',
          'Pessoa: Alexandre',
          'Nível: 1',
        ].join('\n')
      )
    ).toEqual({
      status: 'not-command',
    })
  })

  it('rejects invalid person and invalid level with clear errors', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.parseMondayDemandCommand(
        [
          '/monday',
          'Cliente: Petala',
          'Tarefa: Ajustar Mercado Livre',
          'Descrição: Criar banner',
          'Prazo: 30/04',
          'Pessoa: Fulano',
          'Nível: 1',
        ].join('\n')
      )
    ).toEqual({
      status: 'invalid',
      reason:
        'Pessoa invalida. Use um destes nomes: Guilherme, Joacir, Thiago, Eduarda, Ezequiel, Lucas Munhoz, Kaio, Alexandre, Lorrane, Murilo, Vinicius, William.',
    })

    expect(
      mondayDemandCommandInternals.parseMondayDemandCommand(
        [
          '/monday',
          'Cliente: Petala',
          'Tarefa: Ajustar Mercado Livre',
          'Descrição: Criar banner',
          'Prazo: 30/04',
          'Pessoa: Alexandre',
          'Nível: 9',
        ].join('\n')
      )
    ).toEqual({
      status: 'invalid',
      reason: 'Nível inválido. Use 1, 2, 3 ou 4.',
    })
  })

  it('resolves the requester from the sender prefix before falling back to the payload sender', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.resolveMondayDemandOrigin(
        makePayload({
          senderName: 'Igor Elevate',
          groupName: 'Black Panther',
          chatName: 'Black Panther',
        }),
        ['*Lucas Rosa:*', '/monday', 'Cliente: Petala'].join('\n'),
        'Black Panther',
        '120363123456-group'
      )
    ).toMatchObject({
      requesterName: 'Lucas Rosa',
      groupName: 'Black Panther',
      groupPhone: '120363123456-group',
    })
  })

  it('builds a success reply with pessoa, nível and squad', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.buildMondaySuccessReply({
        client: 'Dilla moda',
        task: 'ola dilla',
        dueDate: '2026-04-30',
        personName: 'Alexandre',
        level: 3,
        squadName: 'Crow',
        boardName: 'Alexandre - Crow',
        boardId: '18410906070',
        itemId: 'item-1',
      })
    ).toBe(
      [
        '✅ Demanda enviada para o Monday com sucesso.',
        'Cliente: *Dilla moda*',
        'Tarefa: ola dilla',
        'Pessoa: Alexandre',
        'Nível: Nível 3',
        'Squad: Crow',
        'Prazo: 30/04/2026',
        'Quadro: Alexandre - Crow',
        'Item: item-1',
      ].join('\n')
    )
  })

  // ===== "Quadro do cliente" optional field =====

  describe('extractMondayClientBoardId', () => {
    it('returns null when the value is empty', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('')).toBeNull()
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('   ')).toBeNull()
      expect(mondayDemandCommandInternals.extractMondayClientBoardId(null)).toBeNull()
      expect(mondayDemandCommandInternals.extractMondayClientBoardId(undefined)).toBeNull()
    })

    it('extracts a board id from a canonical Monday board URL', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(
        mondayDemandCommandInternals.extractMondayClientBoardId(
          'https://nhubecom.monday.com/boards/18395320977'
        )
      ).toBe('18395320977')
    })

    it('extracts a board id from a URL with /views/ path suffix', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(
        mondayDemandCommandInternals.extractMondayClientBoardId(
          'https://nhubecom.monday.com/boards/18395320977/views/12345'
        )
      ).toBe('18395320977')
    })

    it('accepts a bare numeric board id (≥6 digits)', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('18395320977')).toBe('18395320977')
    })

    it('rejects short numeric strings (likely dates or random numbers)', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('12345')).toBeNull()
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('1404')).toBeNull()
    })

    it('rejects malformed strings that are not URLs and not pure numbers', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('quadro do cliente')).toBeNull()
      expect(mondayDemandCommandInternals.extractMondayClientBoardId('https://example.com/x')).toBeNull()
    })
  })

  describe('parser with optional Quadro do cliente field', () => {
    const validBody = [
      '/monday',
      'Cliente: Afeto Self Care (Shopee)',
      'Tarefa: Solicitação de marca em alguma categoria negada.',
      'Descrição: Conferir o que houve para ser negado novamente.',
      'Prazo: 14/05',
      'Pessoa: Alexandre',
      'Nível: 2',
    ].join('\n')

    it('parses without the Quadro field and returns no clientBoardId', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const parsed = mondayDemandCommandInternals.parseMondayDemandCommand(validBody, new Date('2026-05-14T12:00:00Z'))
      expect(parsed.status).toBe('valid')
      if (parsed.status === 'valid') {
        expect(parsed.command.clientBoardId).toBeUndefined()
      }
    })

    it('parses Quadro do cliente as a URL and exposes clientBoardId', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const body = validBody.replace(
        'Prazo:',
        'Quadro do cliente: https://nhubecom.monday.com/boards/18395320977\nPrazo:'
      )
      const parsed = mondayDemandCommandInternals.parseMondayDemandCommand(body, new Date('2026-05-14T12:00:00Z'))
      expect(parsed.status).toBe('valid')
      if (parsed.status === 'valid') {
        expect(parsed.command.clientBoardId).toBe('18395320977')
      }
    })

    it('accepts "Quadro:" as a shorthand alias for the same field', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const body = validBody.replace(
        'Prazo:',
        'Quadro: https://nhubecom.monday.com/boards/18395320977\nPrazo:'
      )
      const parsed = mondayDemandCommandInternals.parseMondayDemandCommand(body, new Date('2026-05-14T12:00:00Z'))
      expect(parsed.status).toBe('valid')
      if (parsed.status === 'valid') {
        expect(parsed.command.clientBoardId).toBe('18395320977')
      }
    })

    it('rejects an invalid Quadro do cliente value with a helpful message', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const body = validBody.replace(
        'Prazo:',
        'Quadro do cliente: nao-eh-uma-url\nPrazo:'
      )
      const parsed = mondayDemandCommandInternals.parseMondayDemandCommand(body, new Date('2026-05-14T12:00:00Z'))
      expect(parsed.status).toBe('invalid')
      if (parsed.status === 'invalid') {
        expect(parsed.reason).toMatch(/Quadro do cliente/)
      }
    })

    it('does NOT make Quadro do cliente required (it is opt-in)', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      // Body that omits Quadro entirely is valid — confirms the feature
      // never blocks the standard /monday flow.
      const parsed = mondayDemandCommandInternals.parseMondayDemandCommand(validBody, new Date('2026-05-14T12:00:00Z'))
      expect(parsed.status).toBe('valid')
    })
  })

  describe('findTarefasRecebidasGroup', () => {
    it('matches a group titled exactly "Tarefas recebidas" (case insensitive)', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const result = mondayDemandCommandInternals.findTarefasRecebidasGroup({
        id: 'b1',
        name: 'Cliente X',
        columns: [],
        groups: [
          { id: 'g_other', title: 'Concluídas' },
          { id: 'g_recebidas', title: 'Tarefas recebidas' },
        ],
      })
      expect(result?.id).toBe('g_recebidas')
    })

    it('accepts variants like "tarefas recebidas / urgentes"', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const result = mondayDemandCommandInternals.findTarefasRecebidasGroup({
        id: 'b1',
        name: 'Cliente Y',
        columns: [],
        groups: [
          { id: 'g_recebidas', title: 'Tarefas recebidas / Urgentes' },
        ],
      })
      expect(result?.id).toBe('g_recebidas')
    })

    it('returns null when no matching group exists', async () => {
      const { mondayDemandCommandInternals } = await import('./mondayDemandCommand.js')
      const result = mondayDemandCommandInternals.findTarefasRecebidasGroup({
        id: 'b1',
        name: 'Cliente Z',
        columns: [],
        groups: [
          { id: 'g_other', title: 'Backlog' },
          { id: 'g_concluidas', title: 'Concluídas' },
        ],
      })
      expect(result).toBeNull()
    })
  })
})

describe('monday demand command scope', () => {
  it('allows official account groups and the TikTok Fox command group', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )
    const payload = makePayload()

    expect(
      mondayDemandCommandInternals.isCommandGroupAllowed({
        accountSlug: 'elevax',
        groupName: 'Crow - Elevate',
        groupPhone: '120363123456-group',
        payload,
      })
    ).toBe(true)

    expect(
      mondayDemandCommandInternals.isCommandGroupAllowed({
        accountSlug: 'tiktok',
        groupName: 'Crow - Elevate',
        groupPhone: '120363123456-group',
        payload,
      })
    ).toBe(false)

    expect(
      mondayDemandCommandInternals.isCommandGroupAllowed({
        accountSlug: 'tiktok',
        groupName: 'FOX - TTS PRO TEAM',
        groupPhone: '120363408839756401-group',
        payload: makePayload({
          chatName: 'FOX - TTS PRO TEAM',
          groupName: 'FOX - TTS PRO TEAM',
        }),
      })
    ).toBe(true)

    expect(
      mondayDemandCommandInternals.isCommandGroupAllowed({
        accountSlug: 'tiktok',
        groupName: 'Black Panther',
        groupPhone: '120363111111111111-group',
        payload: makePayload({
          chatName: 'Black Panther',
          groupName: 'Black Panther',
        }),
      })
    ).toBe(false)
  })

  it('maps people to the correct supervisor board route', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('Alexandre')
    ).toMatchObject({
      squadName: 'Crow',
      personName: 'Alexandre',
      boardId: '18410906070',
    })

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('Lucas')
    ).toMatchObject({
      squadName: 'Jaguar',
      personName: 'Lucas Munhoz',
      boardId: '18410903724',
    })

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('Lorrane')
    ).toMatchObject({
      squadName: 'Fox',
      personName: 'Lorrane',
      boardId: '18411845833',
    })

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('Murilo')
    ).toMatchObject({
      squadName: 'Fox',
      personName: 'Murilo',
      boardId: '18411845776',
    })

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('Vini')
    ).toMatchObject({
      squadName: 'Fox',
      personName: 'Vinicius',
      boardId: '18411845894',
    })

    expect(
      mondayDemandCommandInternals.findResponsibleBoardRoute('William')
    ).toMatchObject({
      squadName: 'Fox',
      personName: 'William',
      boardId: '18411519953',
    })
  })

  it('finds the target group by nível and honors explicit overrides', async () => {
    const { mondayDemandCommandInternals } = await import(
      './mondayDemandCommand.js'
    )
    const board = createSupervisorBoard()

    expect(mondayDemandCommandInternals.findTargetGroupId(board, 3)).toBe('nivel_3')
    expect(mondayDemandCommandInternals.findTargetGroupId(board, 4)).toBe('nivel_4')

    process.env.MONDAY_TARGET_GROUP_TITLES_LEVEL_2 = 'Planejamento (Nível 1)'
    expect(mondayDemandCommandInternals.findTargetGroupId(board, 2)).toBe('nivel_1')
  })
})

describe('monday demand command handler', () => {
  it('creates a Monday item in the responsible board and target nível group', async () => {
    process.env.MONDAY_API_TOKEN = 'test-token'

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            boards: [createSupervisorBoard()],
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            create_item: {
              id: 'item-1',
              name: 'Dilla moda - ola dilla',
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            create_update: {
              id: 'update-origin-1',
            },
          },
        }),
      })

    vi.stubGlobal('fetch', mockFetch)

    const { handleMondayDemandCommand } = await import(
      './mondayDemandCommand.js'
    )

    await handleMondayDemandCommand({
      payload: makePayload({
        fromMe: true,
        chatName: 'Crow - Elevate',
        groupName: 'Crow - Elevate',
        text: {
          message: [
            '/monday',
            'Cliente: Dilla moda',
            'Tarefa: ola dilla',
            'Descrição: sla man',
            'Prazo: 30/04',
            'Pessoa: Alexandre',
            'Nível: 3',
          ].join('\n'),
        },
      }),
      context: {
        accountSlug: 'elevax',
        zapiBaseUrl: 'https://z-api.test/instances/1/token/2',
        zapiHeaders: {},
        supportAccountId: 'support-elevax',
      },
      groupName: 'Crow - Elevate',
      groupPhone: '120363123456-group',
      body: [
        '*Lucas Rosa:*',
        '/monday',
        'Cliente: Dilla moda',
        'Tarefa: ola dilla',
        'Descrição: sla man',
        'Prazo: 30/04',
        'Pessoa: Alexandre',
        'Nível: 3',
      ].join('\n'),
      conversationId: 'conversation-1',
      squadId: 'squad-1',
    })

    const createItemCall = mockFetch.mock.calls[1]
    const createOriginUpdateCall = mockFetch.mock.calls[2]
    const createItemPayload = JSON.parse(createItemCall[1].body as string)
    const createOriginUpdatePayload = JSON.parse(
      createOriginUpdateCall[1].body as string
    )
    const columnValues = JSON.parse(createItemPayload.variables.columnValues)

    expect(createItemPayload.variables.boardId).toBe('18410906070')
    expect(createItemPayload.variables.groupId).toBe('nivel_3')
    expect(createItemPayload.variables.itemName).toBe('Dilla moda - ola dilla')
    expect(columnValues).toEqual({
      prazo: { date: '2026-04-30' },
      descricao: { text: 'sla man' },
      nivel: { label: 'Nível 3' },
      origem: { label: 'Cliente' },
    })
    expect(createOriginUpdatePayload.variables.body).toContain('Origem Elevax')
    expect(createOriginUpdatePayload.variables.body).toContain('Lucas Rosa')
    expect(createOriginUpdatePayload.variables.body).toContain('Alexandre')
    expect(createOriginUpdatePayload.variables.body).toContain('Crow')
    expect(createOriginUpdatePayload.variables.body).toContain('Nível 3')
    expect(mockEnsureMondayRealtimeCompletionWebhook).toHaveBeenCalledWith('18410906070')
    expect(mockFetchZapiWithClientTokenFallback).toHaveBeenCalledWith(
      'https://z-api.test/instances/1/token/2/send-text',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('Pessoa: Alexandre'),
      })
    )
    expect(mockFetchZapiWithClientTokenFallback).toHaveBeenCalledWith(
      'https://z-api.test/instances/1/token/2/send-text',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('Nível: Nível 3'),
      })
    )
    expect(mockRecordIntegrationAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'success',
        metadata: expect.objectContaining({
          personName: 'Alexandre',
          level: 3,
          mondayTargetSquadName: 'Crow',
          mondayResponsibleName: 'Alexandre',
        }),
      })
    )
  })

  it('warns and skips when the same command was already sent recently for the same pessoa and nível', async () => {
    let auditLookupCount = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === 'monday_demand_responsible_boards') {
        return createAuditEventsQuery([])
      }

      auditLookupCount += 1
      if (auditLookupCount === 1) {
        return createAuditEventsQuery([])
      }

      return createAuditEventsQuery([
        {
          created_at: new Date().toISOString(),
          metadata: {
            client: 'Dilla moda',
            task: 'ola dilla',
            description: 'sla man',
            dueDate: '2026-04-30',
            personName: 'Alexandre',
            level: 3,
            groupPhone: '120363123456-group',
          },
        },
      ])
    })

    const mockFetch = vi.fn()
    vi.stubGlobal('fetch', mockFetch)

    const { handleMondayDemandCommand } = await import(
      './mondayDemandCommand.js'
    )

    await handleMondayDemandCommand({
      payload: makePayload({
        fromMe: true,
        chatName: 'Crow - Elevate',
        groupName: 'Crow - Elevate',
      }),
      context: {
        accountSlug: 'elevax',
        zapiBaseUrl: 'https://z-api.test/instances/1/token/2',
        zapiHeaders: {},
        supportAccountId: 'support-elevax',
      },
      groupName: 'Crow - Elevate',
      groupPhone: '120363123456-group',
      body: [
        '/monday',
        'Cliente: Dilla moda',
        'Tarefa: ola dilla',
        'Descrição: sla man',
        'Prazo: 30/04',
        'Pessoa: Alexandre',
        'Nível: 3',
      ].join('\n'),
      conversationId: 'conversation-1',
      squadId: 'squad-1',
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockFetchZapiWithClientTokenFallback).toHaveBeenCalledWith(
      'https://z-api.test/instances/1/token/2/send-text',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('parece duplicada'),
      })
    )
    expect(mockRecordIntegrationAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        metadata: expect.objectContaining({
          reason: 'duplicate_recent_command',
          personName: 'Alexandre',
          level: 3,
        }),
      })
    )
  })
})
