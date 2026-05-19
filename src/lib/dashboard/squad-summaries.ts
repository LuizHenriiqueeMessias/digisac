import {
  DEFAULT_SQUAD_DASHBOARD_SETTINGS,
  type SquadDashboardSettings,
} from '@/lib/dashboard/settings'

export type SquadHealthStatus = 'critical' | 'warning' | 'stable'

export interface SquadOperationalSummary {
  squadId: string
  squadName: string
  openConversations: number
  taggedOpenConversations: number
  untaggedOpenConversations: number
  unansweredConversations: number
  activeSlaAlerts: number
  watchConversations: number
  lateConversations: number
  backlogConversations: number
  oldestBusinessWaitMinutes: number | null
  failedMessages: number
  sentMessages: number
  customerResponses: number
  memberCount: number
  openPerMember: number
  targetFirstResponseMinutes: number
  warningOpenPerMember: number
  criticalOpenPerMember: number
  warningFailedMessages: number
  criticalFailedMessages: number
  status: SquadHealthStatus
  note: string
}

export type SquadOption = { id: string; name: string }

export type SquadSummaryCounts = {
  openConversations?: number
  taggedOpenConversations?: number
  untaggedOpenConversations?: number
  unansweredConversations?: number
  activeSlaAlerts?: number
  watchConversations?: number
  lateConversations?: number
  backlogConversations?: number
  oldestBusinessWaitMinutes?: number | null
  failedMessages?: number
  sentMessages?: number
  customerResponses?: number
  memberCount?: number
}

export type SquadHealthThresholds = {
  warningOpenPerMember: number
  criticalOpenPerMember: number
  warningFailedMessages: number
  criticalFailedMessages: number
}

export const DEFAULT_SQUAD_HEALTH_THRESHOLDS: SquadHealthThresholds = {
  warningOpenPerMember: DEFAULT_SQUAD_DASHBOARD_SETTINGS.warningOpenPerMember,
  criticalOpenPerMember: DEFAULT_SQUAD_DASHBOARD_SETTINGS.criticalOpenPerMember,
  warningFailedMessages: DEFAULT_SQUAD_DASHBOARD_SETTINGS.warningFailedMessages,
  criticalFailedMessages: DEFAULT_SQUAD_DASHBOARD_SETTINGS.criticalFailedMessages,
}

type SquadSummaryConfig = SquadHealthThresholds | Map<string, SquadDashboardSettings>
type SquadHealthCounts = {
  openConversations: number
  taggedOpenConversations?: number
  untaggedOpenConversations?: number
  unansweredConversations: number
  activeSlaAlerts: number
  watchConversations?: number
  lateConversations?: number
  backlogConversations?: number
  oldestBusinessWaitMinutes?: number | null
  failedMessages: number
  sentMessages: number
  customerResponses: number
  memberCount: number
}

function getOpenPerMember(counts: Pick<SquadSummaryCounts, 'openConversations' | 'memberCount'>): number {
  const openConversations = counts.openConversations ?? 0
  const memberCount = counts.memberCount ?? 0

  if (memberCount <= 0) {
    return openConversations
  }

  return Number((openConversations / memberCount).toFixed(1))
}

export function getSquadHealthStatus(
  counts: SquadHealthCounts,
  thresholds: SquadHealthThresholds = DEFAULT_SQUAD_HEALTH_THRESHOLDS
): {
  status: SquadHealthStatus
  note: string
} {
  const openPerMember = getOpenPerMember(counts)
  const lateConversations = counts.lateConversations ?? 0
  const backlogConversations = counts.backlogConversations ?? 0

  if (counts.openConversations > 0 && counts.memberCount === 0) {
    return { status: 'critical', note: 'Fila aberta sem membros vinculados.' }
  }

  if (counts.activeSlaAlerts > 0) {
    return {
      status: 'critical',
      note: `${counts.activeSlaAlerts} SLA ativo${counts.activeSlaAlerts === 1 ? '' : 's'} agora.`,
    }
  }

  if (lateConversations > 0) {
    return {
      status: 'critical',
      note: `${lateConversations} cliente${lateConversations === 1 ? '' : 's'} acima de 50 min uteis hoje.`,
    }
  }

  if (counts.failedMessages >= thresholds.criticalFailedMessages) {
    return {
      status: 'critical',
      note: `${counts.failedMessages} falhas de envio no periodo.`,
    }
  }

  if (openPerMember >= thresholds.criticalOpenPerMember) {
    return {
      status: 'critical',
      note: `Carga alta: ${openPerMember} abertas por membro.`,
    }
  }

  if (counts.failedMessages >= thresholds.warningFailedMessages) {
    return {
      status: 'warning',
      note: `${counts.failedMessages} falha${counts.failedMessages === 1 ? '' : 's'} de envio no periodo.`,
    }
  }

  if ((counts.untaggedOpenConversations ?? 0) > 0) {
    const untagged = counts.untaggedOpenConversations ?? 0
    return {
      status: 'warning',
      note: `${untagged} cliente${untagged === 1 ? '' : 's'} sem tag de responsavel.`,
    }
  }

  if (counts.unansweredConversations > 0) {
    return {
      status: 'warning',
      note: `${counts.unansweredConversations} conversa${counts.unansweredConversations === 1 ? '' : 's'} sem resposta do team.`,
    }
  }

  if (backlogConversations > 0) {
    return {
      status: 'warning',
      note: `${backlogConversations} pendencia${backlogConversations === 1 ? '' : 's'} antiga${backlogConversations === 1 ? '' : 's'} para limpar.`,
    }
  }

  if (openPerMember >= thresholds.warningOpenPerMember) {
    return {
      status: 'warning',
      note: `Carga em atencao: ${openPerMember} abertas por membro.`,
    }
  }

  if (counts.openConversations > 0 && counts.sentMessages === 0) {
    return { status: 'warning', note: 'Fila aberta sem envio no periodo.' }
  }

  return { status: 'stable', note: 'Operacao dentro do esperado.' }
}

