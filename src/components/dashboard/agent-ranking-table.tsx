function formatResponseTime(minutes: number): string {
  const totalSeconds = Math.round(minutes * 60)
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return m + 'm ' + s + 's'
}

interface AgentRankingTableProps {
  data: Array<{
    rank: number
    agentName: string
    avgMinutes: number
    messageCount: number
  }>
}

export function AgentRankingTable({ data }: AgentRankingTableProps) {
  if (data.length === 0) {
    return (
      <div className="chart-card dashboard-ranking-card">
        <div className="chart-card-header">
          <div>
            <div className="chart-card-title">Ranking de atendentes</div>
            <div className="chart-card-sub">Tempo medio por resposta no periodo</div>
          </div>
        </div>
        <div className="chart-card-body dashboard-empty-copy">
          Nenhum atendente enviou mensagens neste periodo.
        </div>
      </div>
    )
  }

  return (
    <div className="chart-card dashboard-ranking-card">
      <div className="chart-card-header">
        <div>
          <div className="chart-card-title">Ranking de atendentes</div>
          <div className="chart-card-sub">Mais rapidos primeiro, com volume de mensagens ao lado</div>
        </div>
      </div>
      <div className="dashboard-table-shell">
        <table className="data-table dashboard-ranking-table">
          <thead>
            <tr>
              <th style={{ width: 60 }}>#</th>
              <th>Atendente</th>
              <th>Tempo medio</th>
              <th>Mensagens</th>
            </tr>
          </thead>
          <tbody className="stagger">
            {data.map((row) => (
              <tr key={row.agentName}>
                <td>
                  {row.rank === 1 ? (
                    <span className="nbadge">#1</span>
                  ) : (
                    <span className="dashboard-rank-muted">
                      #{row.rank}
                    </span>
                  )}
                </td>
                <td>{row.agentName}</td>
                <td className="dashboard-table-mono">
                  {formatResponseTime(row.avgMinutes)}
                </td>
                <td className="dashboard-table-mono">
                  {row.messageCount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
