import type { SquadOperationalSummary } from './squad-summaries'
import type { TeamMemberPerformance } from './team-performance'
import type { TeamPendingConversation } from './team-pending'
import type { AccessAuditSnapshot } from '@/lib/monitoring/access-audit'
import type { DataQualitySnapshot } from '@/lib/monitoring/data-quality-core'
import type { MediaReliabilitySnapshot } from '@/lib/monitoring/media-reliability-core'
import type { OperationSidebarSummary } from '@/lib/operations/sidebar-summary'
import type { SupportAccountSeparationSnapshot } from '@/lib/monitoring/support-account-separation'

export type DashboardActionSeverity = 'critical' | 'warning' | 'stable'

export type DashboardActionKind =
  | 'conversation'
  | 'sla'
  | 'team'
  | 'agent'
  | 'failure'
  | 'media'
  | 'quality'
  | 'access'
  | 'account'
  | 'backlog'
  | 'stable'

export type DashboardActionItem = {
  id: string
  kind: DashboardActionKind
  severity: DashboardActionSeverity
  title: string
  detail: string
  meta: string
  actionLabel: string
  href: string
}

export type DashboardActionCenterState = {
  severity: DashboardActionSeverity
  statusLabel: string
  statusDetail: string
  items: DashboardActionItem[]
}

type BuildDashboardActionCenterParams = {
  squadSummaries: SquadOperationalSummary[]
  pendingConversations: TeamPendingConversation[]
  teamMembers: TeamMemberPerformance[]
  slaActive: number
  operationSummary?: OperationSidebarSummary | null
  dataQuality?: DataQualitySnapshot | null
  mediaReliability?: MediaReliabilitySnapshot | null
  accessAudit?: AccessAuditSnapshot | null
  supportAccountSeparation?: SupportAccountSeparationSnapshot | null
  selectedSquadId?: string
  period: string
}

function plural(value: number, singular: string, pluralLabel: string): string {
  return value === 1 ? singular : pluralLabel
}

