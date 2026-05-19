'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react'
import { formatHealthAge } from '@/lib/monitoring/system-health'
import type { AutomationHealthSnapshot, OperationServiceHealth, SystemHealthSeverity } from '@/lib/monitoring/system-health'

type HealthResponse = AutomationHealthSnapshot | { error?: string }

const SEVERITY_LABELS: Record<SystemHealthSeverity, string> = {
  ok: 'Estavel',
  warning: 'Atencao',
  down: 'Falha',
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

function getStatusIcon(severity: SystemHealthSeverity) {
  if (severity === 'ok') {
    return <CheckCircle2 size={16} aria-hidden="true" />
  }

  if (severity === 'down') {
    return <XCircle size={16} aria-hidden="true" />
  }

  return <AlertTriangle size={16} aria-hidden="true" />
}

function getServiceIcon(service: OperationServiceHealth['service']) {
  switch (service) {
    case 'app':
      return <Server size={17} aria-hidden="true" />
    case 'supabase':
      return <Database size={17} aria-hidden="true" />
    case 'zapi':
      return <MessageCircle size={17} aria-hidden="true" />
    case 'monday_interactions':
      return <ShieldCheck size={17} aria-hidden="true" />
    case 'monday_demands':
      return <Activity size={17} aria-hidden="true" />
    case 'routing_integrity':
      return <ShieldCheck size={17} aria-hidden="true" />
    case 'webhook_inbox':
      return <RefreshCw size={17} aria-hidden="true" />
    case 'outbound_queue':
      return <Send size={17} aria-hidden="true" />
    case 'media_delivery':
      return <UploadCloud size={17} aria-hidden="true" />
    default:
      return <Activity size={17} aria-hidden="true" />
  }
}

function isHealthErrorPayload(payload: HealthResponse): payload is { error?: string } {
  return 'error' in payload
}

async function notify(type: 'success' | 'error', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function AutomationHealthCard() {
  const [snapshot, setSnapshot] = useState<AutomationHealthSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSendingTest, setIsSendingTest] = useState(false)

  const loadHealth = useCallback(async (showToast = false) => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/automations/health', {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null) as HealthResponse | null

      if (!payload) {
        throw new Error('Nao foi possivel carregar a saude das automacoes.')
      }

      if (isHealthErrorPayload(payload)) {
        throw new Error(payload.error ?? 'Nao foi possivel carregar a saude das automacoes.')
      }

      if (!response.ok) {
        throw new Error('Nao foi possivel carregar a saude das automacoes.')
      }

      setSnapshot(payload)
      if (showToast) {
        await notify('success', 'Saude das automacoes atualizada.')
      }
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Erro ao carregar automacoes.'
      setError(message)
      if (showToast) {
        await notify('error', message)
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHealth(false)
  }, [loadHealth])

  async function sendTestAlert() {
    setIsSendingTest(true)

    try {
      const response = await fetch('/api/automations/health/alerts/test', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error ?? 'Nao foi possivel enviar o alerta de teste.')
      }

      await notify('success', 'Alerta de teste enviado.')
    } catch (sendError) {
      await notify(
        'error',
        sendError instanceof Error ? sendError.message : 'Erro ao enviar alerta de teste.'
      )
    } finally {
      setIsSendingTest(false)
    }
  }

  const severity = snapshot?.overallSeverity ?? (error ? 'down' : 'warning')

  return (
    <section className="settings-card automation-health-card" aria-labelledby="automation-health-title">
      <div className="automation-health-header">
        <div>
          <div className="settings-card-kicker">Automacoes</div>
          <h2 id="automation-health-title" className="settings-card-title">Saude operacional</h2>
        </div>
        <button
          type="button"
          className="automation-health-refresh"
          disabled={isLoading}
          onClick={() => void loadHealth(true)}
          aria-label="Atualizar saude operacional"
          title="Atualizar"
        >
          {isLoading ? (
            <Loader2 size={17} className="automation-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size={17} aria-hidden="true" />
          )}
        </button>
      </div>

      <div className={`automation-health-overview is-${severity}`}>
        <div className="automation-health-status">
          {getStatusIcon(severity)}
          <span>{snapshot?.overallLabel ?? (error ? 'Falha ao carregar' : 'Carregando sinais')}</span>
        </div>
        <p>{error ?? snapshot?.overallDetail ?? 'Consultando registros operacionais.'}</p>
        <div className="automation-health-meta">
          <span>
            <Clock size={13} aria-hidden="true" />
            {snapshot ? formatTimestamp(snapshot.generatedAt) : 'agora'}
          </span>
          {snapshot ? <span>{snapshot.windowHours}h</span> : null}
        </div>
      </div>

      <div className="automation-health-alert-box">
        <div>
          <strong>Alertas automaticos</strong>
          <span>VPS monitora a cada 15min e avisa o grupo interno quando houver falha.</span>
        </div>
        <button
          type="button"
          className="automation-health-test-button"
          disabled={isSendingTest}
          onClick={() => void sendTestAlert()}
        >
          {isSendingTest ? (
            <Loader2 size={16} className="automation-spin" aria-hidden="true" />
          ) : (
            <Send size={16} aria-hidden="true" />
          )}
          Enviar teste
        </button>
      </div>

      {snapshot ? (
        <div className="automation-health-list">
          {snapshot.services.map((service) => (
            <article key={service.service} className={`automation-health-service is-${service.severity}`}>
              <div className="automation-health-service-icon">
                {getServiceIcon(service.service)}
              </div>
              <div className="automation-health-service-body">
                <div className="automation-health-service-top">
                  <strong>{service.label}</strong>
                  <span>{SEVERITY_LABELS[service.severity]}</span>
                </div>
                <p>{service.detail}</p>
                <div className="automation-health-service-bottom">
                  <span>{formatHealthAge(service.ageMinutes)}</span>
                  {service.metrics?.slice(0, 3).map((metric) => (
                    <span key={metric.label} className={metric.severity ? `is-${metric.severity}` : undefined}>
                      {metric.value} {metric.label}
                    </span>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  )
}
