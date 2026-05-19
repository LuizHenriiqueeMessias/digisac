'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Forward, Search, Send, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Avatar } from '@/components/ui/avatar'
import type { AppRole } from '@/lib/auth/roles'
import { getContactDisplayName, getSafeAvatarUrl, isGroupPhone } from '@/lib/group-utils'
import { buildForwardMessagePayload, getForwardPreviewText } from '@/lib/inbox/message-forward'
import { fetchAgentConversations } from '@/lib/inbox/queries'
import type { InboxScope } from '@/lib/inbox/store'
import type { ConversationWithContact, MessageRow } from '@/types/inbox'

type ForwardTarget = {
  id: string
  name: string
  subtitle: string
  avatarUrl: string | null
  avatarFallbackType: 'person' | 'group'
}

interface ForwardMessageDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: MessageRow | null
  currentConversationId: string
  userId: string
  userRole?: AppRole
  inboxScope: InboxScope
  supportAccountId?: string | null
}

const FORWARD_SEARCH_LIMIT = 80

function getForwardTarget(conversation: ConversationWithContact): ForwardTarget {
  const contactPhone = conversation.contact?.phone ?? null
  const isGroup = isGroupPhone(contactPhone)
  const name = getContactDisplayName(conversation.contact?.name, contactPhone)
  const squadName = conversation.squad?.name?.trim()

  return {
    id: conversation.id,
    name,
    subtitle: squadName
      ? isGroup
        ? `Grupo / ${squadName}`
        : `Privado / ${squadName}`
      : isGroup
        ? 'Grupo'
        : 'Privado',
    avatarUrl: getSafeAvatarUrl(conversation.contact?.avatar_url),
    avatarFallbackType: isGroup ? 'group' : 'person',
  }
}

async function sendForwardedMessage(conversationId: string, message: MessageRow): Promise<MessageRow> {
  const payload = buildForwardMessagePayload(message)
  if (!payload) {
    throw new Error('Esta mensagem ainda nao pode ser encaminhada.')
  }

  const response = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...payload, forwarded: true }),
  })

  if (!response.ok) {
    const errorPayload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(errorPayload?.error ?? 'Falha ao encaminhar mensagem.')
  }

  return response.json() as Promise<MessageRow>
}

