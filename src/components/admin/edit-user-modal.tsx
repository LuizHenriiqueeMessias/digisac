'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { resolveAppRole, type AppRole } from '@/lib/auth/roles'

type UserSquad = {
  id: string | null
  name: string
  member_role: string | null
  is_head: boolean
  is_service_responsible: boolean
}

type ManageableSquad = {
  id: string
  name: string
}

type EditableUser = {
  user_id: string
  full_name: string
  email: string
  role: string
  squads: UserSquad[]
  service_responsible_squad_ids?: string[]
}

interface EditUserModalProps {
  user: EditableUser
  manageableSquads: ManageableSquad[]
  actorRole: AppRole
  onUserUpdated: () => void
}

function getInitialSelectedSquads(user: EditableUser): string[] {
  return user.squads
    .filter((squad) => Boolean(squad.id))
    .map((squad) => squad.id!) // id is checked above
}

function getInitialSelectedServiceResponsibleSquads(
  user: EditableUser,
  manageableSquads: ManageableSquad[]
): string[] {
  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  const selectedFromSquads = user.squads
    .filter((squad) => Boolean(squad.id && squad.is_service_responsible && manageableSquadIds.has(squad.id)))
    .map((squad) => squad.id!) // id is checked above
  const selectedFromSummary = (user.service_responsible_squad_ids ?? []).filter((squadId) =>
    manageableSquadIds.has(squadId)
  )

  return Array.from(new Set([...selectedFromSquads, ...selectedFromSummary]))
}

