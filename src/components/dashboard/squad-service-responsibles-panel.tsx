'use client'

import { useActionState, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, MessageSquareReply, SendHorizontal, UserRound } from 'lucide-react'
import {
  updateSquadServiceResponsibles,
  type SquadServiceResponsiblesActionState,
} from '@/actions/dashboard-settings-actions'
import {
  summarizeSquadServiceResponsiblePerformance,
} from '@/lib/dashboard/service-responsibles'
import {
  formatTeamMemberResponseTime,
  type TeamMemberPerformance,
} from '@/lib/dashboard/team-performance'

const initialState: SquadServiceResponsiblesActionState = {}

function roleLabel(role: string): string {
  if (role === 'leader') return 'Lider'
  if (role === 'supervisor') return 'Supervisor'
  return 'Atendente'
}

function statusLabel(status: TeamMemberPerformance['status']): string {
  if (status === 'late') return 'Critico'
  if (status === 'watch') return 'Atencao'
  if (status === 'on_target') return 'Na meta'
  return 'Sem volume'
}

type SquadServiceResponsiblesPanelProps = {
  squadId?: string
  squadName?: string
  members: TeamMemberPerformance[]
  selectedUserIds: string[]
  canManage: boolean
}

export function SquadServiceResponsiblesPanel({
  squadId,
  squadName,
  members,
  selectedUserIds,
  canManage,
}: SquadServiceResponsiblesPanelProps) {
  const router = useRouter()
  const [state, formAction, isPending] = useActionState(updateSquadServiceResponsibles, initialState)
  const [selectedIds, setSelectedIds] = useState(() => new Set(selectedUserIds))

  useEffect(() => {
    if (state.success) {
      router.refresh()
    }
  }, [router, state.success])

  const previewMembers = useMemo(
    () => members.map((member) => ({ ...member, isServiceResponsible: selectedIds.has(member.userId) })),
    [members, selectedIds]
  )
  const selectedMembers = previewMembers.filter((member) => member.isServiceResponsible)
  const summary = summarizeSquadServiceResponsiblePerformance(previewMembers)

  function toggleMember(userId: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(userId)
      } else {
        next.delete(userId)
      }
      return next
    })
  }

  if (!squadId || !squadName) {
    return (
      <section className="dashboard-service-panel dashboard-service-panel--empty">
        <div>
          <span>Responsaveis do atendimento</span>
          <strong>Selecione um team para definir a dupla principal.</strong>
        </div>
        <p>Use o filtro de team para ver atendentes, falhas e clientes aguardando por pessoa.</p>
      </section>
    )
  }

  return (
    <section className="dashboard-service-panel">
      <div className="dashboard-service-head">
        <div>
          <span>Responsaveis do atendimento</span>
          <strong>{squadName}</strong>
          <small>
            {summary.selectedCount} selecionado
            {summary.selectedCount === 1 ? '' : 's'}
          </small>
        </div>
        <div className={summary.latePendingConversations > 0 ? 'dashboard-service-state is-danger' : 'dashboard-service-state'}>
          {summary.latePendingConversations > 0 ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
          {summary.latePendingConversations > 0
            ? `${summary.latePendingConversations} atraso${summary.latePendingConversations === 1 ? '' : 's'}`
            : 'Operacao acompanhada'}
        </div>
      </div>

      <div className="dashboard-service-summary">
        <div>
          <UserRound size={16} aria-hidden="true" />
          <span>Clientes aguardando</span>
          <strong>{summary.pendingConversations}</strong>
        </div>
        <div>
          <MessageSquareReply size={16} aria-hidden="true" />
          <span>Retornos de cliente</span>
          <strong>{summary.customerResponses}</strong>
        </div>
        <div>
          <SendHorizontal size={16} aria-hidden="true" />
          <span>Enviadas</span>
          <strong>{summary.sentMessages}</strong>
        </div>
        <div>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>Falhas</span>
          <strong>{summary.failedMessages}</strong>
        </div>
      </div>

      <div className="dashboard-service-layout">
        <div className="dashboard-service-selected">
          {selectedMembers.length > 0 ? (
            selectedMembers.map((member) => (
              <div key={member.userId} className={`dashboard-service-person dashboard-service-person--${member.status}`}>
                <div>
                  <strong>{member.agentName}</strong>
                  <span>{roleLabel(member.role)} / {statusLabel(member.status)}</span>
                </div>
                <dl>
                  <div>
                    <dt>Pend.</dt>
                    <dd>{member.pendingConversations}</dd>
                  </div>
                  <div>
                    <dt>Atraso</dt>
                    <dd>{member.latePendingConversations}</dd>
                  </div>
                  <div>
                    <dt>Falhas</dt>
                    <dd>{member.failedMessages}</dd>
                  </div>
                  <div>
                    <dt>Tempo</dt>
                    <dd>{formatTeamMemberResponseTime(member.avgMinutes)}</dd>
                  </div>
                </dl>
              </div>
            ))
          ) : (
            <div className="dashboard-service-person dashboard-service-person--empty">
              <strong>Nenhum responsavel definido</strong>
              <span>Escolha a dupla que vai cuidar da fila principal deste team.</span>
            </div>
          )}
        </div>

        <form action={formAction} className="dashboard-service-form">
          <input type="hidden" name="squadId" value={squadId} />
          <div className="dashboard-service-picker">
            {members.map((member) => {
              const isChecked = selectedIds.has(member.userId)
              const isDisabled = !canManage || isPending

              return (
                <label
                  key={member.userId}
                  className={`dashboard-service-option ${isChecked ? 'is-selected' : ''} ${isDisabled ? 'is-disabled' : ''}`}
                >
                  <input
                    type="checkbox"
                    name="responsibleUserIds"
                    value={member.userId}
                    checked={isChecked}
                    disabled={isDisabled}
                    onChange={(event) => toggleMember(member.userId, event.currentTarget.checked)}
                  />
                  <span>
                    <strong>{member.agentName}</strong>
                    <small>{roleLabel(member.role)} / {member.pendingConversations} pend.</small>
                  </span>
                </label>
              )
            })}
          </div>

          <div className="dashboard-service-actions">
            {state.message ? (
              <p className={state.success ? 'dashboard-settings-success' : 'dashboard-settings-error'}>
                {state.message}
              </p>
            ) : null}
            {state.errors?.responsibleUserIds?.[0] ? (
              <p className="dashboard-settings-error">{state.errors.responsibleUserIds[0]}</p>
            ) : null}
            {canManage ? (
              <button type="submit" className="btn btn-primary" disabled={isPending}>
                {isPending ? 'Salvando...' : 'Salvar responsaveis'}
              </button>
            ) : (
              <span className="tag tag-amber">Somente leitura</span>
            )}
          </div>
        </form>
      </div>
    </section>
  )
}
