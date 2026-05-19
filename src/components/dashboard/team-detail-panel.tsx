import Link from 'next/link'
import { AlertTriangle, Clock3, Inbox, SendHorizontal, UsersRound } from 'lucide-react'
import type { SquadOperationalSummary } from '@/lib/dashboard/squad-summaries'
import {
  formatTeamMemberResponseTime,
  type TeamMemberPerformance,
} from '@/lib/dashboard/team-performance'
import type { TeamPendingConversation } from '@/lib/dashboard/team-pending'

interface TeamDetailPanelProps {
  squadId?: string
  squadName?: string
  periodLabel: string
  summary?: SquadOperationalSummary
  members: TeamMemberPerformance[]
  pendingConversations: TeamPendingConversation[]
  avgMinutes: number | null
  responseTargetMinutes: number
}

function inboxHref(squadId: string, filter?: 'waiting' | 'late'): string {
  const params = new URLSearchParams({ squad: squadId })
  if (filter) params.set('filter', filter)
  return `/inbox?${params.toString()}`
}

function teamSettingsHref(squadId: string): string {
  return `/settings/teams?squad=${encodeURIComponent(squadId)}`
}

function formatWait(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

function detailStatus(summary: SquadOperationalSummary | undefined): {
  label: string
  className: string
  text: string
} {
  if (!summary) {
    return {
      label: 'Sem dados',
      className: '',
      text: 'Selecione um team para ver os detalhes.',
    }
  }

  if (summary.activeSlaAlerts > 0) {
    return {
      label: 'Critico',
      className: 'dashboard-team-detail-status--danger',
      text: `${summary.activeSlaAlerts} SLA ativo agora.`,
    }
  }

  if (summary.lateConversations > 0) {
    return {
      label: 'Critico',
      className: 'dashboard-team-detail-status--danger',
      text: `${summary.lateConversations} cliente${summary.lateConversations === 1 ? '' : 's'} acima de 50 min uteis hoje.`,
    }
  }

  if (summary.unansweredConversations > 0) {
    return {
      label: 'Atencao',
      className: 'dashboard-team-detail-status--warn',
      text: `${summary.unansweredConversations} conversa${summary.unansweredConversations === 1 ? '' : 's'} sem resposta.`,
    }
  }

  return {
    label: 'Na meta',
    className: 'dashboard-team-detail-status--ok',
    text: 'Sem pendencia de resposta agora.',
  }
}

export function TeamDetailPanel({
  squadId,
  squadName,
  periodLabel,
  summary,
  members,
  pendingConversations,
  avgMinutes,
  responseTargetMinutes,
}: TeamDetailPanelProps) {
  if (!squadId || !squadName || !summary) {
    return null
  }

  const latePendingCount = pendingConversations.filter((conversation) => conversation.isCurrentLate).length
  const activeMembers = members.filter((member) =>
    member.messageCount > 0 ||
    member.sentMessages > 0 ||
    member.customerResponses > 0 ||
    member.pendingConversations > 0
  ).length
  const attentionMembers = members.filter((member) =>
    member.status === 'late' ||
    member.status === 'watch' ||
    member.pendingConversations > 0
  ).length
  const fastestMember = members
    .filter((member) => member.avgMinutes !== null)
    .sort((left, right) => (left.avgMinutes ?? 0) - (right.avgMinutes ?? 0))[0]
  const mostActiveMember = [...members].sort((left, right) =>
    right.sentMessages - left.sentMessages || left.agentName.localeCompare(right.agentName)
  )[0]
  const mostCustomerResponseMember = [...members].sort((left, right) =>
    right.customerResponses - left.customerResponses || left.agentName.localeCompare(right.agentName)
  )[0]
  const serviceResponsibleMembers = members.filter((member) => member.isServiceResponsible)
  const serviceResponsiblePending = serviceResponsibleMembers.reduce(
    (sum, member) => sum + member.pendingConversations,
    0
  )
  const serviceResponsibleFailures = serviceResponsibleMembers.reduce(
    (sum, member) => sum + member.failedMessages,
    0
  )
  const busiestPendingMember = [...members].sort((left, right) =>
    right.latePendingConversations - left.latePendingConversations ||
    right.pendingConversations - left.pendingConversations ||
    left.agentName.localeCompare(right.agentName)
  )[0]
  const firstPending = pendingConversations.find((conversation) => !conversation.isBacklog) ?? pendingConversations[0]
  const status = detailStatus(summary)

  return (
    <section className="dashboard-team-detail">
      <div className="dashboard-team-detail-hero">
        <div>
          <span>Detalhe do team</span>
          <strong>{squadName}</strong>
          <p>{periodLabel}: atendimento, fila, pendencias e desempenho dos atendentes.</p>
        </div>
        <div className={`dashboard-team-detail-status ${status.className}`}>
          <b>{status.label}</b>
          <small>{status.text}</small>
        </div>
      </div>

      <div className="dashboard-team-detail-grid">
        <div className="dashboard-team-detail-card">
          <Inbox size={17} aria-hidden="true" />
          <span>Fila aberta</span>
          <strong>{summary.openConversations}</strong>
          <small>{summary.openPerMember} por membro</small>
        </div>
        <div className="dashboard-team-detail-card">
          <AlertTriangle size={17} aria-hidden="true" />
          <span>Sem resposta</span>
          <strong>{summary.unansweredConversations}</strong>
          <small>{latePendingCount} atrasada(s)</small>
        </div>
        <div className="dashboard-team-detail-card">
          <SendHorizontal size={17} aria-hidden="true" />
          <span>Enviadas</span>
          <strong>{summary.sentMessages}</strong>
          <small>{summary.customerResponses} resposta(s) de cliente</small>
        </div>
        <div className="dashboard-team-detail-card">
          <UsersRound size={17} aria-hidden="true" />
          <span>Atendentes ativos</span>
          <strong>{activeMembers}/{summary.memberCount}</strong>
          <small>{attentionMembers} em atencao</small>
        </div>
        <div className="dashboard-team-detail-card">
          <Clock3 size={17} aria-hidden="true" />
          <span>Tempo medio</span>
          <strong>{formatTeamMemberResponseTime(avgMinutes)}</strong>
          <small>Meta {responseTargetMinutes}m</small>
        </div>
      </div>

      <div className="dashboard-team-detail-lanes">
        <div className="dashboard-team-detail-lane">
          <span>Acao recomendada</span>
          <strong>
            {firstPending
              ? `${firstPending.contactName} esta aguardando ha ${formatWait(firstPending.businessWaitMinutes ?? firstPending.waitingMinutes)} uteis.`
              : 'Fila sem cliente pendente agora.'}
          </strong>
          <div className="dashboard-team-detail-actions">
            <Link href={inboxHref(squadId)}>Abrir fila do team</Link>
            <Link href={inboxHref(squadId, 'waiting')}>Ver aguardando</Link>
            <Link href={inboxHref(squadId, 'late')}>Ver atrasadas</Link>
            <Link href={teamSettingsHref(squadId)}>Configurar team</Link>
          </div>
        </div>

        <div className="dashboard-team-detail-lane">
          <span>Responsaveis do atendimento</span>
          <strong>
            {serviceResponsibleMembers.length > 0
              ? `${serviceResponsibleMembers.map((member) => member.agentName).join(' e ')} com ${serviceResponsiblePending} cliente${serviceResponsiblePending === 1 ? '' : 's'} aguardando.`
              : busiestPendingMember && busiestPendingMember.pendingConversations > 0
              ? `${busiestPendingMember.agentName} tem ${busiestPendingMember.pendingConversations} cliente${busiestPendingMember.pendingConversations === 1 ? '' : 's'} aguardando.`
              : fastestMember
                ? `${fastestMember.agentName} com menor tempo medio.`
                : 'Sem amostra de primeira resposta.'}
          </strong>
          <p>
            {serviceResponsibleFailures > 0
              ? `${serviceResponsibleFailures} falha${serviceResponsibleFailures === 1 ? '' : 's'} de envio entre os responsaveis.`
              : mostCustomerResponseMember && mostCustomerResponseMember.customerResponses > 0
              ? `${mostCustomerResponseMember.agentName} recebeu ${mostCustomerResponseMember.customerResponses} resposta${mostCustomerResponseMember.customerResponses === 1 ? '' : 's'} de cliente.`
              : mostActiveMember && mostActiveMember.sentMessages > 0
                ? `${mostActiveMember.agentName} enviou ${mostActiveMember.sentMessages} mensagem${mostActiveMember.sentMessages === 1 ? '' : 's'} no filtro.`
                : 'Sem mensagens atribuiveis por atendente neste filtro.'}
          </p>
        </div>
      </div>
    </section>
  )
}
