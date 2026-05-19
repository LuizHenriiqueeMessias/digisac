import type { ConversationWithContact } from '@/types/inbox'
import { isWaitingForTeamResponse } from '@/lib/inbox/conversation-priority'
import {
  INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES,
  INTERNAL_LATE_ALERT_THRESHOLD_MINUTES,
  INTERNAL_WATCH_ALERT_THRESHOLD_MINUTES,
  getInternalAlertBusinessWaitMinutes,
  isInternalLateAlertWindowActive,
} from '@/lib/inbox/internal-late-alert'

export type OperationSidebarStatus = 'stable' | 'watch' | 'critical'

export type OperationSidebarSquadSummary = {
  squadId: string
  squadName: string
  openCount: number
  waitingCount: number
  watchCount: number
  lateCount: number
  backlogCount: number
  oldestWaitMinutes: number | null
}

export type OperationSidebarSummary = {
  status: OperationSidebarStatus
  statusLabel: string
  statusDescription: string
  generatedAt: string
  businessWindowActive: boolean
  openCount: number
  waitingCount: number
  watchCount: number
  lateCount: number
  backlogCount: number
  totalLateCount: number
  oldestWaitMinutes: number | null
  squads: OperationSidebarSquadSummary[]
}

export const OPERATION_SUMMARY_SCAN_LIMIT = 1000
export const OPERATION_WATCH_THRESHOLD_MINUTES = INTERNAL_WATCH_ALERT_THRESHOLD_MINUTES
export const OPERATION_LATE_THRESHOLD_MINUTES = INTERNAL_LATE_ALERT_THRESHOLD_MINUTES
export const OPERATION_BACKLOG_THRESHOLD_MINUTES = INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES

function createGeneratedAt(now: number): string {
  return new Date(Number.isFinite(now) ? now : Date.now()).toISOString()
}

export function createEmptyOperationSidebarSummary(now = Date.now()): OperationSidebarSummary {
  const businessWindowActive = isInternalLateAlertWindowActive(now)

  return {
    status: 'stable',
    statusLabel: 'Operacao estavel',
    statusDescription: businessWindowActive
      ? 'Sem clientes perto do limite agora.'
      : 'Alertas ativos em dias uteis, das 09:00 as 18:00.',
    generatedAt: createGeneratedAt(now),
    businessWindowActive,
    openCount: 0,
    waitingCount: 0,
    watchCount: 0,
    lateCount: 0,
    backlogCount: 0,
    totalLateCount: 0,
    oldestWaitMinutes: null,
    squads: [],
  }
}

function getSquadSummary(
  summaries: Map<string, OperationSidebarSquadSummary>,
  conversation: ConversationWithContact
): OperationSidebarSquadSummary {
  const squadId = conversation.squad?.id ?? conversation.squad_id ?? 'sem-squad'
  const squadName = conversation.squad?.name?.trim() || 'Sem squad'
  const current = summaries.get(squadId)

  if (current) {
    return current
  }

  const next: OperationSidebarSquadSummary = {
    squadId,
    squadName,
    openCount: 0,
    waitingCount: 0,
    watchCount: 0,
    lateCount: 0,
    backlogCount: 0,
    oldestWaitMinutes: null,
  }

  summaries.set(squadId, next)
  return next
}

function updateOldestWait(current: number | null, next: number | null): number | null {
  if (next === null) {
    return current
  }

  return current === null ? next : Math.max(current, next)
}

export function buildOperationSidebarSummary(
  conversations: ConversationWithContact[],
  now = Date.now()
): OperationSidebarSummary {
  if (conversations.length === 0) {
    return createEmptyOperationSidebarSummary(now)
  }

  const businessWindowActive = isInternalLateAlertWindowActive(now)
  const squadSummaries = new Map<string, OperationSidebarSquadSummary>()
  let waitingCount = 0
  let watchCount = 0
  let lateCount = 0
  let backlogCount = 0
  let oldestWaitMinutes: number | null = null

  for (const conversation of conversations) {
    const squadSummary = getSquadSummary(squadSummaries, conversation)
    squadSummary.openCount += 1

    if (isWaitingForTeamResponse(conversation, now)) {
      waitingCount += 1
      squadSummary.waitingCount += 1
    }

    const businessWaitMinutes = getInternalAlertBusinessWaitMinutes(conversation, now)
    oldestWaitMinutes = updateOldestWait(oldestWaitMinutes, businessWaitMinutes)
    squadSummary.oldestWaitMinutes = updateOldestWait(
      squadSummary.oldestWaitMinutes,
      businessWaitMinutes
    )

    if (businessWaitMinutes !== null && businessWaitMinutes >= OPERATION_BACKLOG_THRESHOLD_MINUTES) {
      backlogCount += 1
      squadSummary.backlogCount += 1
      continue
    }

    if (!businessWindowActive || businessWaitMinutes === null) {
      continue
    }

    if (businessWaitMinutes >= OPERATION_LATE_THRESHOLD_MINUTES) {
      lateCount += 1
      squadSummary.lateCount += 1
    } else if (businessWaitMinutes >= OPERATION_WATCH_THRESHOLD_MINUTES) {
      watchCount += 1
      squadSummary.watchCount += 1
    }
  }

  const status: OperationSidebarStatus =
    lateCount > 0 ? 'critical' : watchCount > 0 ? 'watch' : 'stable'
  const statusLabel =
    status === 'critical'
      ? 'Atencao imediata'
      : status === 'watch'
        ? 'Perto do limite'
        : 'Operacao estavel'
  const statusDescription =
    status === 'critical'
      ? `${lateCount} cliente${lateCount === 1 ? '' : 's'} acima de 50 min uteis hoje.`
      : status === 'watch'
        ? `${watchCount} cliente${watchCount === 1 ? '' : 's'} perto de atrasar.`
        : backlogCount > 0
          ? `Sem atraso novo; ${backlogCount} pendencia${backlogCount === 1 ? '' : 's'} antiga${backlogCount === 1 ? '' : 's'} no backlog.`
          : businessWindowActive
          ? 'Sem clientes perto do limite agora.'
          : 'Alertas ativos em dias uteis, das 09:00 as 18:00.'

  const squads = Array.from(squadSummaries.values()).sort((left, right) =>
    right.lateCount - left.lateCount ||
    right.watchCount - left.watchCount ||
    right.backlogCount - left.backlogCount ||
    right.waitingCount - left.waitingCount ||
    right.openCount - left.openCount ||
    left.squadName.localeCompare(right.squadName)
  )

  return {
    status,
    statusLabel,
    statusDescription,
    generatedAt: createGeneratedAt(now),
    businessWindowActive,
    openCount: conversations.length,
    waitingCount,
    watchCount,
    lateCount,
    backlogCount,
    totalLateCount: lateCount + backlogCount,
    oldestWaitMinutes,
    squads,
  }
}
