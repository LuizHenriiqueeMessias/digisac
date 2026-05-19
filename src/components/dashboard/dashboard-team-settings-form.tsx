'use client'

import { useActionState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { updateSquadDashboardSettings, type DashboardSettingsActionState } from '@/actions/dashboard-settings-actions'
import { formatDashboardMinutes, type SquadDashboardSettings } from '@/lib/dashboard/settings'

const initialState: DashboardSettingsActionState = {}

type DashboardTeamSettingsFormProps = {
  selectedSquad?: { id: string; name: string }
  settings: SquadDashboardSettings
  canManage: boolean
}

function FieldError({ errors }: { errors?: string[] }) {
  if (!errors?.[0]) return null
  return <span className="dashboard-settings-error">{errors[0]}</span>
}

export function DashboardTeamSettingsForm({
  selectedSquad,
  settings,
  canManage,
}: DashboardTeamSettingsFormProps) {
  const router = useRouter()
  const [state, formAction, isPending] = useActionState(updateSquadDashboardSettings, initialState)

  useEffect(() => {
    if (state.success) {
      router.refresh()
    }
  }, [router, state.success])

  if (!selectedSquad) {
    return (
      <section className="dashboard-team-settings-panel dashboard-team-settings-panel--empty">
        <div>
          <span>Configuracao por team</span>
          <strong>Escolha um team para ajustar metas e cards.</strong>
        </div>
        <p>
          A visao geral continua comparando todos os times. Quando selecionar um team, as metas dele passam a guiar
          tempo de resposta, carga e leitura de saude.
        </p>
      </section>
    )
  }

  return (
    <section className="dashboard-team-settings-panel">
      <div className="dashboard-team-settings-head">
        <div>
          <span>Configuracao do team</span>
          <strong>{selectedSquad.name}</strong>
          <small>Meta atual: primeira resposta em ate {formatDashboardMinutes(settings.targetFirstResponseMinutes)}</small>
        </div>
        {!canManage ? <span className="tag tag-amber">Somente leitura</span> : null}
      </div>

      <form action={formAction} className="dashboard-team-settings-form">
        <input type="hidden" name="squadId" value={selectedSquad.id} />

        <div className="dashboard-settings-grid">
          <label className="dashboard-settings-field">
            <span>Meta de primeira resposta</span>
            <input
              name="targetFirstResponseMinutes"
              type="number"
              min="1"
              max="1440"
              step="1"
              defaultValue={settings.targetFirstResponseMinutes}
              disabled={!canManage || isPending}
            />
            <FieldError errors={state.errors?.targetFirstResponseMinutes} />
          </label>

          <label className="dashboard-settings-field">
            <span>Carga em atencao</span>
            <input
              name="warningOpenPerMember"
              type="number"
              min="0"
              max="999"
              step="0.1"
              defaultValue={settings.warningOpenPerMember}
              disabled={!canManage || isPending}
            />
            <FieldError errors={state.errors?.warningOpenPerMember} />
          </label>

          <label className="dashboard-settings-field">
            <span>Carga critica</span>
            <input
              name="criticalOpenPerMember"
              type="number"
              min="0"
              max="999"
              step="0.1"
              defaultValue={settings.criticalOpenPerMember}
              disabled={!canManage || isPending}
            />
            <FieldError errors={state.errors?.criticalOpenPerMember} />
          </label>

          <label className="dashboard-settings-field">
            <span>Falhas em atencao</span>
            <input
              name="warningFailedMessages"
              type="number"
              min="0"
              max="999"
              step="1"
              defaultValue={settings.warningFailedMessages}
              disabled={!canManage || isPending}
            />
            <FieldError errors={state.errors?.warningFailedMessages} />
          </label>

          <label className="dashboard-settings-field">
            <span>Falhas criticas</span>
            <input
              name="criticalFailedMessages"
              type="number"
              min="0"
              max="999"
              step="1"
              defaultValue={settings.criticalFailedMessages}
              disabled={!canManage || isPending}
            />
            <FieldError errors={state.errors?.criticalFailedMessages} />
          </label>
        </div>

        <div className="dashboard-settings-toggle-grid" aria-label="Cards visiveis na dashboard">
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showResponseTimeCard"
              defaultChecked={settings.showResponseTimeCard}
              disabled={!canManage || isPending}
            />
            Tempo medio
          </label>
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showOpenConversationsCard"
              defaultChecked={settings.showOpenConversationsCard}
              disabled={!canManage || isPending}
            />
            Conversas abertas
          </label>
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showSlaTriggeredCard"
              defaultChecked={settings.showSlaTriggeredCard}
              disabled={!canManage || isPending}
            />
            SLA disparado
          </label>
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showSlaActiveCard"
              defaultChecked={settings.showSlaActiveCard}
              disabled={!canManage || isPending}
            />
            SLA ativo
          </label>
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showCharts"
              defaultChecked={settings.showCharts}
              disabled={!canManage || isPending}
            />
            Graficos
          </label>
          <label className="dashboard-settings-check">
            <input
              type="checkbox"
              name="showAgentRanking"
              defaultChecked={settings.showAgentRanking}
              disabled={!canManage || isPending}
            />
            Ranking
          </label>
        </div>

        <div className="dashboard-settings-actions">
          {state.message ? (
            <p className={state.success ? 'dashboard-settings-success' : 'dashboard-settings-error'}>
              {state.message}
            </p>
          ) : null}
          {canManage ? (
            <button type="submit" className="btn btn-primary" disabled={isPending}>
              {isPending ? 'Salvando...' : 'Salvar configuracao'}
            </button>
          ) : null}
        </div>
      </form>
    </section>
  )
}
