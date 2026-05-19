import Link from 'next/link'
import { ArrowRight, CheckCircle2, Clock3 } from 'lucide-react'
import type { SquadOperationalSummary } from '@/lib/dashboard/squad-summaries'

function formatMinutes(minutes: number | null): string {
  if (!minutes) return '---'
  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

function hasDailySignal(team: SquadOperationalSummary): boolean {
  return (
    team.openConversations > 0 ||
    team.unansweredConversations > 0 ||
    team.lateConversations > 0 ||
    team.backlogConversations > 0 ||
    team.customerResponses > 0 ||
    team.sentMessages > 0 ||
    team.activeSlaAlerts > 0 ||
    team.status !== 'stable'
  )
}

export function DailyTeamBoard({
  data,
  period,
}: {
  data: SquadOperationalSummary[]
  period: string
}) {
  if (data.length === 0) {
    return null
  }

  const visibleTeams = data.filter(hasDailySignal)
  const hiddenStableTeams = data.length - visibleTeams.length

  if (visibleTeams.length === 0) {
    return null
  }

  return (
    <section className="dashboard-daily-board" aria-label="Resultado diario por team">
      <div className="dashboard-daily-board-head">
        <div>
          <span>Resultado diario por team</span>
          <strong>Hoje sem misturar backlog antigo</strong>
        </div>
        <small>
          {hiddenStableTeams > 0
            ? `${hiddenStableTeams} team${hiddenStableTeams === 1 ? '' : 's'} sem movimento oculto${hiddenStableTeams === 1 ? '' : 's'}.`
            : 'Backlog antigo fica separado para limpeza operacional.'}
        </small>
      </div>

      <div className="dashboard-daily-board-grid">
        {visibleTeams.slice(0, 8).map((team) => {
          const hasActiveLate = team.lateConversations > 0
          const hasBacklog = team.backlogConversations > 0

          return (
            <Link
              key={team.squadId}
              className={`dashboard-daily-team dashboard-daily-team--${hasActiveLate ? 'critical' : hasBacklog ? 'backlog' : 'stable'}`}
              href={`/dashboard?squad=${encodeURIComponent(team.squadId)}&period=${encodeURIComponent(period)}`}
            >
              <span className="dashboard-daily-team-top">
                <strong>{team.squadName}</strong>
                <ArrowRight size={15} aria-hidden="true" />
              </span>
              <span className="dashboard-daily-team-status">
                {hasActiveLate ? (
                  <>
                    <Clock3 size={14} aria-hidden="true" />
                    {team.lateConversations} atraso{team.lateConversations === 1 ? '' : 's'} hoje
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    Dia sem atraso ativo
                  </>
                )}
              </span>
              <span className="dashboard-daily-team-metrics">
                <span>
                  <b>{team.customerResponses}</b>
                  clientes
                </span>
                <span>
                  <b>{team.sentMessages}</b>
                  enviadas
                </span>
                <span>
                  <b>{team.unansweredConversations}</b>
                  sem resp.
                </span>
                <span>
                  <b>{team.backlogConversations}</b>
                  backlog
                </span>
              </span>
              <small>Maior espera util: {formatMinutes(team.oldestBusinessWaitMinutes)}</small>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
