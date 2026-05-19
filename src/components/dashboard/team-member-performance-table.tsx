import Link from 'next/link'
import {
  formatTeamMemberResponseTime,
  type TeamMemberPerformance,
} from '@/lib/dashboard/team-performance'
import type { ResponsibleClientSummary } from '@/lib/dashboard/queries'

const statusCopy: Record<TeamMemberPerformance['status'], { label: string; className: string }> = {
  late: { label: 'Critico', className: 'tag tag-red' },
  watch: { label: 'Atencao', className: 'tag tag-amber' },
  on_target: { label: 'Na meta', className: 'tag tag-lime' },
  idle: { label: 'Sem volume', className: 'tag' },
}

function roleLabel(role: string): string {
  if (role === 'leader') return 'Lider'
  if (role === 'supervisor') return 'Supervisor'
  return 'Atendente'
}

interface TeamMemberPerformanceTableProps {
  data: TeamMemberPerformance[]
  responsibleSummaries?: ResponsibleClientSummary[]
  squadId?: string
  squadName?: string
  targetMinutes: number
  period: string
  view?: string
}

export function TeamMemberPerformanceTable({
  data,
  responsibleSummaries = [],
  squadId,
  squadName,
  targetMinutes,
  period,
  view,
}: TeamMemberPerformanceTableProps) {
  if (!squadName) {
    return null
  }

  if (data.length === 0) {
    return (
      <div className="chart-card dashboard-team-members-card">
        <div className="chart-card-header">
          <div>
            <div className="chart-card-title">Responsaveis do squad</div>
            <div className="chart-card-sub">{squadName}</div>
          </div>
        </div>
        <div className="chart-card-body dashboard-empty-copy">
          Nenhum membro vinculado a este team.
        </div>
      </div>
    )
  }

  const topSender = [...data].sort((left, right) =>
    right.sentMessages - left.sentMessages || left.agentName.localeCompare(right.agentName)
  )[0]
  const topCustomerResponse = [...data].sort((left, right) =>
    right.customerResponses - left.customerResponses || left.agentName.localeCompare(right.agentName)
  )[0]
  const pendingMembers = data.filter((row) => row.pendingConversations > 0)
  const summariesByUserId = new Map(
    responsibleSummaries.map((summary) => [summary.userId, summary])
  )

  return (
    <div className="chart-card dashboard-team-members-card">
      <div className="chart-card-header">
        <div>
          <div className="chart-card-title">Leitura por responsavel</div>
          <div className="chart-card-sub">
            {squadName} / meta {targetMinutes}m / demanda, respostas e competencia
          </div>
        </div>
      </div>

      <div className="dashboard-team-member-overview">
        <div>
          <span>Mais enviou</span>
          <strong>{topSender?.sentMessages ? topSender.agentName : '--'}</strong>
          <small>{topSender?.sentMessages ?? 0} mensagem{topSender?.sentMessages === 1 ? '' : 's'}</small>
        </div>
        <div>
          <span>Mais retorno de cliente</span>
          <strong>{topCustomerResponse?.customerResponses ? topCustomerResponse.agentName : '--'}</strong>
          <small>
            {topCustomerResponse?.customerResponses ?? 0} resposta{topCustomerResponse?.customerResponses === 1 ? '' : 's'}
          </small>
        </div>
        <div>
          <span>Atencao agora</span>
          <strong>{pendingMembers.length}</strong>
          <small>atendente{pendingMembers.length === 1 ? '' : 's'} com cliente aguardando</small>
        </div>
      </div>

      <div className="dashboard-table-shell">
        <table className="data-table dashboard-team-members-table">
          <thead>
            <tr>
              <th>Responsavel</th>
              <th>Demanda</th>
              <th>Respostas</th>
              <th>Competencia</th>
              <th>Leitura</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => {
              const status = statusCopy[row.status]
              const summary = summariesByUserId.get(row.userId)
              const assignedOpenClients = summary?.assignedOpenClients ?? row.pendingConversations
              const waitingClients = summary?.waitingClients ?? row.pendingConversations
              const lateClients = summary?.lateClients ?? row.latePendingConversations
              const customerResponses = summary?.customerResponses ?? row.customerResponses
              const sentMessages = summary?.sentMessages ?? row.sentMessages
              const failedMessages = summary?.failedMessages ?? row.failedMessages
              const agentParams = new URLSearchParams({
                period,
                responsible: row.userId,
              })
              if (squadId) agentParams.set('squad', squadId)
              if (view && view !== 'overview') agentParams.set('view', view)

              return (
                <tr
                  key={row.userId}
                  className={`dashboard-team-member-row dashboard-team-member-row--${row.status} ${row.isServiceResponsible ? 'dashboard-team-member-row--service' : ''}`}
                >
                  <td>
                    <Link className="dashboard-team-member-link" href={`/dashboard?${agentParams.toString()}`}>
                      <strong className="dashboard-team-health-name">{row.agentName}</strong>
                      <span>
                        {row.isServiceResponsible ? 'Responsavel oficial / ' : ''}
                        {roleLabel(row.role)}
                      </span>
                    </Link>
                  </td>
                  <td>
                    <div className="dashboard-team-cell-metrics">
                      <div>
                        <span>Carteira</span>
                        <strong>{assignedOpenClients}</strong>
                      </div>
                      <div>
                        <span>Aguardando</span>
                        <strong>{waitingClients}</strong>
                      </div>
                      <div>
                        <span>Atrasadas</span>
                        <strong>{lateClients}</strong>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="dashboard-team-cell-metrics">
                      <div>
                        <span>Retornos</span>
                        <strong>{customerResponses}</strong>
                      </div>
                      <div>
                        <span>Enviadas</span>
                        <strong>{sentMessages}</strong>
                      </div>
                      <div>
                        <span>Falhas</span>
                        <strong className={failedMessages > 0 ? 'dashboard-table-danger' : ''}>{failedMessages}</strong>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="dashboard-team-cell-competence">
                      <strong>{formatTeamMemberResponseTime(row.avgMinutes)}</strong>
                      <span className={status.className}>{status.label}</span>
                      <small>{roleLabel(row.role)}</small>
                    </div>
                  </td>
                  <td className="dashboard-team-health-note">{row.note}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
