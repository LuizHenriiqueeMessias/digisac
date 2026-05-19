'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Play, RefreshCw, RotateCcw, SearchCheck } from 'lucide-react'

type ReprocessSummary = {
  scannedRoutes: number
  scannedGroups: number
  matchedInteractions: number
  updatedItems: number
  missingContacts: number
  missingItems: number
  failures: number
}

type ReprocessJob = {
  id: string
  state: 'queued' | 'running' | 'completed' | 'failed'
  dateKey: string
  groupName: string | null
  dryRun: boolean
  requestedByName: string | null
  requestedByEmail: string | null
  createdAt: string
  queuedAt: string | null
  startedAt: string | null
  completedAt: string | null
  summary: ReprocessSummary | null
  reason: string | null
}

type QueueResponse = {
  ok: boolean
  job?: ReprocessJob
  jobs?: ReprocessJob[]
  error?: string
}

function getTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) {
    return value
  }

  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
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

function getJobStateLabel(state: ReprocessJob['state']): string {
  if (state === 'queued') return 'Na fila'
  if (state === 'running') return 'Rodando'
  if (state === 'completed') return 'Concluido'
  return 'Falhou'
}

function getJobStateClass(state: ReprocessJob['state']): string {
  if (state === 'completed') return 'is-ok'
  if (state === 'failed') return 'is-danger'
  return 'is-warning'
}

async function notify(type: 'success' | 'error' | 'info', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function AutomationReprocessCard() {
  const [dateKey, setDateKey] = useState(() => getTodayDateKey())
  const [groupName, setGroupName] = useState('')
  const [isQueueing, setIsQueueing] = useState(false)
  const [isLoadingJobs, setIsLoadingJobs] = useState(false)
  const [jobs, setJobs] = useState<ReprocessJob[]>([])
  const [lastMode, setLastMode] = useState<'dry-run' | 'apply' | null>(null)

  const canRun = Boolean(dateKey && !isQueueing)
  const hasPendingJobs = useMemo(
    () => jobs.some((job) => job.state === 'queued' || job.state === 'running'),
    [jobs]
  )

  const loadJobs = useCallback(async (showToast = false) => {
    setIsLoadingJobs(true)

    try {
      const response = await fetch('/api/automations/monday-interactions/reprocess/queue?limit=8', {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null) as QueueResponse | null

      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error ?? 'Nao foi possivel carregar a fila.')
      }

      setJobs(payload.jobs ?? [])
      if (showToast) {
        await notify('success', 'Fila atualizada.')
      }
    } catch (error) {
      if (showToast) {
        await notify('error', error instanceof Error ? error.message : 'Erro ao carregar fila.')
      }
    } finally {
      setIsLoadingJobs(false)
    }
  }, [])

  useEffect(() => {
    void loadJobs(false)
  }, [loadJobs])

  useEffect(() => {
    if (!hasPendingJobs) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      void loadJobs(false)
    }, 10_000)

    return () => window.clearTimeout(timeoutId)
  }, [hasPendingJobs, loadJobs])

  async function queueReprocess(dryRun: boolean) {
    if (!canRun) {
      return
    }

    setIsQueueing(true)
    setLastMode(dryRun ? 'dry-run' : 'apply')

    try {
      const response = await fetch('/api/automations/monday-interactions/reprocess/queue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dateKey,
          groupName: groupName.trim() || null,
          dryRun,
        }),
      })
      const payload = await response.json().catch(() => null) as QueueResponse | null

      if (!response.ok || !payload?.ok || !payload.job) {
        throw new Error(payload?.error ?? 'Nao foi possivel enfileirar agora.')
      }

      const queuedJob = payload.job
      setJobs((current) => [queuedJob, ...current.filter((job) => job.id !== queuedJob.id)].slice(0, 8))
      await notify(
        'success',
        dryRun
          ? 'Simulacao enfileirada.'
          : 'Reprocessamento enfileirado para rodar na VPS.'
      )
    } catch (error) {
      await notify('error', error instanceof Error ? error.message : 'Erro ao enfileirar.')
    } finally {
      setIsQueueing(false)
    }
  }

  return (
    <section className="settings-card automation-reprocess-card" aria-labelledby="automation-reprocess-title">
      <div className="settings-card-kicker">Automacoes</div>
      <h2 id="automation-reprocess-title" className="settings-card-title">Reprocessar Monday</h2>

      <div className="automation-reprocess-form">
        <label className="automation-field">
          <span>Data</span>
          <input
            className="automation-input"
            type="date"
            value={dateKey}
            max={getTodayDateKey()}
            onChange={(event) => setDateKey(event.target.value)}
          />
        </label>

        <label className="automation-field">
          <span>Grupo</span>
          <input
            className="automation-input"
            type="text"
            value={groupName}
            maxLength={180}
            placeholder="Todos os grupos"
            onChange={(event) => setGroupName(event.target.value)}
          />
        </label>

        <div className="automation-reprocess-actions">
          <button
            type="button"
            className="automation-action automation-action-secondary"
            disabled={!canRun}
            onClick={() => queueReprocess(true)}
          >
            {isQueueing && lastMode === 'dry-run' ? (
              <Loader2 size={16} className="automation-spin" aria-hidden="true" />
            ) : (
              <SearchCheck size={16} aria-hidden="true" />
            )}
            Simular
          </button>
          <button
            type="button"
            className="automation-action automation-action-primary"
            disabled={!canRun}
            onClick={() => queueReprocess(false)}
          >
            {isQueueing && lastMode === 'apply' ? (
              <Loader2 size={16} className="automation-spin" aria-hidden="true" />
            ) : (
              <Play size={16} aria-hidden="true" />
            )}
            Enfileirar
          </button>
        </div>
      </div>

      <div className="automation-result" aria-live="polite">
        <div className="automation-result-header">
          <RotateCcw size={16} aria-hidden="true" />
          <span>Fila de reprocessamento</span>
          <button
            type="button"
            className="automation-result-refresh"
            disabled={isLoadingJobs}
            onClick={() => void loadJobs(true)}
            aria-label="Atualizar fila"
            title="Atualizar"
          >
            {isLoadingJobs ? (
              <Loader2 size={15} className="automation-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={15} aria-hidden="true" />
            )}
          </button>
        </div>

        {jobs.length > 0 ? (
          <div className="automation-job-list">
            {jobs.slice(0, 5).map((job) => (
              <div key={job.id} className="automation-job-row">
                <div className="automation-job-main">
                  <strong>{job.groupName ?? 'Todos os grupos'}</strong>
                  <span>
                    {job.dryRun ? 'Simulacao' : 'Aplicar'} de {formatDate(job.dateKey)} - {formatTimestamp(job.completedAt ?? job.startedAt ?? job.queuedAt ?? job.createdAt)}
                  </span>
                </div>
                <div className={`automation-job-state ${getJobStateClass(job.state)}`}>
                  {getJobStateLabel(job.state)}
                </div>
                {job.summary ? (
                  <div className="automation-job-metrics">
                    <span>{job.summary.updatedItems} atualizados</span>
                    <span>{job.summary.matchedInteractions} interacoes</span>
                    <span>{job.summary.failures} falhas</span>
                  </div>
                ) : job.reason ? (
                  <div className="automation-job-metrics">
                    <span>{job.reason}</span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="automation-job-empty">Nenhum reprocessamento recente na fila.</div>
        )}
      </div>
    </section>
  )
}
