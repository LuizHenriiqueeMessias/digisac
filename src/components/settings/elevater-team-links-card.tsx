'use client'

import { useMemo, useState, useTransition } from 'react'
import { Loader2, Plus, Save, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react'
import {
  deleteElevaterTeamLink,
  setElevaterTeamLinkEnabled,
  upsertElevaterTeamLink,
} from '@/actions/elevater-team-link-actions'

export type ElevaterTeamLinkSquad = {
  id: string
  name: string
}

export type ElevaterTeamLinkSupportAccount = {
  id: string
  slug: string
  displayName: string
}

export type ElevaterTeamLink = {
  id: string
  teamId: string
  teamName: string
  marketplace: string | null
  marketplaceKey: string
  contactId: string | null
  groupPhone: string | null
  squadId: string | null
  supportAccountId: string | null
  enabled: boolean
}

type EditableLink = {
  id: string
  teamId: string
  teamName: string
  marketplace: string
  groupPhone: string
  squadId: string
  supportAccountId: string
  enabled: boolean
}

type ElevaterTeamLinksCardProps = {
  squads: ElevaterTeamLinkSquad[]
  supportAccounts: ElevaterTeamLinkSupportAccount[]
  links: ElevaterTeamLink[]
  canManage: boolean
}

function linkToEditable(link: ElevaterTeamLink): EditableLink {
  return {
    id: link.id,
    teamId: link.teamId,
    teamName: link.teamName,
    marketplace: link.marketplace ?? '',
    groupPhone: link.groupPhone ?? '',
    squadId: link.squadId ?? '',
    supportAccountId: link.supportAccountId ?? '',
    enabled: link.enabled,
  }
}

async function notify(type: 'success' | 'error', message: string) {
  const { toast } = await import('sonner')
  toast[type](message)
}

const EMPTY_DRAFT: EditableLink = {
  id: '',
  teamId: '',
  teamName: '',
  marketplace: '',
  groupPhone: '',
  squadId: '',
  supportAccountId: '',
  enabled: true,
}

export function ElevaterTeamLinksCard({
  squads,
  supportAccounts,
  links,
  canManage,
}: ElevaterTeamLinksCardProps) {
  const [rows, setRows] = useState(() => links.map(linkToEditable))
  const [draft, setDraft] = useState<EditableLink>(EMPTY_DRAFT)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [showDraft, setShowDraft] = useState(false)
  const squadNameById = useMemo(
    () => new Map(squads.map((squad) => [squad.id, squad.name])),
    [squads]
  )

  function updateRow(id: string, patch: Partial<EditableLink>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  function saveLink(row: EditableLink, isDraft = false) {
    if (!canManage || isPending) return

    setPendingId(isDraft ? 'draft' : row.id)

    startTransition(async () => {
      const result = await upsertElevaterTeamLink({
        id: row.id || null,
        teamId: row.teamId,
        teamName: row.teamName,
        marketplace: row.marketplace || null,
        groupPhone: row.groupPhone || null,
        squadId: row.squadId || null,
        supportAccountId: row.supportAccountId || null,
        enabled: row.enabled,
      })

      if (!result.success) {
        await notify('error', result.message ?? 'Erro ao salvar mapeamento.')
        setPendingId(null)
        return
      }

      if (isDraft && result.id) {
        setRows((current) => [...current, { ...row, id: result.id! }])
        setDraft(EMPTY_DRAFT)
        setShowDraft(false)
      }

      await notify('success', 'Mapeamento Elevater salvo.')
      setPendingId(null)
    })
  }

  function toggleLink(row: EditableLink) {
    if (!canManage || isPending) return

    const nextEnabled = !row.enabled
    const previousRows = rows
    updateRow(row.id, { enabled: nextEnabled })
    setPendingId(row.id)

    startTransition(async () => {
      const result = await setElevaterTeamLinkEnabled(row.id, nextEnabled)

      if (!result.success) {
        setRows(previousRows)
        await notify('error', result.message ?? 'Erro ao alterar mapeamento.')
        setPendingId(null)
        return
      }

      await notify('success', nextEnabled ? 'Mapeamento ativado.' : 'Mapeamento pausado.')
      setPendingId(null)
    })
  }

  function removeLink(row: EditableLink) {
    if (!canManage || isPending) return
    if (!window.confirm(`Remover mapeamento ${row.teamName} / ${row.marketplace}?`)) return

    setPendingId(row.id)

    startTransition(async () => {
      const result = await deleteElevaterTeamLink(row.id)

      if (!result.success) {
        await notify('error', result.message ?? 'Erro ao remover mapeamento.')
        setPendingId(null)
        return
      }

      setRows((current) => current.filter((r) => r.id !== row.id))
      await notify('success', 'Mapeamento removido.')
      setPendingId(null)
    })
  }

  const renderFields = (row: EditableLink, onChange: (patch: Partial<EditableLink>) => void) => (
    <div className="elevater-mapping-fields">
      <label className="automation-field">
        <span>Team ID (UUID)</span>
        <input
          className="automation-input"
          value={row.teamId}
          onChange={(event) => onChange({ teamId: event.target.value })}
          disabled={!canManage}
          placeholder="76cd8d00-ce81-..."
          spellCheck={false}
        />
      </label>
      <label className="automation-field">
        <span>Team name</span>
        <input
          className="automation-input"
          value={row.teamName}
          onChange={(event) => onChange({ teamName: event.target.value })}
          disabled={!canManage}
          placeholder="MONKEY / blackpanther / JAGUARE"
        />
      </label>
      <label className="automation-field">
        <span>Marketplace</span>
        <input
          className="automation-input"
          value={row.marketplace}
          onChange={(event) => onChange({ marketplace: event.target.value })}
          disabled={!canManage}
          placeholder="meli / shopee / amazon"
        />
      </label>
      <label className="automation-field">
        <span>Squad</span>
        <select
          className="automation-input"
          value={row.squadId}
          onChange={(event) => onChange({ squadId: event.target.value })}
          disabled={!canManage}
        >
          <option value="">(usar do grupo)</option>
          {squads.map((squad) => (
            <option key={squad.id} value={squad.id}>
              {squad.name}
            </option>
          ))}
        </select>
      </label>
      <label className="automation-field elevater-mapping-field-wide">
        <span>Telefone do grupo WhatsApp</span>
        <input
          className="automation-input"
          value={row.groupPhone}
          onChange={(event) => onChange({ groupPhone: event.target.value })}
          disabled={!canManage}
          placeholder="120363...-group"
          spellCheck={false}
        />
      </label>
      <label className="automation-field">
        <span>Conta de suporte</span>
        <select
          className="automation-input"
          value={row.supportAccountId}
          onChange={(event) => onChange({ supportAccountId: event.target.value })}
          disabled={!canManage}
        >
          <option value="">(padrao Elevax)</option>
          {supportAccounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.displayName}
            </option>
          ))}
        </select>
      </label>
    </div>
  )

  return (
    <section
      className="settings-card elevater-team-links-card"
      aria-labelledby="elevater-team-links-title"
    >
      <header className="elevater-mapping-header">
        <div>
          <div className="settings-card-kicker">Integracoes</div>
          <h2 id="elevater-team-links-title" className="settings-card-title">
            Elevater &rarr; alertas WhatsApp
          </h2>
          <p className="settings-copy">
            Mapeie cada (teamId, marketplace) que o Elevater envia para o grupo WhatsApp do squad
            responsavel. Phase 31.2: clientes novos no squad sao roteados automaticamente sem
            mapeamento por cliente.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowDraft((prev) => !prev)}
            className="elevater-mapping-add-button"
          >
            <Plus size={16} aria-hidden="true" />
            {showDraft ? 'Cancelar' : 'Novo mapeamento'}
          </button>
        )}
      </header>

      <div className="elevater-mapping-list">
        {rows.length === 0 && !showDraft && (
          <p className="elevater-mapping-empty">
            Nenhum mapeamento cadastrado. Clique em &ldquo;Novo mapeamento&rdquo; para adicionar o
            primeiro.
          </p>
        )}

        {rows.map((row) => {
          const isRowPending = pendingId === row.id
          return (
            <article
              key={row.id}
              className={`elevater-mapping-row ${row.enabled ? 'is-enabled' : 'is-disabled'}`}
            >
              <div className="elevater-mapping-row-summary">
                <div>
                  <strong>{row.teamName || '(sem nome)'}</strong>
                  <span className="elevater-mapping-row-meta">
                    {row.marketplace || 'sem marketplace'}
                    {row.squadId && squadNameById.has(row.squadId)
                      ? ` · ${squadNameById.get(row.squadId)}`
                      : ''}
                  </span>
                </div>
                <div className="elevater-mapping-row-actions">
                  <button
                    type="button"
                    onClick={() => toggleLink(row)}
                    disabled={!canManage || isRowPending}
                    className="elevater-mapping-toggle"
                    title={row.enabled ? 'Pausar' : 'Ativar'}
                    aria-label={row.enabled ? 'Pausar mapeamento' : 'Ativar mapeamento'}
                  >
                    {row.enabled ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => saveLink(row, false)}
                    disabled={!canManage || isRowPending}
                    className="elevater-mapping-action"
                    title="Salvar alteracoes"
                  >
                    {isRowPending ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Save size={16} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeLink(row)}
                    disabled={!canManage || isRowPending}
                    className="elevater-mapping-action elevater-mapping-action-danger"
                    title="Remover mapeamento"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              {renderFields(row, (patch) => updateRow(row.id, patch))}
            </article>
          )
        })}

        {canManage && showDraft && (
          <article className="elevater-mapping-row elevater-mapping-row-draft is-enabled">
            <div className="elevater-mapping-row-summary">
              <div>
                <strong>Novo mapeamento</strong>
                <span className="elevater-mapping-row-meta">
                  Preencha team e marketplace, depois salve
                </span>
              </div>
              <div className="elevater-mapping-row-actions">
                <button
                  type="button"
                  onClick={() => saveLink(draft, true)}
                  disabled={
                    pendingId === 'draft' || !draft.teamId.trim() || !draft.teamName.trim()
                  }
                  className="elevater-mapping-action"
                  title="Adicionar mapeamento"
                >
                  {pendingId === 'draft' ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Plus size={16} />
                  )}
                </button>
              </div>
            </div>
            {renderFields(draft, (patch) => setDraft({ ...draft, ...patch }))}
          </article>
        )}
      </div>
    </section>
  )
}
