import Link from 'next/link'
import { CalendarDays, ShieldCheck } from 'lucide-react'
import type {
  FollowupCellStatus,
  SquadFollowupCell,
  SquadFollowupDashboardSnapshot,
  SquadFollowupGroupRow,
  SquadFollowupSummary,
} from '@/lib/dashboard/followup-compliance'

interface SquadFollowupCompliancePanelProps {
  snapshot: SquadFollowupDashboardSnapshot
  selectedSquadId: string | null
}

function formatRate(value: number | null): string {
  return value === null ? '--' : `${value}%`
}

function buildSquadDashboardHref(squadId: string): string {
  const searchParams = new URLSearchParams({ squad: squadId })
  return `/dashboard?${searchParams.toString()}`
}

function getSummaryTone(summary: SquadFollowupSummary): 'default' | 'good' | 'warn' | 'danger' {
  if (summary.missedTouches > 0) {
    return 'danger'
  }

  if (summary.successRate === null) {
    return 'default'
  }

  if (summary.successRate < 100 || summary.completedToday < summary.dueToday) {
    return 'warn'
  }

  return 'good'
}

function buildSummaryStatus(summary: SquadFollowupSummary): string {
  if (summary.expectedTouches <= 0) {
    return 'Sem base'
  }

  if (summary.missedTouches > 0) {
    return `${summary.missedTouches} falha${summary.missedTouches === 1 ? '' : 's'}`
  }

  if (summary.dueToday > 0 && summary.completedToday < summary.dueToday) {
    return 'Hoje em aberto'
  }

  return 'Em dia'
}

function sortDetailRows(rows: SquadFollowupGroupRow[]): SquadFollowupGroupRow[] {
  return [...rows].sort((left, right) => {
    if (left.isCurrent !== right.isCurrent) {
      return left.isCurrent ? -1 : 1
    }

    if (left.missedCount !== right.missedCount) {
      return right.missedCount - left.missedCount
    }

    const leftRate = left.successRate ?? -1
    const rightRate = right.successRate ?? -1
    if (leftRate !== rightRate) {
      return leftRate - rightRate
    }

    return left.groupName.localeCompare(right.groupName, 'pt-BR')
  })
}

function getCellTitle(status: FollowupCellStatus): string {
  switch (status) {
    case 'success':
      return 'No prazo'
    case 'missed':
      return 'Falhou'
    case 'pending':
      return 'Em aberto'
    default:
      return 'N/A'
  }
}

function getCellNote(cell: SquadFollowupCell): string {
  switch (cell.status) {
    case 'success':
      return [cell.actorLabel, cell.processedTimeLabel].filter(Boolean).join(' - ') || 'Conta oficial'
    case 'missed':
      return 'Sem toque manual ate 18h'
    case 'pending':
      return 'Ainda dentro da janela de hoje'
    default:
      return 'Fora da carteira ou entrou apos 12h'
  }
}

function renderSummaryRow(summary: SquadFollowupSummary, selectedSquadId: string | null) {
  const tone = getSummaryTone(summary)
  const isActive = summary.squadId === selectedSquadId

  return (
    <tr key={summary.squadId} className={`ops-followup-summary-row is-${tone}${isActive ? ' is-active' : ''}`}>
      <td>
        <Link href={buildSquadDashboardHref(summary.squadId)} className="ops-followup-summary-link">
          {summary.squadName}
        </Link>
      </td>
      <td>{summary.currentGroups}</td>
      <td>{formatRate(summary.successRate)}</td>
      <td>{summary.expectedTouches}</td>
      <td>{summary.missedTouches}</td>
      <td>
        {summary.completedToday}/{summary.dueToday}
      </td>
      <td>{buildSummaryStatus(summary)}</td>
    </tr>
  )
}

