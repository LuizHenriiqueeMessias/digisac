'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, PencilLine, RotateCcw } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { formatDirectContactPhone } from '@/lib/inbox/private-contact'
import type { ConversationWithContact } from '@/types/inbox'

interface ContactAliasDialogProps {
  userId: string
  conversationId: string
  contactName: string
  contactPhone: string
  onNameUpdated?: (nextDisplayName: string) => void
}

type AliasRouteResponse = {
  aliasName: string | null
  displayName: string
  contactId: string
  conversationId: string
}

function renameConversationContact(
  conversation: ConversationWithContact | null | undefined,
  conversationId: string,
  nextDisplayName: string
): ConversationWithContact | null | undefined {
  if (!conversation || conversation.id !== conversationId || !conversation.contact) {
    return conversation
  }

  return {
    ...conversation,
    contact: {
      ...conversation.contact,
      name: nextDisplayName,
    },
  }
}

function renameConversationContactInList(
  conversations: ConversationWithContact[] | undefined,
  conversationId: string,
  nextDisplayName: string
): ConversationWithContact[] | undefined {
  if (!conversations) {
    return conversations
  }

  let didChange = false

  const nextConversations = conversations.map((conversation) => {
    const nextConversation = renameConversationContact(conversation, conversationId, nextDisplayName)
    if (nextConversation !== conversation) {
      didChange = true
    }
    return nextConversation ?? conversation
  })

  return didChange ? nextConversations : conversations
}

export function ContactAliasDialog({
  userId,
  conversationId,
  contactName,
  contactPhone,
  onNameUpdated,
}: ContactAliasDialogProps) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [draftName, setDraftName] = useState(contactName)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const formattedPhone = useMemo(() => formatDirectContactPhone(contactPhone), [contactPhone])

  useEffect(() => {
    setDraftName(contactName)
  }, [contactName])

  useEffect(() => {
    if (!open) {
      setError('')
      setDraftName(contactName)
    }
  }, [contactName, open])

  const patchConversationCaches = (nextDisplayName: string) => {
    queryClient.setQueriesData<ConversationWithContact | null>(
      {
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[0] === 'conversation' &&
          query.queryKey[1] === userId &&
          query.queryKey[query.queryKey.length - 1] === conversationId,
      },
      (current) => renameConversationContact(current, conversationId, nextDisplayName)
    )

    queryClient.setQueriesData<ConversationWithContact[]>(
      {
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          (query.queryKey[0] === 'conversations' || query.queryKey[0] === 'conversations-search') &&
          query.queryKey[1] === userId,
      },
      (current) => renameConversationContactInList(current, conversationId, nextDisplayName)
    )
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    try {
      setIsSubmitting(true)
      setError('')

      const response = await fetch(`/api/conversations/${conversationId}/contact-alias`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aliasName: draftName.trim(),
        }),
      })

      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | AliasRouteResponse
        | null

      if (!response.ok || !payload || !('displayName' in payload)) {
        throw new Error(
          payload && 'error' in payload && payload.error
            ? payload.error
            : 'Nao foi possivel salvar o nome deste cliente.'
        )
      }

      patchConversationCaches(payload.displayName)
      onNameUpdated?.(payload.displayName)
      setOpen(false)
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Nao foi possivel salvar o nome deste cliente.'
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="thread-contact-alias-button">
          <PencilLine size={14} />
          <span>Editar nome</span>
        </button>
      </DialogTrigger>

      <DialogContent className="contact-alias-dialog">
        <DialogHeader>
          <DialogTitle className="contact-alias-dialog__title">Nome privado do cliente</DialogTitle>
          <DialogDescription className="contact-alias-dialog__description">
            Esse nome aparece apenas na sua conta do Elevax. Os outros usuarios continuam vendo o nome deles.
          </DialogDescription>
        </DialogHeader>

        <form className="contact-alias-form" onSubmit={handleSubmit}>
          <div className="contact-alias-card">
            <span className="contact-alias-card__label">Contato</span>
            <strong className="contact-alias-card__value">{formattedPhone}</strong>
          </div>

          <div className="contact-alias-field">
            <label htmlFor="contact-alias-name" className="contact-alias-label">
              Nome visivel so para voce
            </label>
            <input
              id="contact-alias-name"
              type="text"
              className="inp contact-alias-input"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              placeholder="Ex.: Cliente Financeiro"
              maxLength={80}
              autoComplete="off"
              disabled={isSubmitting}
            />
            <p className="contact-alias-hint">
              Se preferir, deixe vazio e salve para voltar ao nome padrao do contato.
            </p>
          </div>

          {error ? <p className="contact-alias-error">{error}</p> : null}

          <DialogFooter className="contact-alias-footer">
            <button
              type="button"
              className="btn btn-ghost contact-alias-reset"
              onClick={() => setDraftName('')}
              disabled={isSubmitting || draftName.trim().length === 0}
            >
              <RotateCcw size={14} />
              Usar padrao
            </button>
            <button type="submit" className="btn btn-primary contact-alias-save" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : null}
              Salvar nome
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
