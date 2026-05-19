import { afterEach, describe, expect, it } from 'vitest'

process.env.SUPABASE_URL ??= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key'

const { mondayOverdueAlertInternals } = await import('./mondayOverdueAlerts.js')

const {
  buildMondayCompletedAlertMessage,
  buildMondayOverdueAlertMessage,
  buildMondayOverdueAlertMessageChunks,
  computeMondayCompletionTransitions,
  computeMondayOverdueTransitions,
  isCompletedStatusLabel,
  isOverdueStatusLabel,
  pickMondayAlertGroupContact,
  resolveBoardAlertGroupNames,
} = mondayOverdueAlertInternals

const originalBoardGroupsEnv = process.env.MONDAY_OVERDUE_BOARD_GROUPS
const originalStatusLabelsEnv = process.env.MONDAY_OVERDUE_STATUS_LABELS
const originalCompletedStatusLabelsEnv = process.env.MONDAY_COMPLETED_STATUS_LABELS
const originalCompletionRecentWindowEnv = process.env.MONDAY_COMPLETION_RECENT_WINDOW_HOURS

afterEach(() => {
  process.env.MONDAY_OVERDUE_BOARD_GROUPS = originalBoardGroupsEnv
  process.env.MONDAY_OVERDUE_STATUS_LABELS = originalStatusLabelsEnv
  process.env.MONDAY_COMPLETED_STATUS_LABELS = originalCompletedStatusLabelsEnv
  process.env.MONDAY_COMPLETION_RECENT_WINDOW_HOURS = originalCompletionRecentWindowEnv
})

function makeTrackedItem(overrides: Partial<{
  itemId: string
  boardId: string
  boardName: string
  itemName: string
  itemUrl: string | null
  statusText: string
  dueDateText: string | null
  priorityText: string | null
  isOverdue: boolean
  groupPhone: string
  groupName: string
}> = {}) {
  const groupPhone = overrides.groupPhone ?? '1201-group'
  const groupName = overrides.groupName ?? 'Jaguar'

  return {
    itemId: 'item-1',
    boardId: 'board-1',
    boardName: 'Razzavena (Shopee)',
    folderName: 'Bloco A | Jaguar',
    itemName: 'Recarga de ADS',
    itemUrl: 'https://monday.test/item-1',
    statusText: 'Atrasado',
    dueDateText: 'abr 20 - 24',
    priorityText: 'Nivel 4',
    isOverdue: true,
    groupContact: {
      id: 'grp-1',
      phone: groupPhone,
      name: groupName,
    },
    ...overrides,
  }
}

describe('resolveBoardAlertGroupNames', () => {
  it('routes boards by folder name using the built-in team routes', () => {
    expect(
      resolveBoardAlertGroupNames({
        id: 'board-1',
        name: 'Razzavena (Shopee)',
        folder: { name: 'Bloco A | Jaguar' },
      })
    ).toEqual(['Jaguar'])
  })

  it('keeps a plain Crow fallback when the official group omits the Elevate suffix', () => {
    expect(
      resolveBoardAlertGroupNames({
        id: 'board-crow',
        name: 'Mercado Livre - Playbook de Onboarding para Clientes',
        folder: { name: 'Crow' },
      })
    ).toEqual(['Crow - Elevate', 'Crow'])
  })

  it('routes Fox boards to the TikTok/Fox WhatsApp group', () => {
    expect(
      resolveBoardAlertGroupNames({
        id: 'board-fox',
        name: 'Yuri - TikTok Shop',
        folder: { name: 'Time Fox' },
      })
    ).toEqual(['FOX - TTS PRO TEAM', 'Fox'])
  })

  it('prefers explicit board overrides from env', () => {
    process.env.MONDAY_OVERDUE_BOARD_GROUPS = 'Razzavena (Shopee)=Black Panther'

    expect(
      resolveBoardAlertGroupNames({
        id: 'board-1',
        name: 'Razzavena (Shopee)',
        folder: { name: 'Bloco A | Jaguar' },
      })
    ).toEqual(['Black Panther'])
  })
})

describe('pickMondayAlertGroupContact', () => {
  it('matches official groups even when the stored name contains emoji', () => {
    expect(
      pickMondayAlertGroupContact(['Jaguar'], [
        { id: 'grp-1', name: 'Jaguar 🐆', phone: '1201-group' },
        { id: 'grp-2', name: 'Black Panther', phone: '1202-group' },
      ])
    ).toMatchObject({ id: 'grp-1' })
  })
})

