'use client'

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRightLeft } from 'lucide-react'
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  normalizeHeadTransferSquadName,
  type HeadTransferTarget,
} from '@/lib/inbox/head-transfer'

interface ConversationTransferControlProps {
  conversationId: string
  currentSquadName?: string | null
}

export function ConversationTransferControl({
  conversationId,
  currentSquadName = null,
}: ConversationTransferControlProps) {
  const queryClient = useQueryClient()
  const [pendingTarget, setPendingTarget] = useState<HeadTransferTarget | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const { data: targets = [] } = useQuery({
    queryKey: ['conversation-transfer-targets', conversationId],
    queryFn: async () => {
      const response = await fetch(`/api/conversations/${conversationId}/transfer`)

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return [] as HeadTransferTarget[]
        }

        throw new Error('Erro ao carregar grupos de destino.')
      }

      const payload = await response.json() as { targets?: HeadTransferTarget[] }
      return payload.targets ?? []
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const availableTargets = useMemo(() => {
    const normalizedCurrentSquad = normalizeHeadTransferSquadName(currentSquadName)

    return targets.filter(
      (target) => normalizeHeadTransferSquadName(target.squadName) !== normalizedCurrentSquad
    )
  }, [currentSquadName, targets])

  if (availableTargets.length === 0) {
    return null
  }

  async function handleConfirmTransfer() {
    if (!pendingTarget || isSubmitting) {
      return
    }

    setIsSubmitting(true)

    try {
      const response = await fetch(`/api/conversations/${conversationId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetSquadName: pendingTarget.squadName }),
      })

      const payload = await response.json().catch(() => ({ error: 'Erro ao mover cliente.' }))

      if (!response.ok) {
        throw new Error(
          typeof payload?.error === 'string' ? payload.error : 'Erro ao mover cliente.'
        )
      }

      await queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          ['conversations', 'conversations-search'].includes(String(query.queryKey[0] ?? '')),
      })
      await queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === 'conversation' &&
          query.queryKey[query.queryKey.length - 1] === conversationId,
      })
      await queryClient.invalidateQueries({
        queryKey: ['conversation-transfer-targets', conversationId],
        exact: true,
      })

      import('sonner')
        .then(({ toast }) => toast.success(`Cliente movido para ${pendingTarget.squadName}.`))
        .catch(() => {})
      setPendingTarget(null)
    } catch (error) {
      import('sonner')
        .then(({ toast }) =>
          toast.error(error instanceof Error ? error.message : 'Erro ao mover cliente.')
        )
        .catch(() => {})
    } finally {
      setIsSubmitting(false)
    }
  }

  const actionLabel =
    availableTargets.length === 1
      ? `Mover para ${availableTargets[0].squadName}`
      : 'Mover cliente'

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="thread-transfer-button"
            aria-label={actionLabel}
            title={actionLabel}
          >
            <ArrowRightLeft size={14} />
            <span>{actionLabel}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="thread-transfer-menu">
          {availableTargets.map((target) => (
            <DropdownMenuItem
              key={target.squadName}
              onSelect={() => setPendingTarget(target)}
            >
              <div className="thread-transfer-option">
                <span className="thread-transfer-option__title">{target.squadName}</span>
                <span className="thread-transfer-option__meta">Head: {target.headName}</span>
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        open={Boolean(pendingTarget)}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) {
            setPendingTarget(null)
          }
        }}
      >
        <AlertDialogContent className="transfer-confirm-dialog">
          <AlertDialogHeader className="transfer-confirm-dialog__header">
            <AlertDialogTitle className="transfer-confirm-dialog__title">
              Mover cliente para outro grupo?
            </AlertDialogTitle>
            <AlertDialogDescription className="transfer-confirm-dialog__description">
              {pendingTarget
                ? `Esta conversa atual e o grupo padrao do cliente passarao para ${pendingTarget.squadName}. As proximas mensagens tambem cairao nesse grupo.`
                : 'Escolha um grupo para continuar.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="transfer-confirm-dialog__footer">
            <AlertDialogCancel className="transfer-confirm-dialog__cancel" disabled={isSubmitting}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              className="transfer-confirm-dialog__confirm"
              onClick={handleConfirmTransfer}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Movendo...' : 'Confirmar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