export function buildSquadOperationalSummaries(
  squads: SquadOption[],
  countsBySquadId: Map<string, SquadSummaryCounts>,
  config: SquadSummaryConfig = DEFAULT_SQUAD_HEALTH_THRESHOLDS
): SquadOperationalSummary[] {
  return squads
    .map((squad) => {
      const counts = countsBySquadId.get(squad.id) ?? {}
      const settings = config instanceof Map
        ? config.get(squad.id) ?? { ...DEFAULT_SQUAD_DASHBOARD_SETTINGS, squadId: squad.id }
        : {
            ...DEFAULT_SQUAD_DASHBOARD_SETTINGS,
            squadId: squad.id,
            warningOpenPerMember: config.warningOpenPerMember,
            criticalOpenPerMember: config.criticalOpenPerMember,
            warningFailedMessages: config.warningFailedMessages,
            criticalFailedMessages: config.criticalFailedMessages,
          }
      const thresholds: SquadHealthThresholds = {
        warningOpenPerMember: settings.warningOpenPerMember,
        criticalOpenPerMember: settings.criticalOpenPerMember,
        warningFailedMessages: settings.warningFailedMessages,
        criticalFailedMessages: settings.criticalFailedMessages,
      }
      const fullCounts = {
        openConversations: counts.openConversations ?? 0,
        taggedOpenConversations: counts.taggedOpenConversations ?? 0,
        untaggedOpenConversations: counts.untaggedOpenConversations ?? 0,
        unansweredConversations: counts.unansweredConversations ?? 0,
        activeSlaAlerts: counts.activeSlaAlerts ?? 0,
        watchConversations: counts.watchConversations ?? 0,
        lateConversations: counts.lateConversations ?? 0,
        backlogConversations: counts.backlogConversations ?? 0,
        oldestBusinessWaitMinutes: counts.oldestBusinessWaitMinutes ?? null,
        failedMessages: counts.failedMessages ?? 0,
        sentMessages: counts.sentMessages ?? 0,
        customerResponses: counts.customerResponses ?? 0,
        memberCount: counts.memberCount ?? 0,
      }
      const openPerMember = getOpenPerMember(fullCounts)
      const health = getSquadHealthStatus(fullCounts, thresholds)

      return {
        squadId: squad.id,
        squadName: squad.name,
        ...fullCounts,
        openPerMember,
        targetFirstResponseMinutes: settings.targetFirstResponseMinutes,
        warningOpenPerMember: settings.warningOpenPerMember,
        criticalOpenPerMember: settings.criticalOpenPerMember,
        warningFailedMessages: settings.warningFailedMessages,
        criticalFailedMessages: settings.criticalFailedMessages,
        ...health,
      }
    })
    .sort((a, b) => {
      const severityOrder: Record<SquadHealthStatus, number> = {
        critical: 0,
        warning: 1,
        stable: 2,
      }
      const severityDelta = severityOrder[a.status] - severityOrder[b.status]
      if (severityDelta !== 0) return severityDelta
      return b.unansweredConversations - a.unansweredConversations ||
        b.lateConversations - a.lateConversations ||
        b.backlogConversations - a.backlogConversations ||
        b.openConversations - a.openConversations ||
        a.squadName.localeCompare(b.squadName)
    })
}