function formatWait(minutes: number): string {
  if (minutes < 60) {
    return `${minutes}m`
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

function dashboardHref(params: { squadId?: string; agentName?: string; period: string }): string {
  const searchParams = new URLSearchParams({ period: params.period })
  if (params.squadId) searchParams.set('squad', params.squadId)
  if (params.agentName) searchParams.set('agent', params.agentName)

  return `/dashboard?${searchParams.toString()}`
}

function inboxHref(params: {
  squadId?: string
  conversationId?: string
  filter?: 'waiting' | 'late'
}): string {
  const searchParams = new URLSearchParams()
  if (params.squadId) searchParams.set('squad', params.squadId)
  if (params.filter) searchParams.set('filter', params.filter)
  if (params.conversationId) searchParams.set('conversation', params.conversationId)

  const query = searchParams.toString()
  return query ? `/inbox?${query}` : '/inbox'
}

function dashboardAnchor(anchor: string, period: string, squadId?: string): string {
  const searchParams = new URLSearchParams({ period })
  if (squadId) searchParams.set('squad', squadId)
  return `/dashboard?${searchParams.toString()}#${anchor}`
}

function addUnique(items: DashboardActionItem[], item: DashboardActionItem): void {
  if (items.some((existing) => existing.id === item.id)) {
    return
  }

  items.push(item)
}

function getStatus(params: BuildDashboardActionCenterParams): {
  severity: DashboardActionSeverity
  statusLabel: string
  statusDetail: string
} {
  const totalPending = params.squadSummaries.reduce((sum, summary) => sum + summary.unansweredConversations, 0)
  const criticalTeams = params.squadSummaries.filter((summary) => summary.status === 'critical').length
  const warningTeams = params.squadSummaries.filter((summary) => summary.status === 'warning').length
  const activeLate = params.operationSummary?.lateCount ?? params.squadSummaries.reduce((sum, summary) => sum + summary.lateConversations, 0)
  const dataIssues = params.dataQuality
    ? params.dataQuality.duplicateOpenConversationRows +
      params.dataQuality.zeroDirectMessageOpenConversations +
      params.dataQuality.unlinkedNamedGroups
    : 0
  const mediaIssues = params.mediaReliability
    ? params.mediaReliability.failedOutboundCount + params.mediaReliability.mediaWithoutUrlCount
    : 0
  const accessIssues = params.accessAudit
    ? params.accessAudit.missingProfiles +
      params.accessAudit.profilesWithoutAuth +
      params.accessAudit.unconfirmedUsers +
      params.accessAudit.operationalWithoutSquad +
      params.accessAudit.invalidRoleProfiles
    : 0
  const accountIssues = params.supportAccountSeparation
    ? params.supportAccountSeparation.conversationContactAccountMismatches +
      params.supportAccountSeparation.messageAccountMismatches +
      params.supportAccountSeparation.namedAccountMismatches
    : 0

  if (params.slaActive > 0 || activeLate > 0 || criticalTeams > 0 || mediaIssues > 0 || accountIssues > 0) {
    return {
      severity: 'critical',
      statusLabel: 'Acao do dia',
      statusDetail: activeLate > 0
        ? `${activeLate} cliente${activeLate === 1 ? '' : 's'} acima de 50 min uteis hoje.`
        : params.slaActive > 0
        ? `${params.slaActive} SLA ${plural(params.slaActive, 'ativo', 'ativos')} pedindo acao.`
        : mediaIssues > 0
        ? `${mediaIssues} alerta${mediaIssues === 1 ? '' : 's'} em envio ou midia.`
        : accountIssues > 0
        ? `${accountIssues} alerta${accountIssues === 1 ? '' : 's'} de separacao entre contas.`
        : `${criticalTeams} team${criticalTeams === 1 ? '' : 's'} critico${criticalTeams === 1 ? '' : 's'} na operacao.`,
    }
  }

  if (totalPending > 0 || warningTeams > 0 || dataIssues > 0 || accessIssues > 0) {
    return {
      severity: 'warning',
      statusLabel: 'Atencao hoje',
      statusDetail: totalPending > 0
        ? `${totalPending} cliente${totalPending === 1 ? '' : 's'} aguardando resposta.`
        : accessIssues > 0
        ? `${accessIssues} ajuste${accessIssues === 1 ? '' : 's'} de login ou permissao.`
        : `${warningTeams} team${warningTeams === 1 ? '' : 's'} em atencao.`,
    }
  }

  return {
    severity: 'stable',
    statusLabel: 'Dia saudavel',
    statusDetail: 'Sem pendencia critica para atacar agora.',
  }
}

export function buildDashboardActionCenter(
  params: BuildDashboardActionCenterParams
): DashboardActionCenterState {
  const status = getStatus(params)
  const items: DashboardActionItem[] = []
  const firstPending = params.pendingConversations.find((conversation) => !conversation.isBacklog)
  const topCriticalTeam = params.squadSummaries.find((summary) => summary.status === 'critical')
  const topWarningTeam = params.squadSummaries.find((summary) => summary.status === 'warning')
  const totalBacklog =
    params.operationSummary?.backlogCount ??
    params.squadSummaries.reduce((sum, summary) => sum + summary.backlogConversations, 0)
  const activeLate =
    params.operationSummary?.lateCount ??
    params.squadSummaries.reduce((sum, summary) => sum + summary.lateConversations, 0)
  const dataIssueCount = params.dataQuality
    ? params.dataQuality.duplicateOpenConversationRows +
      params.dataQuality.zeroDirectMessageOpenConversations +
      params.dataQuality.unlinkedNamedGroups
    : 0
  const mediaIssueCount = params.mediaReliability
    ? params.mediaReliability.failedOutboundCount + params.mediaReliability.mediaWithoutUrlCount
    : 0
  const accessIssueCount = params.accessAudit
    ? params.accessAudit.missingProfiles +
      params.accessAudit.profilesWithoutAuth +
      params.accessAudit.unconfirmedUsers +
      params.accessAudit.operationalWithoutSquad +
      params.accessAudit.invalidRoleProfiles
    : 0
  const accountIssueCount = params.supportAccountSeparation
    ? params.supportAccountSeparation.conversationContactAccountMismatches +
      params.supportAccountSeparation.messageAccountMismatches +
      params.supportAccountSeparation.namedAccountMismatches
    : 0
  const topFailedTeam = [...params.squadSummaries].sort((left, right) =>
    right.failedMessages - left.failedMessages || left.squadName.localeCompare(right.squadName)
  )[0]
  const busiestMember = [...params.teamMembers].sort((left, right) =>
    right.latePendingConversations - left.latePendingConversations ||
    right.pendingConversations - left.pendingConversations ||
    left.agentName.localeCompare(right.agentName)
  )[0]

  if (activeLate > 0) {
    addUnique(items, {
      id: 'operation:active-late',
      kind: 'conversation',
      severity: 'critical',
      title: 'Responder atrasadas de hoje',
      detail: `${activeLate} cliente${activeLate === 1 ? '' : 's'} acima de 50 min uteis no horario ativo.`,
      meta: 'SLA do dia',
      actionLabel: 'Ver atrasadas',
      href: inboxHref({ squadId: params.selectedSquadId, filter: 'late' }),
    })
  }

  if (firstPending) {
    const isLate = firstPending.isCurrentLate
    addUnique(items, {
      id: `conversation:${firstPending.conversationId}`,
      kind: 'conversation',
      severity: isLate ? 'critical' : 'warning',
      title: `Responder ${firstPending.contactName}`,
      detail: `${firstPending.squadName} esta aguardando ha ${formatWait(firstPending.businessWaitMinutes ?? firstPending.waitingMinutes)} uteis.`,
      meta: isLate ? 'Cliente atrasado' : 'Cliente aguardando',
      actionLabel: 'Abrir conversa',
      href: inboxHref({
        squadId: firstPending.squadId,
        conversationId: firstPending.conversationId,
        filter: isLate ? 'late' : 'waiting',
      }),
    })
  }

  if (params.slaActive > 0 && activeLate === 0 && !firstPending) {
    addUnique(items, {
      id: 'sla:active',
      kind: 'sla',
      severity: 'critical',
      title: `${params.slaActive} SLA ${plural(params.slaActive, 'ativo', 'ativos')}`,
      detail: 'Priorize conversas atrasadas antes de olhar metricas gerais.',
      meta: 'SLA',
      actionLabel: 'Ver atrasadas',
      href: inboxHref({ squadId: params.selectedSquadId, filter: 'late' }),
    })
  }

  if (busiestMember && busiestMember.pendingConversations > 0) {
    addUnique(items, {
      id: `agent:${busiestMember.userId}`,
      kind: 'agent',
      severity: busiestMember.latePendingConversations > 0 ? 'critical' : 'warning',
      title: `Apoiar ${busiestMember.agentName}`,
      detail: `${busiestMember.pendingConversations} cliente${busiestMember.pendingConversations === 1 ? '' : 's'} aguardando, ${busiestMember.latePendingConversations} atrasada${busiestMember.latePendingConversations === 1 ? '' : 's'}.`,
      meta: 'Atendente',
      actionLabel: 'Filtrar atendente',
      href: dashboardHref({
        squadId: params.selectedSquadId,
        agentName: busiestMember.agentName,
        period: params.period,
      }),
    })
  }

  if (topFailedTeam && topFailedTeam.failedMessages > 0) {
    addUnique(items, {
      id: `failure:${topFailedTeam.squadId}`,
      kind: 'failure',
      severity: topFailedTeam.failedMessages >= topFailedTeam.criticalFailedMessages ? 'critical' : 'warning',
      title: `Conferir falhas em ${topFailedTeam.squadName}`,
      detail: `${topFailedTeam.failedMessages} falha${topFailedTeam.failedMessages === 1 ? '' : 's'} de envio no periodo.`,
      meta: 'Envio',
      actionLabel: 'Ver team',
      href: dashboardHref({ squadId: topFailedTeam.squadId, period: params.period }),
    })
  }

  const teamToReview = topCriticalTeam ?? topWarningTeam
  if (teamToReview && activeLate === 0 && params.slaActive === 0) {
    addUnique(items, {
      id: `team:${teamToReview.squadId}`,
      kind: 'team',
      severity: teamToReview.status === 'critical' ? 'critical' : 'warning',
      title: `Revisar ${teamToReview.squadName}`,
      detail: teamToReview.note,
      meta: teamToReview.status === 'critical' ? 'Team critico' : 'Team em atencao',
      actionLabel: 'Ver team',
      href: dashboardHref({ squadId: teamToReview.squadId, period: params.period }),
    })
  }

  if (totalBacklog > 0) {
    addUnique(items, {
      id: 'backlog:old-open',
      kind: 'backlog',
      severity: 'warning',
      title: 'Separar backlog antigo',
      detail: `${totalBacklog} pendencia${totalBacklog === 1 ? '' : 's'} antiga${totalBacklog === 1 ? '' : 's'} fora da urgencia do dia.`,
      meta: 'Limpeza',
      actionLabel: 'Ver fila',
      href: inboxHref({ squadId: params.selectedSquadId, filter: 'waiting' }),
    })
  }

  if (params.dataQuality && dataIssueCount > 0) {
    addUnique(items, {
      id: 'quality:data',
      kind: 'quality',
      severity:
        params.dataQuality.duplicateOpenConversationRows > 0 ||
        params.dataQuality.unlinkedNamedGroups > 0
          ? 'warning'
          : 'stable',
      title: 'Revisar qualidade dos dados',
      detail: `${dataIssueCount} ponto${dataIssueCount === 1 ? '' : 's'} entre duplicadas, vazias e grupos sem squad.`,
      meta: 'Auditoria',
      actionLabel: 'Ver auditoria',
      href: dashboardAnchor('dashboard-data-quality', params.period, params.selectedSquadId),
    })
  }

  if (params.mediaReliability && mediaIssueCount > 0) {
    addUnique(items, {
      id: 'media:reliability',
      kind: 'media',
      severity: params.mediaReliability.failedOutboundCount > 0 ? 'critical' : 'warning',
      title: 'Revisar envios de midia',
      detail: `${mediaIssueCount} ponto${mediaIssueCount === 1 ? '' : 's'} entre falhas e arquivos sem URL.`,
      meta: 'Midia',
      actionLabel: 'Ver midias',
      href: dashboardAnchor('dashboard-media-reliability', params.period, params.selectedSquadId),
    })
  }

  if (params.supportAccountSeparation && accountIssueCount > 0) {
    addUnique(items, {
      id: 'account:separation',
      kind: 'account',
      severity: 'critical',
      title: 'Separar contas de atendimento',
      detail: `${accountIssueCount} ponto${accountIssueCount === 1 ? '' : 's'} sugerem mistura de conta.`,
      meta: 'Conta',
      actionLabel: 'Ver contas',
      href: dashboardAnchor('dashboard-support-separation', params.period, params.selectedSquadId),
    })
  }

  if (params.accessAudit && accessIssueCount > 0) {
    addUnique(items, {
      id: 'access:audit',
      kind: 'access',
      severity: accessIssueCount > 2 ? 'warning' : 'stable',
      title: 'Revisar logins e permissoes',
      detail: `${accessIssueCount} ajuste${accessIssueCount === 1 ? '' : 's'} entre Auth, profiles e squads.`,
      meta: 'Acesso',
      actionLabel: 'Ver acessos',
      href: dashboardAnchor('dashboard-access-audit', params.period, params.selectedSquadId),
    })
  }

  const topResponseTeam = [...params.squadSummaries].sort((left, right) =>
    right.customerResponses - left.customerResponses || left.squadName.localeCompare(right.squadName)
  )[0]

  if (items.length === 0 && topResponseTeam && topResponseTeam.customerResponses > 0) {
    addUnique(items, {
      id: `stable:${topResponseTeam.squadId}`,
      kind: 'stable',
      severity: 'stable',
      title: `${topResponseTeam.squadName} com retorno ativo`,
      detail: `${topResponseTeam.customerResponses} resposta${topResponseTeam.customerResponses === 1 ? '' : 's'} de cliente no filtro.`,
      meta: 'Acompanhar',
      actionLabel: 'Ver team',
      href: dashboardHref({ squadId: topResponseTeam.squadId, period: params.period }),
    })
  }

  if (items.length === 0) {
    items.push({
      id: 'stable:dashboard',
      kind: 'stable',
      severity: 'stable',
      title: 'Manter acompanhamento',
      detail: 'Sem acao urgente agora. Continue olhando respostas e fila ao longo do dia.',
      meta: 'Operacao',
      actionLabel: 'Atualizar painel',
      href: dashboardHref({ squadId: params.selectedSquadId, period: params.period }),
    })
  }

  return {
    ...status,
    items: items.slice(0, 3),
  }
}