describe('isOverdueStatusLabel', () => {
  it('treats Atrasado as overdue by default', () => {
    process.env.MONDAY_OVERDUE_STATUS_LABELS = ''
    expect(isOverdueStatusLabel('Atrasado')).toBe(true)
    expect(isOverdueStatusLabel('Em andamento')).toBe(false)
  })

  it('accepts custom overdue labels from env', () => {
    process.env.MONDAY_OVERDUE_STATUS_LABELS = 'Late'

    expect(isOverdueStatusLabel('Late')).toBe(true)
    expect(isOverdueStatusLabel('Atrasado')).toBe(false)
  })
})

describe('computeMondayOverdueTransitions', () => {
  it('detects newly overdue and resolved items from the last audit state', () => {
    const overdue = makeTrackedItem({ itemId: 'item-overdue', isOverdue: true, statusText: 'Atrasado' })
    const resolved = makeTrackedItem({ itemId: 'item-resolved', isOverdue: false, statusText: 'Concluido' })

    const latestStates = new Map([
      ['item-overdue', { event: 'resolved' as const, boardId: 'board-1' }],
      ['item-resolved', { event: 'overdue_notified' as const, boardId: 'board-1' }],
    ])

    const result = computeMondayOverdueTransitions([overdue, resolved], latestStates)

    expect(result.newOverdue.map((item) => item.itemId)).toEqual(['item-overdue'])
    expect(result.resolved.map((item) => item.itemId)).toEqual(['item-resolved'])
  })

  it('suppresses the current backlog when the item was baselined as already overdue', () => {
    const stillOverdue = makeTrackedItem({ itemId: 'item-baselined', isOverdue: true, statusText: 'Atrasado' })
    const resolvedAfterBaseline = makeTrackedItem({
      itemId: 'item-baseline-resolved',
      isOverdue: false,
      statusText: 'Concluido',
    })

    const latestStates = new Map([
      ['item-baselined', { event: 'baseline_ignored' as const, boardId: 'board-1' }],
      ['item-baseline-resolved', { event: 'baseline_ignored' as const, boardId: 'board-1' }],
    ])

    const result = computeMondayOverdueTransitions([stillOverdue, resolvedAfterBaseline], latestStates)

    expect(result.newOverdue).toEqual([])
    expect(result.resolved.map((item) => item.itemId)).toEqual(['item-baseline-resolved'])
  })
})

describe('isCompletedStatusLabel', () => {
  it('treats Finalizado as completed by default', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    expect(isCompletedStatusLabel('Finalizado')).toBe(true)
    expect(isCompletedStatusLabel('Em andamento')).toBe(false)
  })

  it('accepts custom completed labels from env', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = 'Done'

    expect(isCompletedStatusLabel('Done')).toBe(true)
    expect(isCompletedStatusLabel('Finalizado')).toBe(false)
  })
})