export function ForwardMessageDialog({
  open,
  onOpenChange,
  message,
  currentConversationId,
  userId,
  userRole,
  inboxScope,
  supportAccountId,
}: ForwardMessageDialogProps) {
  const queryClient = useQueryClient()
  const [searchTerm, setSearchTerm] = useState('')
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('')
  const [selectedTargets, setSelectedTargets] = useState<Record<string, ForwardTarget>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const effectiveScope = userRole === 'supervisor' ? inboxScope : 'ALL'
  const selectedTargetIds = useMemo(() => Object.keys(selectedTargets), [selectedTargets])
  const previewText = message ? getForwardPreviewText(message) : ''
  const canForward = Boolean(message && buildForwardMessagePayload(message))

  useEffect(() => {
    const timer = globalThis.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm)
    }, 250)

    return () => globalThis.clearTimeout(timer)
  }, [searchTerm])

  useEffect(() => {
    if (!open) {
      return
    }

    setSearchTerm('')
    setDebouncedSearchTerm('')
    setSelectedTargets({})
    setIsSubmitting(false)
  }, [message?.id, open])

  const { data: conversations = [], isFetching, isError, refetch } = useQuery({
    queryKey: ['forward-conversations', userId, supportAccountId, effectiveScope, debouncedSearchTerm],
    queryFn: () =>
      fetchAgentConversations(
        'ALL',
        debouncedSearchTerm,
        effectiveScope,
        FORWARD_SEARCH_LIMIT,
        supportAccountId,
        null,
        { includeEmptyPrivateConversations: true }
      ),
    enabled: open && canForward,
    staleTime: 20_000,
  })

  const targets = useMemo(
    () =>
      conversations
        .filter((conversation) => conversation.id !== currentConversationId)
        .map(getForwardTarget),
    [conversations, currentConversationId]
  )

  const toggleTarget = useCallback((target: ForwardTarget) => {
    setSelectedTargets((current) => {
      if (current[target.id]) {
        const next = { ...current }
        delete next[target.id]
        return next
      }

      return {
        ...current,
        [target.id]: target,
      }
    })
  }, [])

  const handleForward = useCallback(async () => {
    if (!message || selectedTargetIds.length === 0 || isSubmitting) {
      return
    }

    setIsSubmitting(true)

    const results = await Promise.allSettled(
      selectedTargetIds.map((targetId) => sendForwardedMessage(targetId, message))
    )
    const successCount = results.filter((result) => result.status === 'fulfilled').length
    const failedCount = results.length - successCount

    await queryClient.invalidateQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        ['conversations', 'conversations-search', 'conversation'].includes(String(query.queryKey[0] ?? '')) &&
        query.queryKey[1] === userId,
    })

    const { toast } = await import('sonner')
    if (successCount > 0 && failedCount === 0) {
      toast.success(
        successCount === 1
          ? 'Mensagem encaminhada.'
          : `${successCount} mensagens encaminhadas.`
      )
      onOpenChange(false)
    } else if (successCount > 0) {
      toast.warning(`${successCount} encaminhada(s), ${failedCount} falharam.`)
    } else {
      const firstError = results.find((result) => result.status === 'rejected')
      const reason =
        firstError?.status === 'rejected' && firstError.reason instanceof Error
          ? firstError.reason.message
          : 'Nao foi possivel encaminhar.'
      toast.error(reason)
    }

    setIsSubmitting(false)
  }, [isSubmitting, message, onOpenChange, queryClient, selectedTargetIds, userId])

  return (
    <Dialog open={open} onOpenChange={isSubmitting ? undefined : onOpenChange}>
      <DialogContent className="forward-dialog">
        <DialogHeader className="forward-dialog__header">
          <DialogTitle>Encaminhar mensagem</DialogTitle>
          <DialogDescription>
            Selecione uma ou mais conversas para enviar.
          </DialogDescription>
        </DialogHeader>

        <div className="forward-preview" aria-label="Mensagem selecionada">
          <Forward size={17} aria-hidden="true" />
          <p>{previewText}</p>
        </div>

        {!canForward ? (
          <div className="forward-feedback" role="alert">
            Figurinha ainda nao pode ser encaminhada por aqui.
          </div>
        ) : null}

        <label className="forward-search">
          <Search size={16} aria-hidden="true" />
          <input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar conversa, contato privado ou grupo"
            disabled={!canForward || isSubmitting}
          />
        </label>

        <div className="forward-selection-row">
          <span>
            {selectedTargetIds.length === 0
              ? 'Nenhuma conversa selecionada'
              : `${selectedTargetIds.length} conversa(s) selecionada(s)`}
          </span>
          {selectedTargetIds.length > 0 ? (
            <button
              type="button"
              onClick={() => setSelectedTargets({})}
              disabled={isSubmitting}
            >
              <X size={13} aria-hidden="true" />
              Limpar
            </button>
          ) : null}
        </div>

        <div className="forward-target-list" aria-live="polite">
          {isFetching ? (
            <p className="forward-empty">Carregando conversas...</p>
          ) : isError ? (
            <div className="forward-empty forward-empty--error">
              <span>Nao foi possivel carregar as conversas.</span>
              <button type="button" onClick={() => void refetch()}>
                Tentar novamente
              </button>
            </div>
          ) : targets.length === 0 ? (
            <p className="forward-empty">
              {debouncedSearchTerm ? 'Nenhuma conversa encontrada.' : 'Nenhuma outra conversa disponivel.'}
            </p>
          ) : (
            targets.map((target) => {
              const isSelected = Boolean(selectedTargets[target.id])

              return (
                <button
                  key={target.id}
                  type="button"
                  className={`forward-target ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => toggleTarget(target)}
                  aria-pressed={isSelected}
                  disabled={!canForward || isSubmitting}
                >
                  <Avatar
                    name={target.name}
                    src={target.avatarUrl}
                    alt={`Avatar de ${target.name}`}
                    size="sm"
                    fallbackType={target.avatarFallbackType}
                    className="forward-target__avatar"
                  />
                  <span className="forward-target__copy">
                    <strong>{target.name}</strong>
                    <small>{target.subtitle}</small>
                  </span>
                  <span className="forward-target__check" aria-hidden="true">
                    {isSelected ? <Check size={15} /> : null}
                  </span>
                </button>
              )
            })
          )}
        </div>

        <DialogFooter className="forward-footer">
          <button
            type="button"
            className="forward-cancel-button"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="forward-submit-button"
            onClick={() => void handleForward()}
            disabled={!canForward || selectedTargetIds.length === 0 || isSubmitting}
          >
            <Send size={15} aria-hidden="true" />
            {isSubmitting ? 'Encaminhando...' : 'Encaminhar'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
