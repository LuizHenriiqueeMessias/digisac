'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Loader2, Plus } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar } from '@/components/ui/avatar'
import {
  formatDirectContactPhone,
  normalizeDirectContactPhone,
} from '@/lib/inbox/private-contact'
import { useInboxStore, type InboxScope } from '@/lib/inbox/store'
import type { ConversationWithContact } from '@/types/inbox'

interface NewPrivateConversationDialogProps {
  userId: string
  supportAccountId: string
  inboxScope: InboxScope
  availableSquads: Array<{ id: string; name: string }>
  currentSquadFilter: string | 'ALL'
}

type PrivateContactLookup = {
  found: boolean
  contact?: {
    id: string
    name: string
    phone: string
    avatar_url: string | null
  }
  previewContact?: {
    id: string
    name: string
    phone: string
    avatar_url: string | null
  }
  conversation?: ConversationWithContact | null
}

const COUNTRY_CODE_OPTIONS = [
  { value: '55', label: '+55 BR' },
  { value: '1', label: '+1 US' },
  { value: '54', label: '+54 AR' },
  { value: '595', label: '+595 PY' },
  { value: '56', label: '+56 CL' },
  { value: '57', label: '+57 CO' },
  { value: '351', label: '+351 PT' },
  { value: '34', label: '+34 ES' },
]

