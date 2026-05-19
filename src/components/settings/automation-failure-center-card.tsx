'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bug,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'

type AutomationFailure = {
  id: string
  source: 'audit' | 'webhook' | 'outbound'
  service: string
  title: string
  status: string
  createdAt: string
  updatedAt: string | null
  entityType: string | null
  entityId: string | null
  detail: string | null
  attempts: number | null
  maxAttempts: number | null
  nextAttemptAt: string | null
  actionHint: string
}

type FailureCounts = {
  total: number
  audit: number
  webhook: number
  outbound: number
  failed: number
  dead: number
}

type FailureResponse = {
  ok?: boolean
  failures?: AutomationFailure[]
  counts?: FailureCounts
  errors?: string[]
  error?: string
}

const EMPTY_COUNTS: FailureCounts = {
  total: 0,
  audit: 0,
  webhook: 0,
  outbound: 0,
  failed: 0,
  dead: 0,
}

function formatTimestamp(value: string | null): string {
  if (!value) {
    return 'sem horario'
  }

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
  if (status === 'dead') {
    return 'is-danger'
  }

  return 'is-warning'
}

function getStatusLabel(status: string): string {
  if (status === 'dead') {
    return 'Limite atingido'
  }

  if (status === 'failure') {
    return 'Falha'
  }

  return status || 'Falha'
}

function getSourceLabel(source: AutomationFailure['source']): string {
  if (source === 'webhook') {
    return 'Webhook'
  }

  if (source === 'outbound') {
    return 'Fila'
  }

  return 'Audit'
}

async function notify(type: 'success' | 'error' | 'warning', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function AutomationFailureCenterCard() {
  const [failures, setFailures] = useState<AutomationFailure[]>([])
  const [counts, setCounts] = useState<FailureCounts>(EMPTY_COUNTS)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const loadFailures = useCallback(async (showToast = false) => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/automations/failures?limit=80', {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null) as FailureResponse | null

      if (!response.ok && response.status !== 207) {
        throw new Error(payload?.error ?? 'Nao foi possivel carregar as falhas.')
      }

      if (!payload) {
        throw new Error('Nao foi possivel carregar as falhas.')
      }

      setFailures(payload.failures ?? [])
      setCounts(payload.counts ?? EMPTY_COUNTS)
      const partialError = payload.errors?.join(' | ') || null
      setError(partialError)

      if (showToast) {
        if (partialError) {
          await notify('warning', 'Central atualizada com aviso parcial.')
        } else {
          await notify('success', 'Central de falhas atualizada.')
        }
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Erro ao carregar falhas.'
      setError(message)
      if (showToast) {
        await notify('error', message)
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadFailures(false)
  }, [loadFailures])

  return (
    <section className="settings-card automation-failure-card" aria-labelledby="automation-failures-title">
      <div className="automation-health-header">
        <div>
          <div className="settings-card-kicker">Automacoes</div>
          <h2 id="automation-failures-title" className="settings-card-title">Central de falhas</h2>
        </div>
        <button
          type="button"
          className="automation-health-refresh"
          disabled={isLoading}
          onClick={() => void loadFailures(true)}
          aria-label="Atualizar falhas"
          title="Atualizar"
        >
          {isLoading ? (
            <Loader2 size={17} className="automation-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={17} aria-hidden="true" />
          )}
        </button>
      </div>

      <div className={`automation-health-overview ${counts.dead > 0 ? 'is-down' : counts.total > 0 ? 'is-warning' : 'is-ok'}`}>
        <div className="automation-health-status">
          {counts.total > 0 ? (
            <ShieldAlert size={16} aria-hidden="true" />
          ) : (
            <Bug size={16} aria-hidden="true" />
          )}
          <span>{counts.total > 0 ? 'Falhas recentes encontradas' : 'Sem falhas recentes'}</span>
        </div>
        <p>
          {counts.total > 0
            ? 'Revise os itens abaixo e use reprocessamento ou Operacoes quando precisar intervir.'
            : 'Audit, webhooks e fila de envio nao registraram falhas na janela recente.'}
        </p>
      </div>

      <div className="automation-result-grid automation-log-summary">
        <div className={counts.total > 0 ? 'is-danger' : undefined}>
          <strong>{counts.total}</strong>
          <span>total</span>
        </div>
        <div>
          <strong>{counts.audit}</strong>
          <span>audit</span>
        </div>
        <div>
          <strong>{counts.webhook}</strong>
          <span>webhook</span>
        </div>
        <div>
          <strong>{counts.outbound}</strong>
          <span>fila</span>
        </div>
      </div>

      <div className="automation-result" aria-live="polite">
        <div className="automation-result-header">
          <AlertCircle size={16} aria-hidden="true" />
          <span>Ultimas falhas</span>
          <Link className="automation-result-link" href="/operations">
            Operacoes
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>

        {error ? (
          <div className="automation-state-message is-warning">
            <AlertTriangle size={16} aria-hidden="true" />
            {error}
          </div>
        ) : null}

        {failures.length > 0 ? (
          <div className="automation-log-list">
            {failures.slice(0, 8).map((failure) => (
              <article key={`${failure.source}:${failure.id}`} className="automation-log-row">
                <div className="automation-log-main">
                  <strong>{failure.title}</strong>
                  <span>{failure.service}</span>
                </div>
                <div className={`automation-job-state ${getStatusClass(failure.status)}`}>
                  {getStatusLabel(failure.status)}
                </div>
                <div className="automation-log-meta">
                  <span>{formatTimestamp(failure.createdAt)}</span>
                  <span>{getSourceLabel(failure.source)}</span>
                  {failure.attempts !== null || failure.maxAttempts !== null ? (
                    <span>
                      Tentativas {failure.attempts ?? 0}/{failure.maxAttempts ?? '-'}
                    </span>
                  ) : null}
                  {failure.nextAttemptAt ? <span>Proxima: {formatTimestamp(failure.nextAttemptAt)}</span> : null}
                </div>
                {failure.detail ? <p className="automation-log-detail">{failure.detail}</p> : null}
                <p className="automation-log-hint">{failure.actionHint}</p>
              </article>
            ))}
          </div>
        ) : (
          <div className="automation-job-empty">Nenhuma falha recente encontrada.</div>
        )}
      </div>
    </section>
  )
}
