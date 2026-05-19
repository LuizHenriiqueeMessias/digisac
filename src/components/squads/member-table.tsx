'use client'

import { useState, useTransition } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { removeMember, updateMemberRole } from '@/actions/squad-actions'

type Member = {
  squad_id: string
  user_id: string
  role: string
  profiles: {
    user_id: string
    full_name: string
  } | null
}

type MemberTableProps = {
  members: Member[]
  squadId: string
  readOnly?: boolean
}

function MemberRow({
  member,
  squadId,
}: {
  member: Member
  squadId: string
}) {
  const [isPending, startTransition] = useTransition()
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null)

  function handleRoleChange(newRole: 'leader' | 'agent') {
    startTransition(async () => {
      await updateMemberRole(squadId, member.user_id, newRole)
    })
  }

  function handleRemoveClick() {
    setRemoveTarget(member)
    setRemoveOpen(true)
  }

  function handleRemoveConfirm() {
    startTransition(async () => {
      await removeMember(squadId, member.user_id)
      setRemoveOpen(false)
      setRemoveTarget(null)
    })
  }

  return (
    <>
      <tr>
        <td>{member.profiles?.full_name ?? '—'}</td>
        <td>
          {member.role === 'leader' ? (
            <span className="tag tag-amber">Lider</span>
          ) : (
            <span className="tag tag-muted">Atendente</span>
          )}
        </td>
        <td style={{ textAlign: 'right' }}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="dot-btn" disabled={isPending}>···</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {member.role === 'agent' && (
                <DropdownMenuItem onClick={() => handleRoleChange('leader')}>
                  Tornar Lider
                </DropdownMenuItem>
              )}
              {member.role === 'leader' && (
                <DropdownMenuItem onClick={() => handleRoleChange('agent')}>
                  Tornar Atendente
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={handleRemoveClick}
              >
                Remover do Squad
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </td>
      </tr>

      <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover Membro?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{removeTarget?.profiles?.full_name}&quot; será removido do squad. O usuário perderá
              visibilidade das conversas deste squad.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRemoveConfirm}
              disabled={isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isPending ? 'Removendo...' : 'Remover'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function MemberTable({ members, squadId, readOnly = false }: MemberTableProps) {
  if (members.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 48 }}>
        <div className="empty-code">Squad</div>
        <div className="empty-label">Nenhum membro neste squad</div>
        <div className="empty-sub">Adicione o primeiro membro para que o squad possa atender conversas.</div>
      </div>
    )
  }

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Nome</th>
            <th>Função</th>
            {!readOnly && <th style={{ width: 60, textAlign: 'right' }}>Ações</th>}
          </tr>
        </thead>
        <tbody className="stagger">
          {members.map((member) =>
            readOnly ? (
              <tr key={member.user_id}>
                <td>{member.profiles?.full_name ?? '—'}</td>
                <td>
                  {member.role === 'leader' ? (
                    <span className="tag tag-amber">Lider</span>
                  ) : (
                    <span className="tag tag-muted">Atendente</span>
                  )}
                </td>
              </tr>
            ) : (
              <MemberRow key={member.user_id} member={member} squadId={squadId} />
            )
          )}
        </tbody>
      </table>
    </div>
  )
}