describe('computeMondayCompletionTransitions', () => {
  it('notifies recent command-created items that become completed', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    process.env.MONDAY_COMPLETION_RECENT_WINDOW_HOURS = '72'

    const completed = {
      ...makeTrackedItem({
        itemId: 'item-completed',
        isOverdue: false,
        statusText: 'Finalizado',
      }),
      commandCreatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      requesterName: null,
    }

    const result = computeMondayCompletionTransitions([completed], new Map())

    expect(result.newCompleted.map((item) => item.itemId)).toEqual(['item-completed'])
    expect(result.completionBaselined).toEqual([])
    expect(result.completionCleared).toEqual([])
  })

  it('baselines older completed items to avoid replaying historical completions', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    process.env.MONDAY_COMPLETION_RECENT_WINDOW_HOURS = '24'

    const completed = {
      ...makeTrackedItem({
        itemId: 'item-old-completed',
        isOverdue: false,
        statusText: 'Finalizado',
      }),
      commandCreatedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      requesterName: null,
    }

    const result = computeMondayCompletionTransitions([completed], new Map())

    expect(result.newCompleted).toEqual([])
    expect(result.completionBaselined.map((item) => item.itemId)).toEqual(['item-old-completed'])
    expect(result.completionCleared).toEqual([])
  })

  it('skips items that already received a completion notification', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    const completed = {
      ...makeTrackedItem({
        itemId: 'item-notified',
        isOverdue: false,
        statusText: 'Finalizado',
      }),
      commandCreatedAt: new Date().toISOString(),
      requesterName: null,
    }

    const latestStates = new Map([
      ['item-notified', { event: 'completed_notified' as const, boardId: 'board-1' }],
    ])

    const result = computeMondayCompletionTransitions([completed], latestStates)

    expect(result.newCompleted).toEqual([])
    expect(result.completionBaselined).toEqual([])
    expect(result.completionCleared).toEqual([])
  })

  it('marks reopened items as cleared so they can notify again later', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    const reopened = {
      ...makeTrackedItem({
        itemId: 'item-reopened',
        isOverdue: false,
        statusText: 'Em andamento',
      }),
      commandCreatedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      requesterName: null,
    }

    const latestStates = new Map([
      ['item-reopened', { event: 'completed_notified' as const, boardId: 'board-1' }],
    ])

    const result = computeMondayCompletionTransitions([reopened], latestStates)

    expect(result.newCompleted).toEqual([])
    expect(result.completionBaselined).toEqual([])
    expect(result.completionCleared.map((item) => item.itemId)).toEqual(['item-reopened'])
  })

  it('notifies again after a completion was previously cleared', () => {
    process.env.MONDAY_COMPLETED_STATUS_LABELS = ''
    const recompleted = {
      ...makeTrackedItem({
        itemId: 'item-recompleted',
        isOverdue: false,
        statusText: 'Finalizado',
      }),
      commandCreatedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      requesterName: null,
    }

    const latestStates = new Map([
      ['item-recompleted', { event: 'completion_cleared' as const, boardId: 'board-1' }],
    ])

    const result = computeMondayCompletionTransitions([recompleted], latestStates)

    expect(result.newCompleted.map((item) => item.itemId)).toEqual(['item-recompleted'])
    expect(result.completionBaselined).toEqual([])
    expect(result.completionCleared).toEqual([])
  })
})

describe('buildMondayOverdueAlertMessage', () => {
  it('formats the board title, task, due date, priority, and link', () => {
    const message = buildMondayOverdueAlertMessage([makeTrackedItem()])

    expect(message).toContain('Demandas atrasadas no Monday')
    expect(message).toContain('Razzavena (Shopee)')
    expect(message).toContain('Recarga de ADS')
    expect(message).toContain('Prazo: abr 20 - 24')
    expect(message).toContain('Prioridade: Nivel 4')
    expect(message).toContain('https://monday.test/item-1')
  })

  it('splits large batches into multiple WhatsApp messages', () => {
    const chunks = buildMondayOverdueAlertMessageChunks([
      makeTrackedItem({ itemId: 'item-1', itemName: 'Item 1' }),
      makeTrackedItem({ itemId: 'item-2', itemName: 'Item 2' }),
      makeTrackedItem({ itemId: 'item-3', itemName: 'Item 3' }),
      makeTrackedItem({ itemId: 'item-4', itemName: 'Item 4' }),
      makeTrackedItem({ itemId: 'item-5', itemName: 'Item 5' }),
      makeTrackedItem({ itemId: 'item-6', itemName: 'Item 6' }),
    ], 5)

    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toContain('Item 5')
    expect(chunks[1]).toContain('Item 6')
  })
})

describe('buildMondayCompletedAlertMessage', () => {
  it('formats the board title, task, final status, priority, due date, and link', () => {
    const message = buildMondayCompletedAlertMessage([{
      ...makeTrackedItem({
        isOverdue: false,
        statusText: 'Finalizado',
      }),
      commandCreatedAt: new Date().toISOString(),
      requesterName: 'Igor Elevate',
    }])

    expect(message).toContain('Demanda finalizada no Monday')
    expect(message).toContain('*Quadro:* Razzavena (Shopee)')
    expect(message).toContain('1. *Recarga de ADS*')
    expect(message).toContain('Solicitante: Igor Elevate')
    expect(message).toContain('Status: Finalizado')
    expect(message).toContain('Prioridade: Nivel 4')
    expect(message).toContain('Prazo: abr 20 - 24')
    expect(message).toContain('https://monday.test/item-1')
  })
})
