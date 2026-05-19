'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { deleteSquad } from '@/actions/squad-actions'
import { SquadForm } from '@/components/squads/squad-form'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type Squad = {
  id: string
  name: string
  squad_members: { count: number }[]
}

interface SquadTableProps {
  squads: Squad[]
  canManage: boolean
}

export function SquadTable({ squads, canManage }: SquadTableProps) {
  const [editingSquad, setEditingSquad] = useState<{ id: string; name: string } | null>(null)
  const [deletingSquad, setDeletingSquad] = useState<{ id: string; name: string } | null>(null)
  const [isPending, startTransition] = useTransition()
  const [deleteError, setDeleteError] = useState<string | null>(null)

  function handleDeleteConfirm() {
    if (!deletingSquad) return
    setDeleteError(null)
    startTransition(async () => {
      const result = await deleteSquad(deletingSquad.id)
      if (result.error) {
        setDeleteError(result.error)
      } else {
        setDeletingSquad(null)
      }
    })
  }

  if (squads.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 48 }}>
        <div className="empty-code">Squads</div>
        <div className="empty-label">Nenhum squad encontrado</div>
        <div className="empty-sub">Crie o primeiro squad para organizar sua equipe.</div>
      </div>
    )
  }

  return (
    <>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Membros</th>
              <th>Conversas Ativas</th>
              {canManage ? <th style={{ width: 60, textAlign: 'right' }}>Acoes</th> : null}
            </tr>
          </thead>
          <tbody className="stagger">
            {squads.map((squad) => (
              <tr key={squad.id}>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="ava">{squad.name.slice(0, 2).toUpperCase()}</div>
                    <span>{squad.name}</span>
                  </div>
                </td>
                <td style={{ fontFamily: 'var(--f-mono)', fontSize: 12 }}>
                  {squad.squad_members[0]?.count ?? 0}
                </td>
                <td>
                  <span className="nbadge">-</span>
                </td>
                {canManage ? (
                  <td style={{ textAlign: 'right' }}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="dot-btn">...</button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditingSquad({ id: squad.id, name: squad.name })}>
                          Editar
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={`/squads/${squad.id}/members`}>Gerenciar membros</Link>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => {
                            setDeleteError(null)
                            setDeletingSquad({ id: squad.id, name: squad.name })
                          }}
                        >
                          Excluir
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage && editingSquad ? (
        <SquadForm
          squad={editingSquad}
          open={true}
          onOpenChange={(open) => {
            if (!open) setEditingSquad(null)
          }}
        />
      ) : null}

      {canManage ? (
        <AlertDialog
          open={!!deletingSquad}
          onOpenChange={(open) => {
            if (!open && !isPending) {
              setDeletingSquad(null)
              setDeleteError(null)
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Excluir Squad?</AlertDialogTitle>
              <AlertDialogDescription>
                O squad &quot;{deletingSquad?.name}&quot; sera removido permanentemente. Todos os
                membros perderao acesso associado. Esta acao nao pode ser desfeita.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError ? (
              <p style={{ fontSize: 12, color: 'var(--red)', fontFamily: 'var(--f-mono)', padding: '0 4px' }}>
                {deleteError}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isPending}>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleDeleteConfirm}
                disabled={isPending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {isPending ? 'Excluindo...' : 'Excluir'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}