function normalizeSearchValue(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function conversationMatchesSearch(
  conversation: ConversationWithContact,
  searchTerm: string
): boolean {
  const normalizedSearch = normalizeSearchValue(searchTerm)

  if (!normalizedSearch) {
    return true
  }

  const normalizedName = normalizeSearchValue(conversation.contact?.name)
  const normalizedPhone = normalizeSearchValue(conversation.contact?.phone)

  return (
    normalizedName.includes(normalizedSearch) ||
    normalizedPhone.includes(normalizedSearch)
  )
}

function mergeConversationIntoList(
  current: ConversationWithContact[] | undefined,
  conversation: ConversationWithContact
): ConversationWithContact[] | undefined {
  if (!current) {
    return current
  }

  const merged = [conversation, ...current.filter((item) => item.id !== conversation.id)]
  return merged.slice(0, Math.max(1, current.length))
}

function sanitizePhoneDigits(value: string): string {
  return value.replace(/\D/g, '')
}

function buildNormalizedPhoneValue(
  countryCode: string,
  localPhone: string
): string | null {
  let localDigits = sanitizePhoneDigits(localPhone)

  if (!localDigits) {
    return null
  }

  if (localDigits.startsWith(countryCode) && localDigits.length > countryCode.length + 8) {
    localDigits = localDigits.slice(countryCode.length)
  }

  if (countryCode === '55') {
    localDigits = localDigits.slice(0, 11)

    if (localDigits.length < 10) {
      return null
    }

    return normalizeDirectContactPhone(`${countryCode}${localDigits}`)
  }

  const combinedPhone =
    localDigits.startsWith(countryCode) && localDigits.length > countryCode.length + 8
      ? localDigits
      : `${countryCode}${localDigits}`

  return normalizeDirectContactPhone(combinedPhone)
}

function formatPhoneInput(countryCode: string, rawValue: string): string {
  let digits = sanitizePhoneDigits(rawValue)

  if (!digits) {
    return ''
  }

  if (countryCode === '55') {
    if (digits.startsWith(countryCode) && digits.length > 11) {
      digits = digits.slice(countryCode.length)
    }

    digits = digits.slice(0, 11)

    if (digits.length <= 2) {
      return digits.length === 2 ? `(${digits})` : `(${digits}`
    }

    const ddd = digits.slice(0, 2)
    const subscriber = digits.slice(2)

    if (subscriber.length <= 4) {
      return `(${ddd}) ${subscriber}`
    }

    if (subscriber.length <= 8) {
      return `(${ddd}) ${subscriber.slice(0, 4)}-${subscriber.slice(4)}`
    }

    return `(${ddd}) ${subscriber.slice(0, 5)}-${subscriber.slice(5, 9)}`
  }

  return digits
}

export function NewPrivateConversationDialog({
  userId,
  supportAccountId,
  inboxScope,
  availableSquads,
  currentSquadFilter,
}: NewPrivateConversationDialogProps) {
  const router = useRouter()
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const setActiveConversation = useInboxStore((state) => state.setActiveConversation)
  const setSquadFilter = useInboxStore((state) => state.setSquadFilter)

  const [open, setOpen] = useState(false)
  const [contactName, setContactName] = useState('')
  const [countryCode, setCountryCode] = useState('55')
  const [localPhone, setLocalPhone] = useState('')
  const [squadId, setSquadId] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isLookingUpContact, setIsLookingUpContact] = useState(false)
  const [existingPrivateLookup, setExistingPrivateLookup] = useState<PrivateContactLookup | null>(null)

  const hasAvailableSquads = availableSquads.length > 0
  const selectedCountry = useMemo(
    () => COUNTRY_CODE_OPTIONS.find((option) => option.value === countryCode) ?? COUNTRY_CODE_OPTIONS[0],
    [countryCode]
  )
  const selectedSquadName = useMemo(
    () => availableSquads.find((squad) => squad.id === squadId)?.name ?? 'Selecionar squad',
    [availableSquads, squadId]
  )
  const selectedLookupSquadName = useMemo(
    () =>
      existingPrivateLookup?.conversation?.squad?.name ??
      availableSquads.find((squad) => squad.id === existingPrivateLookup?.conversation?.squad_id)?.name ??
      null,
    [availableSquads, existingPrivateLookup]
  )
  const lookupPreviewContact = useMemo(
    () => existingPrivateLookup?.contact ?? existingPrivateLookup?.previewContact ?? null,
    [existingPrivateLookup]
  )
  const formattedLookupPhone = useMemo(
    () => formatDirectContactPhone(lookupPreviewContact?.phone),
    [lookupPreviewContact]
  )
  const suggestedSquadId = useMemo(() => {
    if (
      currentSquadFilter !== 'ALL' &&
      availableSquads.some((squad) => squad.id === currentSquadFilter)
    ) {
      return currentSquadFilter
    }

    return availableSquads[0]?.id ?? ''
  }, [availableSquads, currentSquadFilter])

  useEffect(() => {
    if (!open) {
      return
    }

    setError('')
    setSquadId((current) => current || suggestedSquadId)
  }, [open, suggestedSquadId])

  const resetForm = () => {
    setContactName('')
    setCountryCode('55')
    setLocalPhone('')
    setSquadId(suggestedSquadId)
    setError('')
    setIsSubmitting(false)
    setIsLookingUpContact(false)
    setExistingPrivateLookup(null)
  }

  useEffect(() => {
    setLocalPhone((current) => formatPhoneInput(countryCode, current))
  }, [countryCode])

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)

    if (!nextOpen) {
      resetForm()
    }
  }

  const normalizedLookupPhone = useMemo(
    () => buildNormalizedPhoneValue(countryCode, localPhone),
    [countryCode, localPhone]
  )
  const newContactPreviewName = useMemo(() => {
    const trimmedName = contactName.trim()
    return trimmedName || lookupPreviewContact?.name || 'Novo contato'
  }, [contactName, lookupPreviewContact])

  const handleOpenConversation = (conversation: ConversationWithContact) => {
    queryClient.setQueryData(
      ['conversation', userId, supportAccountId, inboxScope, conversation.id],
      conversation
    )

    const cachedLists = queryClient.getQueriesData<ConversationWithContact[]>({
      predicate: (query) => {
        if (!Array.isArray(query.queryKey)) {
          return false
        }

        const [scopeKey, queryUserId, querySupportAccountId] = query.queryKey

        return (
          typeof scopeKey === 'string' &&
          (scopeKey === 'conversations' || scopeKey === 'conversations-search') &&
          queryUserId === userId &&
          querySupportAccountId === supportAccountId
        )
      },
    })

    for (const [queryKey, current] of cachedLists) {
      if (!Array.isArray(queryKey)) {
        continue
      }

      const [scopeKey, , , , querySquadFilter, querySearchTerm] = queryKey

      if (querySquadFilter !== 'ALL' && querySquadFilter !== conversation.squad_id) {
        continue
      }

      if (
        scopeKey === 'conversations-search' &&
        typeof querySearchTerm === 'string' &&
        !conversationMatchesSearch(conversation, querySearchTerm)
      ) {
        continue
      }

      queryClient.setQueryData(queryKey, mergeConversationIntoList(current, conversation))
    }

    if (currentSquadFilter !== 'ALL' && currentSquadFilter !== conversation.squad_id) {
      setSquadFilter(conversation.squad_id)
    }

    setOpen(false)
    resetForm()

    if (/^\/inbox\/[^/]+$/i.test(pathname)) {
      router.push(`/inbox/${conversation.id}`)
      return
    }

    setActiveConversation(conversation.id)
  }

  useEffect(() => {
    if (!open) {
      return
    }

    if (!normalizedLookupPhone || !squadId) {
      setExistingPrivateLookup(null)
      setIsLookingUpContact(false)
      return
    }

    let isActive = true
    setIsLookingUpContact(true)

    const timeoutId = window.setTimeout(() => {
      void fetch(
        `/api/inbox/private-conversations?phone=${encodeURIComponent(normalizedLookupPhone)}&squadId=${encodeURIComponent(squadId)}&supportAccountId=${encodeURIComponent(supportAccountId)}`
      )
        .then(async (response) => {
          const payload = (await response.json().catch(() => null)) as
            | ({ error?: string } & PrivateContactLookup)
            | null

          if (!response.ok) {
            throw new Error(payload?.error || 'Nao foi possivel verificar esse numero.')
          }

          if (!isActive) {
            return
          }

          setExistingPrivateLookup(payload?.found || payload?.previewContact ? payload : null)
        })
        .catch(() => {
          if (!isActive) {
            return
          }

          setExistingPrivateLookup(null)
        })
        .finally(() => {
          if (isActive) {
            setIsLookingUpContact(false)
          }
        })
    }, 320)

    return () => {
      isActive = false
      window.clearTimeout(timeoutId)
    }
  }, [normalizedLookupPhone, open, squadId, supportAccountId])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    if (!hasAvailableSquads) {
      setError('Voce precisa ter pelo menos um squad disponivel para abrir um privado.')
      return
    }

    const normalizedPhone = normalizedLookupPhone

    if (!normalizedPhone) {
      setError('Informe um numero valido com DDD.')
      return
    }

    if (!squadId) {
      setError('Selecione um squad para continuar.')
      return
    }

    try {
      setIsSubmitting(true)
      setError('')

      const response = await fetch('/api/inbox/private-conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactName,
          phone: normalizedPhone,
          squadId,
          supportAccountId,
        }),
      })

      const payload = (await response.json().catch(() => null)) as
        | { error?: string; conversation?: ConversationWithContact }
        | null

      if (!response.ok || !payload?.conversation) {
        throw new Error(payload?.error || 'Nao foi possivel abrir a conversa privada.')
      }

      handleOpenConversation(payload.conversation)
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Nao foi possivel abrir a conversa privada.'
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="btn btn-ghost conv-new-private-btn"
          disabled={!hasAvailableSquads}
          title={hasAvailableSquads ? 'Abrir nova conversa privada' : 'Nenhum squad disponivel'}
        >
          <Plus style={{ width: 14, height: 14 }} />
          Novo privado
        </button>
      </DialogTrigger>

      <DialogContent className="private-contact-dialog">
        <DialogHeader>
          <DialogTitle className="private-contact-dialog__title">
            Novo privado
          </DialogTitle>
          <DialogDescription className="private-contact-dialog__description">
            Cadastre um numero direto no Elevax e abra a conversa sem depender do telefone.
          </DialogDescription>
        </DialogHeader>

        <form className="private-contact-form" onSubmit={handleSubmit}>
          <div className="private-contact-field">
            <label htmlFor="private-contact-name" className="private-contact-label">
              Nome do contato
            </label>
            <input
              id="private-contact-name"
              type="text"
              className="inp private-contact-input"
              placeholder="Ex.: Cliente Financeiro"
              value={contactName}
              onChange={(event) => setContactName(event.target.value)}
              disabled={isSubmitting}
              autoComplete="off"
            />
          </div>

          <div className="private-contact-field">
            <label className="private-contact-label">
              Numero
            </label>
            <div className="private-contact-phone-row">
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={isSubmitting}>
                  <button
                    type="button"
                    className="private-contact-picker private-contact-country"
                    aria-label="Selecionar codigo do pais"
                  >
                    <span>{selectedCountry.label}</span>
                    <ChevronDown size={14} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="private-contact-menu private-contact-menu--country">
                  {COUNTRY_CODE_OPTIONS.map((option) => (
                    <DropdownMenuItem
                      key={option.value}
                      onSelect={() => setCountryCode(option.value)}
                      className="private-contact-menu__item"
                    >
                      <span>{option.label}</span>
                      {countryCode === option.value ? <Check size={14} className="private-contact-menu__check" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <input
                id="private-contact-phone"
                type="tel"
                className="inp private-contact-input private-contact-number"
                placeholder={countryCode === '55' ? '(11) 99999-9999' : 'Numero completo'}
                value={localPhone}
                onChange={(event) => setLocalPhone(formatPhoneInput(countryCode, event.target.value))}
                disabled={isSubmitting}
                autoComplete="off"
                inputMode="numeric"
              />
            </div>
            <p className="private-contact-hint">
              {countryCode === '55'
                ? 'Digite o numero com DDD. O campo organiza o formato automaticamente.'
                : 'Escolha o codigo do pais e informe o numero completo do cliente.'}
            </p>
          </div>

          {normalizedLookupPhone ? (
            <div className="private-contact-lookup" aria-live="polite">
              {isLookingUpContact ? (
                <div className="private-contact-lookup__state">
                  <Loader2 className="animate-spin" style={{ width: 14, height: 14 }} />
                  Verificando contato salvo...
                </div>
              ) : lookupPreviewContact ? (
                <div className="private-contact-lookup__card">
                  <div className="private-contact-lookup__identity">
                    <Avatar
                      name={newContactPreviewName}
                      src={lookupPreviewContact.avatar_url}
                      size="md"
                      fallbackType="person"
                    />
                    <div className="private-contact-lookup__copy">
                      <div className="private-contact-lookup__name">
                        {newContactPreviewName}
                      </div>
                      <div className="private-contact-lookup__phone">
                        {formattedLookupPhone}
                      </div>
                      {existingPrivateLookup?.conversation ? (
                        <div className="private-contact-lookup__status">
                          Conversa ja aberta
                          {selectedLookupSquadName ? ` em ${selectedLookupSquadName}` : ''}
                        </div>
                      ) : existingPrivateLookup?.previewContact ? (
                        <div className="private-contact-lookup__status">
                          Novo contato sera criado no Elevax
                        </div>
                      ) : (
                        <div className="private-contact-lookup__status">
                          Contato ja salvo no Elevax
                        </div>
                      )}
                    </div>
                  </div>
                  {existingPrivateLookup?.conversation ? (
                    <button
                      type="button"
                      className="btn btn-ghost private-contact-lookup__action"
                      onClick={() => handleOpenConversation(existingPrivateLookup.conversation!)}
                      disabled={isSubmitting}
                    >
                      Ir para o privado
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="private-contact-lookup__card private-contact-lookup__card--new">
                  <div className="private-contact-lookup__identity">
                    <Avatar
                      name={newContactPreviewName}
                      src={null}
                      size="md"
                      fallbackType="person"
                    />
                    <div className="private-contact-lookup__copy">
                      <div className="private-contact-lookup__name">
                        {newContactPreviewName}
                      </div>
                      <div className="private-contact-lookup__phone">
                        {formatDirectContactPhone(normalizedLookupPhone)}
                      </div>
                      <div className="private-contact-lookup__status">
                        Novo contato sera criado no Elevax
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          <div className="private-contact-field">
            <label htmlFor="private-contact-squad" className="private-contact-label">
              Squad
            </label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={isSubmitting || availableSquads.length <= 1}>
                <button
                  type="button"
                  className="private-contact-picker private-contact-select"
                  id="private-contact-squad"
                  aria-label="Selecionar squad"
                >
                  <span className="private-contact-picker__label">{selectedSquadName}</span>
                  <ChevronDown size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="private-contact-menu private-contact-menu--squad">
                {availableSquads.map((squad) => (
                  <DropdownMenuItem
                    key={squad.id}
                    onSelect={() => setSquadId(squad.id)}
                    className="private-contact-menu__item"
                  >
                    <span>{squad.name}</span>
                    {squadId === squad.id ? <Check size={14} className="private-contact-menu__check" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {error ? <p className="private-contact-error">{error}</p> : null}

          <DialogFooter className="private-contact-footer">
            <button type="button" className="btn btn-ghost" onClick={() => handleOpenChange(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting || !hasAvailableSquads}>
              {isSubmitting ? (
                <>
                  <Loader2 className="animate-spin" style={{ width: 14, height: 14 }} />
                  Abrindo...
                </>
              ) : (
                'Abrir conversa'
              )}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
