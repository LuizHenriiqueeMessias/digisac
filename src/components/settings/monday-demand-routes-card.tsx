'use client'

import { useMemo, useState, useTransition } from 'react'
import { CheckCircle2, Loader2, Plus, Save, ToggleLeft, ToggleRight } from 'lucide-react'
import {
  setMondayDemandResponsibleBoardEnabled,
  upsertMondayDemandResponsibleBoard,
} from '@/actions/monday-demand-route-actions'

export type MondayDemandRouteSquad = {
  id: string
  name: string
}

export type MondayDemandRoute = {
  id: string
  squadId: string
  squadName: string
  personName: string
  aliases: string[]
  mondayBoardId: string
  enabled: boolean
}

type EditableRoute = {
  id: string
  squadId: string
  personName: string
  aliasesText: string
  mondayBoardId: string
  enabled: boolean
}

type MondayDemandRoutesCardProps = {
  squads: MondayDemandRouteSquad[]
  routes: MondayDemandRoute[]
  canManage: boolean
}

function routeToEditable(route: MondayDemandRoute): EditableRoute {
  return {
    id: route.id,
    squadId: route.squadId,
    personName: route.personName,
    aliasesText: route.aliases.join(', '),
    mondayBoardId: route.mondayBoardId,
    enabled: route.enabled,
  }
}

function parseAliases(value: string): string[] {
  return value
    .split(',')
    .map((alias) => alias.trim())
    .filter(Boolean)
}