export function SquadFollowupCompliancePanel({
  snapshot,
  selectedSquadId,
}: SquadFollowupCompliancePanelProps) {
  const selectedDetail = snapshot.selectedDetail
    ? {
        ...snapshot.selectedDetail,
        rows: sortDetailRows(snapshot.selectedDetail.rows),
      }
    : null

  return (
    <section className="ops-panel ops-followup-panel">
      <div className="ops-panel-head">
        <div>
          <span>Relacao auditavel</span>
          <h2>Taxa de toque por squad</h2>
          <p>
            Leitura seca. Em cima fica a lista dos squads com taxa e falhas; embaixo,
            a auditoria do squad selecionado mostra grupo, dia, conta oficial e horario.
          </p>
        </div>
      </div>

      {!snapshot.isActive ? (
        <div className="ops-followup-banner">
          <div className="ops-followup-banner-icon">
            <CalendarDays size={18} aria-hidden="true" />
          </div>
          <div className="ops-followup-banner-copy">
            <strong>Regra programada para {snapshot.startDateLabel}</strong>
            <p>
              Antes dessa data a dashboard so prepara carteira e squads; a nota ainda
              nao considera faltas.
            </p>
          </div>
        </div>
      ) : null}

      {snapshot.squadSummaries.length > 0 ? (
        <div className="ops-followup-summary-shell">
          <table className="ops-followup-summary-table">
            <thead>
              <tr>
                <th>Squad</th>
                <th>Grupos</th>
                <th>Taxa</th>
                <th>Cobrados</th>
                <th>Falhas</th>
                <th>Hoje</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.squadSummaries.map((summary) => renderSummaryRow(summary, selectedSquadId))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ops-empty-panel ops-empty-panel--tight">
          <strong>Nenhum squad entrou nesse escopo ainda.</strong>
          <p>Assim que os grupos forem vinculados aos squads, a leitura aparece aqui.</p>
        </div>
      )}

      {snapshot.isActive && selectedDetail ? (
        <div className="ops-followup-detail-card">
          <div className="ops-followup-detail-head">
            <div>
              <span>Auditoria do squad</span>
              <strong>{selectedDetail.squadName}</strong>
              <small>
                Calendario de toque com prova de conta oficial e horario da interacao.
              </small>
              <div className="ops-followup-inline-metrics">
                <span>Taxa {formatRate(selectedDetail.summary.successRate)}</span>
                <span>Grupos {selectedDetail.summary.currentGroups}</span>
                <span>Cobrados {selectedDetail.summary.expectedTouches}</span>
                <span>Falhas {selectedDetail.summary.missedTouches}</span>
              </div>
            </div>
          </div>

          {selectedDetail.rows.length > 0 ? (
            <div className="ops-followup-table-shell">
              <table className="ops-followup-table">
                <thead>
                  <tr>
                    <th>Grupo</th>
                    <th>Taxa</th>
                    {selectedDetail.touchDates.map((touchDate) => (
                      <th key={touchDate.dateKey}>{touchDate.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {selectedDetail.rows.map((row) => (
                    <tr key={row.contactId}>
                      <td>
                        <div className="ops-followup-group-cell">
                          <strong>{row.groupName}</strong>
                          <small>{row.groupPhone}</small>
                          <span
                            className={`ops-followup-group-badge ${
                              row.isCurrent ? 'is-current' : 'is-history'
                            }`}
                          >
                            {row.isCurrent ? 'Carteira atual' : 'Historico'}
                          </span>
                        </div>
                      </td>

                      <td>
                        <div className="ops-followup-coverage-cell">
                          <strong>{formatRate(row.successRate)}</strong>
                          <small>
                            {row.expectedCount > 0
                              ? `${row.successCount}/${row.expectedCount} no prazo`
                              : 'Sem cobranca fechada'}
                          </small>
                        </div>
                      </td>

                      {row.cells.map((cell) => (
                        <td key={`${row.contactId}:${cell.dateKey}`}>
                          <div className={`ops-followup-touch-cell is-${cell.status}`}>
                            <strong>{getCellTitle(cell.status)}</strong>
                            <small>{getCellNote(cell)}</small>
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ops-empty-panel ops-empty-panel--tight">
              <strong>Nenhum grupo desse squad entrou na carteira auditavel ainda.</strong>
              <p>
                Assim que houver grupos vinculados nesse squad, a grade de dias aparece
                aqui com sucesso, falha e N/A.
              </p>
            </div>
          )}
        </div>
      ) : null}

      <div className="ops-followup-footnote">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          Verde = houve toque manual no prazo. Vermelho = nao houve toque ate 18h.
          Cinza = N/A por entrada tardia, fora da carteira ou feriado.
        </span>
      </div>
    </section>
  )
}
