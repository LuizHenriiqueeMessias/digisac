'use client'

import { useMemo, useState } from 'react'
import { UsersRound } from 'lucide-react'
import type { AppRole } from '@/lib/auth/roles'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type ManageableSquad = {
  id: string
  name: string
}

interface CreateUserModalProps {
  manageableSquads: ManageableSquad[]
  actorRole: AppRole
  onUserCreated: () => void
}

const ADMIN_ROLE_OPTIONS: Array<{ value: AppRole; label: string }> = [
  { value: 'agent', label: 'Atendente' },
  { value: 'leader', label: 'Lider' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'admin', label: 'Administrador' },
]

function getCreateUserErrorMessage(message: string | undefined): string {
  const normalized = (message ?? '').toLowerCase()

  if (normalized.includes('already') || normalized.includes('registered') || normalized.includes('em uso')) {
    return 'Este email ja esta em uso.'
  }

  return message || 'Erro ao criar usuario. Tente novamente.'
}

export function CreateUserModal({ manageableSquads, actorRole, onUserCreated }: CreateUserModalProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AppRole>('agent')
  const [selectedSquads, setSelectedSquads] = useState<string[]>([])

  const roleOptions = useMemo(
    () => (actorRole === 'admin' ? ADMIN_ROLE_OPTIONS : ADMIN_ROLE_OPTIONS.filter((option) => option.value === 'agent')),
    [actorRole]
  )
  const canSelectRole = actorRole === 'admin'
  const canAssignSquads = role !== 'admin' && manageableSquads.length > 0
  const requiresSquad = actorRole === 'supervisor'
  const triggerLabel = actorRole === 'admin' ? 'Novo usuario' : 'Novo atendente'
  const dialogDescription = actorRole === 'admin'
    ? 'Crie usuarios e vincule squads iniciais quando necessario.'
    : 'Supervisores criam apenas atendentes nos squads sob sua gestao.'

  function resetForm() {
    setFullName('')
    setEmail('')
    setPassword('')
    setRole('agent')
    setSelectedSquads([])
    setError('')
    setSuccess(false)
  }

  function toggleSquad(squadId: string) {
    setSelectedSquads((current) =>
      current.includes(squadId)
        ? current.filter((value) => value !== squadId)
        : [...current, squadId]
    )
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (requiresSquad && selectedSquads.length === 0) {
      setError('Selecione ao menos um squad para o atendente.')
      return
    }

    setLoading(true)
    setError('')
    setSuccess(false)

    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          fullName,
          role,
          squadIds: canAssignSquads ? selectedSquads : [],
        }),
      })

      const json = await res.json().catch(() => null) as { error?: string } | null

      if (res.status === 201) {
        setSuccess(true)
        resetForm()
        onUserCreated()
        setTimeout(() => {
          setOpen(false)
          setSuccess(false)
        }, 1000)
      } else {
        setError(getCreateUserErrorMessage(json?.error))
      }
    } catch {
      setError('Erro ao criar usuario. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(val) => { setOpen(val); if (!val) resetForm() }}>
      <DialogTrigger asChild>
        <button className="btn btn-primary" type="button" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <UsersRound size={16} aria-hidden="true" />
          {triggerLabel}
        </button>
      </DialogTrigger>
      <DialogContent className="admin-user-create-dialog w-full max-w-md">
        <DialogHeader>
          <DialogTitle style={{ fontFamily: 'var(--f-display)', fontWeight: 700, fontSize: 20, textTransform: 'uppercase' }}>
            Criar usuario
          </DialogTitle>
          <DialogDescription style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--t3)' }}>
            {dialogDescription}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="admin-user-create-form"
          style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 8 }}
        >
          <div>
            <label
              htmlFor="fullName"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Nome completo
            </label>
            <input
              id="fullName"
              type="text"
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              required
              disabled={loading}
              className="inp"
            />
          </div>

          <div>
            <label
              htmlFor="email"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
              disabled={loading}
              className="inp"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Senha provisoria
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              disabled={loading}
              className="inp"
            />
          </div>

          <div>
            <label
              htmlFor="role"
              style={{ display: 'block', fontFamily: 'var(--f-mono)', fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--t3)', marginBottom: 6 }}
            >
              Funcao
            </label>
            <Select
              value={role}
              disabled={loading || !canSelectRole}
              onValueChange={(value) => setRole(value as AppRole)}
            >
              <SelectTrigger id="role" className="elevax-form-select">
                <SelectValue placeholder="Selecione a funcao" />
              </SelectTrigger>
              <SelectContent>
                {roleOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {canAssignSquads ? (
            <div>
              <div className="edit-user-section-label">
                Squads vinculados{requiresSquad ? ' *' : ''}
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
                        <small>{checked ? 'Atendente tera acesso' : 'Sem acesso neste squad'}</small>
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          ) : null}

          {success && (
            <p role="alert" style={{ fontSize: 11, color: 'var(--lime)', fontFamily: 'var(--f-mono)' }}>
              Usuario criado com sucesso.
            </p>
          )}

          {error && (
            <p role="alert" style={{ fontSize: 11, color: 'var(--red)', fontFamily: 'var(--f-mono)' }}>
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary admin-user-create-submit"
            style={{ width: '100%', height: 42 }}
          >
            {loading ? 'Criando...' : 'Criar usuario'}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  )
}