async function notify(type: 'success' | 'error', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

export function MondayDemandRoutesCard({
  squads,
  routes,
  canManage,
}: MondayDemandRoutesCardProps) {
  const [rows, setRows] = useState(() => routes.map(routeToEditable))
  const [draft, setDraft] = useState<EditableRoute>({
    id: '',
    squadId: squads[0]?.id ?? '',
    personName: '',
    aliasesText: '',
    mondayBoardId: '',
    enabled: true,
  })
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const squadNameById = useMemo(
    () => new Map(squads.map((squad) => [squad.id, squad.name])),
    [squads]
  )

  function updateRow(id: string, patch: Partial<EditableRoute>) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...patch } : row))
    )
  }

  function saveRoute(row: EditableRoute, isDraft = false) {
    if (!canManage || isPending) {
      return
    }

    setPendingId(isDraft ? 'draft' : row.id)

    startTransition(async () => {
      const result = await upsertMondayDemandResponsibleBoard({
        id: row.id || null,
        squadId: row.squadId,
        personName: row.personName,
        aliases: parseAliases(row.aliasesText),
        mondayBoardId: row.mondayBoardId,
        enabled: row.enabled,
      })

      if (!result.success) {
        await notify('error', result.message ?? 'Erro ao salvar rota.')
        setPendingId(null)
        return
      }

      if (isDraft && result.id) {
        setRows((current) => [
          ...current,
          {
            ...row,
            id: result.id,
            aliasesText: parseAliases(row.aliasesText).join(', '),
          },
        ])
        setDraft({
          id: '',
          squadId: row.squadId,
          personName: '',
          aliasesText: '',
          mondayBoardId: '',
          enabled: true,
        })
      }

      await notify('success', 'Rota do /monday salva.')
      setPendingId(null)
    })
  }

  function toggleRoute(row: EditableRoute) {
    if (!canManage || isPending) {
      return
    }

    const nextEnabled = !row.enabled
    const previousRows = rows
    updateRow(row.id, { enabled: nextEnabled })
    setPendingId(row.id)

    startTransition(async () => {
      const result = await setMondayDemandResponsibleBoardEnabled(row.id, nextEnabled)

      if (!result.success) {
        setRows(previousRows)
        await notify('error', result.message ?? 'Erro ao alterar rota.')
        setPendingId(null)
        return
      }

      await notify('success', nextEnabled ? 'Rota ativada.' : 'Rota pausada.')
      setPendingId(null)
    })
  }

  return (
    <section className="settings-card monday-demand-routes-card" aria-labelledby="monday-routes-title">
      <div className="settings-card-kicker">Automacoes</div>
      <h2 id="monday-routes-title" className="settings-card-title">Rotas do /monday</h2>
      <p className="settings-copy">
        Configure qual executor recebe a tarefa e em qual quadro do Monday ela sera criada.
      </p>

      <div className="monday-routes-list">
        {rows.map((row) => {
          const pending = pendingId === row.id

          return (
            <article key={row.id} className={`monday-route-row ${row.enabled ? '' : 'is-muted'}`}>
              <label className="automation-field">
                <span>Squad</span>
                <select
                  className="automation-input"
                  value={row.squadId}
                  disabled={!canManage || isPending}
                  onChange={(event) => updateRow(row.id, { squadId: event.target.value })}
                >
                  {squads.map((squad) => (
                    <option key={squad.id} value={squad.id}>
                      {squad.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="automation-field">
                <span>Pessoa</span>
                <input
                  className="automation-input"
                  value={row.personName}
                  disabled={!canManage || isPending}
                  onChange={(event) => updateRow(row.id, { personName: event.target.value })}
                />
              </label>
              <label className="automation-field">
                <span>Aliases</span>
                <input
                  className="automation-input"
                  value={row.aliasesText}
                  disabled={!canManage || isPending}
                  placeholder="vini, vinicius"
                  onChange={(event) => updateRow(row.id, { aliasesText: event.target.value })}
                />
              </label>
              <label className="automation-field">
                <span>Board ID</span>
                <input
                  className="automation-input"
                  value={row.mondayBoardId}
                  disabled={!canManage || isPending}
                  inputMode="numeric"
                  onChange={(event) => updateRow(row.id, { mondayBoardId: event.target.value })}
                />
              </label>
              <div className="monday-route-actions">
                <button
                  type="button"
                  className="automation-action automation-action-secondary"
                  disabled={!canManage || isPending}
                  onClick={() => toggleRoute(row)}
                >
                  {pending ? (
                    <Loader2 size={16} className="automation-spin" aria-hidden="true" />
                  ) : row.enabled ? (
                    <ToggleRight size={16} aria-hidden="true" />
                  ) : (
                    <ToggleLeft size={16} aria-hidden="true" />
                  )}
                  {row.enabled ? 'Ativa' : 'Pausada'}
                </button>
                <button
                  type="button"
                  className="automation-action automation-action-primary"
                  disabled={!canManage || isPending}
                  onClick={() => saveRoute(row)}
                >
                  {pending ? (
                    <Loader2 size={16} className="automation-spin" aria-hidden="true" />
                  ) : (
                    <Save size={16} aria-hidden="true" />
                  )}
                  Salvar
                </button>
              </div>
            </article>
          )
        })}
      </div>

      {canManage ? (
        <div className="monday-route-new">
          <div className="automation-result-header">
            <Plus size={16} aria-hidden="true" />
            <span>Novo executor</span>
          </div>
          <div className="monday-route-row monday-route-row--new">
            <label className="automation-field">
              <span>Squad</span>
              <select
                className="automation-input"
                value={draft.squadId}
                disabled={isPending}
                onChange={(event) => setDraft((current) => ({ ...current, squadId: event.target.value }))}
              >
                {squads.map((squad) => (
                  <option key={squad.id} value={squad.id}>
                    {squad.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="automation-field">
              <span>Pessoa</span>
              <input
                className="automation-input"
                value={draft.personName}
                disabled={isPending}
                placeholder="Nome do executor"
                onChange={(event) => setDraft((current) => ({ ...current, personName: event.target.value }))}
              />
            </label>
            <label className="automation-field">
              <span>Aliases</span>
              <input
                className="automation-input"
                value={draft.aliasesText}
                disabled={isPending}
                placeholder="apelidos separados por virgula"
                onChange={(event) => setDraft((current) => ({ ...current, aliasesText: event.target.value }))}
              />
            </label>
            <label className="automation-field">
              <span>Board ID</span>
              <input
                className="automation-input"
                value={draft.mondayBoardId}
                disabled={isPending}
                inputMode="numeric"
                placeholder="184..."
                onChange={(event) => setDraft((current) => ({ ...current, mondayBoardId: event.target.value }))}
              />
            </label>
            <div className="monday-route-actions">
              <button
                type="button"
                className="automation-action automation-action-primary"
                disabled={!draft.squadId || !draft.personName || !draft.mondayBoardId || isPending}
                onClick={() => saveRoute(draft, true)}
              >
                {pendingId === 'draft' ? (
                  <Loader2 size={16} className="automation-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={16} aria-hidden="true" />
                )}
                Adicionar
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="automation-job-empty">
          Voce pode consultar as rotas, mas apenas supervisores e administradores alteram.
        </div>
      )}

      <div className="monday-routes-footnote">
        {rows.length} rotas cadastradas. O comando aceita o nome principal e os aliases.
        {squads.length > 0 ? ` Primeiro squad disponivel: ${squadNameById.get(squads[0].id)}.` : ''}
      </div>
    </section>
  )
}
