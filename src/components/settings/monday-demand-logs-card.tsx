'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  ScrollText,
} from 'lucide-react'

type MondayDemandLog = {
  id: string
  status: string
  createdAt: string
  entityType: string | null
  entityId: string | null
  actorName: string | null
  actorEmail: string | null
  requesterName: string | null
  groupName: string | null
  client: string | null
  task: string | null
  description: string | null
  dueDate: string | null
  personName: string | null
  level: string | null
  boardId: string | null
  boardName: string | null
  itemId: string | null
  reason: string | null
}

type MondayDemandSummary = {
  total: number
  success: number
  failure: number
  duplicates: number
}

type LogsResponse = {
  ok?: boolean
  logs?: MondayDemandLog[]
  summary?: MondayDemandSummary
  error?: string
}

const EMPTY_SUMMARY: MondayDemandSummary = {
  total: 0,
  success: 0,
  failure: 0,
  duplicates: 0,
}

function formatTimestamp(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return 'sem horario'
  }

  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function getStatusClass(status: string): string {
  return status === 'success' ? 'is-ok' : 'is-danger'
}

function getStatusLabel(status: string): string {
  return status === 'success' ? 'Criou tarefa' : 'Nao criou'
}

function getReasonLabel(reason: string | null): string | null {
  if (!reason) {
    return null
  }

  if (reason === 'duplicate_recent_command') {
    return 'Duplicado recente'
  }

  if (reason === 'invalid_command_format') {
    return 'Formato invalido'
  }

  return reason
}

async function notify(type: 'success' | 'error', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function MondayDemandLogsCard() {
  const [logs, setLogs] = useState<MondayDemandLog[]>([])
  const [summary, setSummary] = useState<MondayDemandSummary>(EMPTY_SUMMARY)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const loadLogs = useCallback(async (showToast = false) => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/automations/monday-demands/logs?limit=40', {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null) as LogsResponse | null

      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error ?? 'Nao foi possivel carregar os logs do /monday.')
      }

      setLogs(payload.logs ?? [])
      setSummary(payload.summary ?? EMPTY_SUMMARY)
      if (showToast) {
        await notify('success', 'Logs do /monday atualizados.')
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Erro ao carregar logs.'
      setError(message)
      if (showToast) {
        await notify('error', message)
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadLogs(false)
  }, [loadLogs])

  return (
    <section className="settings-card automation-log-card" aria-labelledby="monday-demand-logs-title">
      <div className="automation-health-header">
        <div>
          <div className="settings-card-kicker">Automacoes</div>
          <h2 id="monday-demand-logs-title" className="settings-card-title">Logs do /monday</h2>
        </div>
        <button
          type="button"
          className="automation-health-refresh"
          disabled={isLoading}
          onClick={() => void loadLogs(true)}
          aria-label="Atualizar logs do Monday"
          title="Atualizar"
        >
          {isLoading ? (
            <Loader2 size={17} className="automation-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={17} aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="automation-result-grid automation-log-summary">
        <div>
          <strong>{summary.total}</strong>
          <span>comandos</span>
        </div>
        <div>
          <strong>{summary.success}</strong>
          <span>criados</span>
        </div>
        <div className={summary.failure > 0 ? 'is-danger' : undefined}>
          <strong>{summary.failure}</strong>
          <span>falhas</span>
        </div>
        <div>
          <strong>{summary.duplicates}</strong>
          <span>duplicados</span>
        </div>
      </div>

      <div className="automation-result" aria-live="polite">
        <div className="automation-result-header">
          <ScrollText size={16} aria-hidden="true" />
          <span>Ultimas tentativas</span>
        </div>

        {error ? (
          <div className="automation-state-message is-danger">
            <AlertTriangle size={16} aria-hidden="true" />
            {error}
          </div>
        ) : logs.length > 0 ? (
          <div className="automation-log-list">
            {logs.slice(0, 8).map((log) => {
              const reason = getReasonLabel(log.reason)
              const mondayBoardUrl = log.boardId
                ? `https://nhubecom.monday.com/boards/${encodeURIComponent(log.boardId)}`
                : null

              return (
                <article key={log.id} className="automation-log-row">
                  <div className="automation-log-main">
                    <strong>{log.client ?? 'Cliente nao informado'}</strong>
                    <span>{log.task ?? 'Tarefa sem titulo'}</span>
                  </div>
                  <div className={`automation-job-state ${getStatusClass(log.status)}`}>
                    {log.status === 'success' ? (
                      <CheckCircle2 size={11} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={11} aria-hidden="true" />
                    )}
                    {getStatusLabel(log.status)}
                  </div>
                  <div className="automation-log-meta">
                    <span>{formatTimestamp(log.createdAt)}</span>
                    {log.groupName ? <span>{log.groupName}</span> : null}
                    {log.personName ? <span>Pessoa: {log.personName}</span> : null}
                    {log.level ? <span>Nivel {log.level}</span> : null}
                    {reason ? <span className="is-danger">{reason}</span> : null}
                  </div>
                  {mondayBoardUrl ? (
                    <Link className="automation-inline-link" href={mondayBoardUrl} target="_blank">
                      <ExternalLink size={13} aria-hidden="true" />
                      Abrir quadro
                    </Link>
                  ) : null}
                </article>
              )
            })}
          </div>
        ) : (
          <div className="automation-job-empty">Nenhum comando /monday recente.</div>
        )}
      </div>
    </section>
  )
}