export function EditUserModal({
  user,
  manageableSquads,
  actorRole,
  onUserUpdated,
}: EditUserModalProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [fullName, setFullName] = useState(user.full_name)
  const [selectedSquads, setSelectedSquads] = useState<string[]>(() => getInitialSelectedSquads(user))
  const [selectedServiceResponsibleSquads, setSelectedServiceResponsibleSquads] = useState<string[]>(() =>
    getInitialSelectedServiceResponsibleSquads(user, manageableSquads)
  )
  const [error, setError] = useState('')
  const resolvedTargetRole = resolveAppRole(user.role, user.email)

  const isEditable =
    actorRole === 'admin' ||
    (resolvedTargetRole !== 'admin' && resolvedTargetRole !== 'supervisor')

  const assignedOutsideScope = useMemo(
    () =>
      user.squads.filter(
        (squad) => squad.id && !manageableSquads.some((manageableSquad) => manageableSquad.id === squad.id)
      ),
    [manageableSquads, user.squads]
  )

  const manageableSquadIds = useMemo(
    () => new Set(manageableSquads.map((squad) => squad.id)),
    [manageableSquads]
  )

  const serviceResponsibleOptions = useMemo(
    () => manageableSquads.filter((squad) => selectedSquads.includes(squad.id)),
    [manageableSquads, selectedSquads]
  )

  useEffect(() => {
    if (!open) {
      setFullName(user.full_name)
      setSelectedSquads(getInitialSelectedSquads(user))
      setSelectedServiceResponsibleSquads(getInitialSelectedServiceResponsibleSquads(user, manageableSquads))
      setError('')
    }
  }, [manageableSquads, open, user])

  function toggleSquad(squadId: string) {
    const isSelected = selectedSquads.includes(squadId)

    setSelectedSquads((current) =>
      current.includes(squadId)
        ? current.filter((value) => value !== squadId)
        : [...current, squadId]
    )

    if (isSelected) {
      setSelectedServiceResponsibleSquads((current) =>
        current.filter((value) => value !== squadId)
      )
    }
  }

  function toggleServiceResponsibleSquad(squadId: string) {
    if (!selectedSquads.includes(squadId)) {
      return
    }

    setSelectedServiceResponsibleSquads((current) =>
      current.includes(squadId)
        ? current.filter((value) => value !== squadId)
        : [...current, squadId]
    )
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()

    if (!isEditable) {
      return
    }

    setLoading(true)
    setError('')

    try {
      const squadIds = selectedSquads.filter((squadId) => manageableSquadIds.has(squadId))
      const serviceResponsibleSquadIds = selectedServiceResponsibleSquads.filter(
        (squadId) => manageableSquadIds.has(squadId) && squadIds.includes(squadId)
      )

      const response = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.user_id,
          fullName,
          squadIds,
          serviceResponsibleSquadIds,
        }),
      })

      const payload = await response.json().catch(() => null) as { error?: string } | null

      if (!response.ok) {
        setError(payload?.error ?? 'Erro ao salvar alteracoes.')
        return
      }

      onUserUpdated()
      setOpen(false)
    } catch {
      setError('Erro ao salvar alteracoes.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="dot-btn" type="button" title="Editar usuario">
          ...
        </button>
      </DialogTrigger>

      <DialogContent className="w-full max-w-lg">
        <DialogHeader>
          <DialogTitle style={{ fontFamily: 'var(--f-display)', fontWeight: 700, fontSize: 20, textTransform: 'uppercase' }}>
            Editar usuario
          </DialogTitle>
          <DialogDescription style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--t3)' }}>
            Atualize o cadastro, o acesso aos squads e a funcao de responsavel pelos clientes.
          </DialogDescription>
        </DialogHeader>

        {!isEditable ? (
          <div style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--t3)' }}>
            Este usuario nao pode ser editado por este perfil.
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 8 }}>
            <div>
              <label
                htmlFor={`user-full-name-${user.user_id}`}
                style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
              >
                Nome do atendente
              </label>
              <input
                id={`user-full-name-${user.user_id}`}
                className="inp"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                disabled={loading}
                required
              />
            </div>

            <div>
              <div
                className="edit-user-section-label"
              >
                Squads vinculados
              </div>

              <div className="edit-user-squad-list">
                {manageableSquads.map((squad) => {
                  const checked = selectedSquads.includes(squad.id)

                  return (
                    <label
                      key={squad.id}
                      className={`edit-user-squad-option ${checked ? 'is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSquad(squad.id)}
                        disabled={loading}
                      />
                      <span>
                        <strong>{squad.name}</strong>
                        <small>{checked ? 'Usuario atende este squad' : 'Sem acesso neste squad'}</small>
                      </span>
                    </label>
                  )
                })}

                {manageableSquads.length === 0 ? (
                  <span className="edit-user-service-empty">
                    Nenhum squad disponivel para este perfil.
                  </span>
                ) : null}
              </div>
            </div>

            <div className="edit-user-service-panel">
              <div className="edit-user-service-head">
                <div>
                  <div className="edit-user-service-label">Responsavel pelos clientes</div>
                  <div className="edit-user-service-copy">
                    Isto nao cria outro squad. Apenas ativa a funcao oficial de atendimento dentro dos squads vinculados acima.
                  </div>
                </div>
                <span className="edit-user-service-limit">sem limite</span>
              </div>

              <div className="edit-user-service-list">
                {serviceResponsibleOptions.length > 0 ? (
                  serviceResponsibleOptions.map((squad) => {
                    const checked = selectedServiceResponsibleSquads.includes(squad.id)

                    return (
                      <label
                        key={squad.id}
                        className={`edit-user-service-option ${checked ? 'is-selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleServiceResponsibleSquad(squad.id)}
                          disabled={loading}
                        />
                        <span>
                          <strong>Responsavel no squad {squad.name}</strong>
                          <small>Esse atendente entra no resumo operacional e na leitura de carteira do supervisor.</small>
                        </span>
                        <em>{checked ? 'Ativo' : 'Desativado'}</em>
                      </label>
                    )
                  })
                ) : (
                  <span className="edit-user-service-empty">
                    Vincule o usuario a um squad acima para liberar esta funcao.
                  </span>
                )}
              </div>
            </div>

            {assignedOutsideScope.length > 0 ? (
              <div style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--amber)' }}>
                Squads fora do seu escopo permanecem preservados: {assignedOutsideScope.map((squad) => squad.name).join(', ')}
              </div>
            ) : null}

            {error ? (
              <p role="alert" style={{ fontSize: 11, color: 'var(--red)', fontFamily: 'var(--f-mono)' }}>
                {error}
              </p>
            ) : null}

            <DialogFooter>
              <button type="submit" className="btn btn-primary" disabled={loading}>
                {loading ? 'Salvando...' : 'Salvar alteracoes'}
              </button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
