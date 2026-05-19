'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CreateUserModal } from '@/components/admin/create-user-modal'
import { EditUserModal } from '@/components/admin/edit-user-modal'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getRoleLabel, resolveAppRole, type AppRole } from '@/lib/auth/roles'

interface UserSquad {
  id: string | null
  name: string
  member_role: string | null
  is_head: boolean
  is_service_responsible: boolean
}

interface UserRow {
  user_id: string
  full_name: string
  role: string
  created_at: string
  email: string
  squads: UserSquad[]
  service_responsible_squad_ids: string[]
}

interface ManageableSquad {
  id: string
  name: string
}

const ROLE_TAG_CLASS: Record<string, string> = {
  admin: 'tag-amber',
  supervisor: 'tag-amber',
  leader: 'tag-lime',
  agent: 'tag-muted',
}

const AVA_COLORS = ['var(--lime)', 'var(--amber)', 'var(--red)', 'var(--t2)']

function getInitials(name: string): string {
  if (!name) return '??'
  const parts = name.trim().split(/\s+/)
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

function getSquadChipLabel(squad: UserSquad): string {
  if (squad.is_service_responsible) {
    return `Resp. clientes / ${squad.name}`
  }

  if (squad.is_head) {
    return `Head / ${squad.name}`
  }

  if ((squad.member_role ?? '').toLowerCase() === 'leader') {
    return `${squad.name} / Lider`
  }

  return squad.name
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRow[]>([])
  const [manageableSquads, setManageableSquads] = useState<ManageableSquad[]>([])
  const [actorRole, setActorRole] = useState<AppRole>('agent')
  const [canCreateUser, setCanCreateUser] = useState(false)
  const [loading, setLoading] = useState(true)
  const [selectedSquadFilter, setSelectedSquadFilter] = useState('all')

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/users')
      const json = await res.json()
      setUsers(json.users ?? [])
      setManageableSquads(json.manageableSquads ?? [])
      setActorRole(json.actorRole ?? 'agent')
      setCanCreateUser(Boolean(json.canCreateUser))
    } catch {
      setUsers([])
      setManageableSquads([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchUsers()
  }, [fetchUsers])

  useEffect(() => {
    if (
      selectedSquadFilter !== 'all' &&
      !manageableSquads.some((squad) => squad.id === selectedSquadFilter)
    ) {
      setSelectedSquadFilter('all')
    }
  }, [manageableSquads, selectedSquadFilter])

  const filteredUsers = useMemo(() => {
    if (selectedSquadFilter === 'all') {
      return users
    }

    return users.filter((user) =>
      user.squads.some((squad) => squad.id === selectedSquadFilter)
    )
  }, [selectedSquadFilter, users])

  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuracao / permissoes</div>
          <h1 className="pg-title">USUARIOS</h1>
        </div>
        {canCreateUser ? (
          <CreateUserModal
            manageableSquads={manageableSquads}
            actorRole={actorRole}
            onUserCreated={fetchUsers}
          />
        ) : null}
      </div>

      <div className="pg-body">
        {loading ? (
          <div
            style={{
              padding: 32,
              textAlign: 'center',
              color: 'var(--t3)',
              fontFamily: 'var(--f-mono)',
              fontSize: 11,
            }}
          >
            Carregando...
          </div>
        ) : users.length === 0 ? (
          <div className="empty-state" style={{ padding: 48 }}>
            <div className="empty-code">Users</div>
            <div className="empty-label">Nenhum usuario cadastrado</div>
          </div>
        ) : (
          <div className="admin-users-stack">
            <div className="admin-users-toolbar">
              <div>
                <div className="admin-users-toolbar-label">Filtro por squad</div>
                <div className="admin-users-toolbar-copy">
                  Supervisores veem apenas seus atendentes. Admin e Master veem todos os usuarios.
                </div>
              </div>
              <Select
                value={selectedSquadFilter}
                onValueChange={setSelectedSquadFilter}
              >
                <SelectTrigger
                  className="admin-users-filter-select"
                  aria-label="Filtrar usuarios por squad"
                >
                  <SelectValue placeholder="Todos os squads permitidos" />
                </SelectTrigger>
                <SelectContent className="admin-users-filter-menu">
                  <SelectItem value="all">
                    Todos os squads permitidos
                  </SelectItem>
                  {manageableSquads.map((squad) => (
                    <SelectItem key={squad.id} value={squad.id}>
                      {squad.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="empty-state" style={{ padding: 48 }}>
                <div className="empty-code">Users</div>
                <div className="empty-label">Nenhum atendente neste filtro</div>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data-table admin-users-table">
                  <thead>
                    <tr>
                      <th>Usuario</th>
                      <th>Cargo</th>
                      <th>Grupo atual</th>
                      <th>Criado em</th>
                      <th style={{ width: 60, textAlign: 'right' }}>Acoes</th>
                    </tr>
                  </thead>
                  <tbody className="stagger">
                    {filteredUsers.map((user, idx) => {
                      const resolvedRole = resolveAppRole(user.role, user.email)

                      return (
                        <tr key={user.user_id}>
                          <td>
                            <div className="admin-users-identity">
                              <div
                                className="ava"
                                style={{
                                  borderColor: AVA_COLORS[idx % AVA_COLORS.length],
                                  color: AVA_COLORS[idx % AVA_COLORS.length],
                                }}
                              >
                                {getInitials(user.full_name || user.email)}
                              </div>
                              <div className="admin-users-identity-copy">
                                <div className="admin-users-name">{user.full_name || 'Usuario sem nome'}</div>
                                <div className="admin-users-email">{user.email || 'sem-email@local'}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className={`tag ${ROLE_TAG_CLASS[resolvedRole] || 'tag-muted'}`}>
                              {getRoleLabel(user.role, user.email)}
                            </span>
                          </td>
                          <td>
                            <div className="admin-users-squad-list">
                              {resolvedRole === 'admin' ? (
                                <span className="admin-users-squad-chip admin-users-squad-chip--all">
                                  Todos os squads
                                </span>
                              ) : user.squads.length > 0 ? (
                                user.squads.map((squad) => (
                                  <span
                                    key={`${user.user_id}-${squad.name}`}
                                    className={`admin-users-squad-chip ${
                                      squad.is_service_responsible
                                        ? 'admin-users-squad-chip--service'
                                        : squad.is_head
                                          ? 'admin-users-squad-chip--head'
                                          : 'admin-users-squad-chip--member'
                                    }`}
                                  >
                                    {getSquadChipLabel(squad)}
                                  </span>
                                ))
                              ) : (
                                <span className="admin-users-squad-empty">Sem squad vinculado</span>
                              )}
                            </div>
                          </td>
                          <td style={{ fontFamily: 'var(--f-mono)', fontSize: 12, color: 'var(--t3)' }}>
                            {new Date(user.created_at).toLocaleDateString('pt-BR')}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <EditUserModal
                              user={user}
                              manageableSquads={manageableSquads}
                              actorRole={actorRole}
                              onUserUpdated={fetchUsers}
                            />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
