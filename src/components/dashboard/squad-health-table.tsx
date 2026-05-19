import Link from 'next/link'
import type { SquadOperationalSummary } from '@/lib/dashboard/squad-summaries'
import { formatDashboardMinutes } from '@/lib/dashboard/settings'

const statusCopy: Record<SquadOperationalSummary['status'], { label: string; className: string }> = {
  critical: { label: 'Critico', className: 'tag tag-red' },
  warning: { label: 'Atencao', className: 'tag tag-amber' },
  stable: { label: 'Estavel', className: 'tag tag-lime' },
}

function hasTeamSignal(row: SquadOperationalSummary): boolean {
  return (
    row.openConversations > 0 ||
    row.unansweredConversations > 0 ||
    row.lateConversations > 0 ||
    row.backlogConversations > 0 ||
    row.customerResponses > 0 ||
    row.sentMessages > 0 ||
    row.activeSlaAlerts > 0 ||
    row.status !== 'stable'
  )
}

interface SquadHealthTableProps {
  data: SquadOperationalSummary[]
  period: string
  periodLabel: string
}

export function SquadHealthTable({ data, period, periodLabel }: SquadHealthTableProps) {
  if (data.length === 0) {
    return (
      <div className="chart-card dashboard-team-health-card">
        <div className="chart-card-header">
          <div>
            <div className="chart-card-title">Painel por team</div>
            <div className="chart-card-sub">Resultados do dia por team</div>
          </div>
        </div>
        <div className="chart-card-body dashboard-empty-copy">
          Nenhum team disponivel para o filtro atual.
        </div>
      </div>
    )
  }

  const visibleRows = data.length === 1 ? data : data.filter(hasTeamSignal)
  const hiddenStableRows = data.length - visibleRows.length

  if (visibleRows.length === 0) {
    return null
  }

  return (
    <div className="chart-card dashboard-team-health-card">
      <div className="chart-card-header">
        <div>
          <div className="chart-card-title">Painel por team</div>
          <div className="chart-card-sub">
            {hiddenStableRows > 0
              ? `${hiddenStableRows} team${hiddenStableRows === 1 ? '' : 's'} sem movimento oculto${hiddenStableRows === 1 ? '' : 's'} em ${periodLabel.toLowerCase()}`
              : `Fila, respostas dos clientes e envios em ${periodLabel.toLowerCase()}`}
          </div>
        </div>
      </div>

      <div className="dashboard-table-shell dashboard-team-health-shell">
        <table className="data-table dashboard-team-health-table">
          <thead>
            <tr>
              <th>Team</th>
              <th>Status</th>
              <th>Abertas</th>
              <th>Aguardando</th>
              <th>Atrasadas</th>
              <th>Resp. clientes</th>
              <th>Enviadas</th>
              <th>SLA</th>
              <th>Leitura</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const status = statusCopy[row.status]

              return (
                <tr key={row.squadId} className={`dashboard-team-health-row dashboard-team-health-row--${row.status}`}>
                  <td>
                    <Link
                      className="dashboard-team-health-link"
                      href={`/dashboard?squad=${encodeURIComponent(row.squadId)}&period=${encodeURIComponent(period)}`}
                    >
                      <strong className="dashboard-team-health-name">{row.squadName}</strong>
                      <span>Ver team</span>
                    </Link>
                  </td>
                  <td>
                    <span className={status.className}>{status.label}</span>
                  </td>
                  <td className="dashboard-table-mono">{row.openConversations}</td>
                  <td className="dashboard-table-mono">{row.unansweredConversations}</td>
                  <td className="dashboard-table-mono">{row.lateConversations}</td>
                  <td className="dashboard-table-mono">{row.customerResponses}</td>
                  <td className="dashboard-table-mono">{row.sentMessages}</td>
                  <td className="dashboard-table-mono">
                    {row.activeSlaAlerts > 0 ? row.activeSlaAlerts : '---'}
                  </td>
                  <td className="dashboard-team-health-note">
                    {row.lateConversations > 0
                      ? `${row.lateConversations} atrasada${row.lateConversations === 1 ? '' : 's'} acima da meta de ${formatDashboardMinutes(row.targetFirstResponseMinutes)}.`
                      : row.unansweredConversations > 0
                        ? `${row.unansweredConversations} conversa${row.unansweredConversations === 1 ? '' : 's'} aguardando resposta.`
                        : 'Operacao dentro do esperado.'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
