'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, CalendarDays, FileText, Loader2, Search, Shield, Users } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Avatar } from '@/components/ui/avatar'
import { getSafeAvatarUrl, isGroupPhone } from '@/lib/group-utils'
import {
  normalizeDirectContactPhone,
  participantMatchesPrivateSearch,
  type PrivateContactParticipant,
} from '@/lib/inbox/private-contact'
import { useInboxStore } from '@/lib/inbox/store'

type GroupInfoData = {
  phone: string
  name: string
  avatarUrl?: string | null
  description?: string | null
  invitationLink?: string | null
  createdAt?: string | null
  participantCount?: number | null
  adminCount?: number | null
  owner?: {
    phone: string
    name?: string | null
  } | null
  settings?: {
    announcementsOnly?: boolean
    adminOnlySettings?: boolean
    requireAdminApproval?: boolean
    adminOnlyAddMember?: boolean
  } | null
}

type GroupInfoParticipant = PrivateContactParticipant & {
  lid?: string | null
  avatarUrl?: string | null
}

interface GroupInfoDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userId: string
  conversationId: string
  contactName: string
  contactPhone?: string | null
  contactAvatarUrl?: string | null
}

function formatPhone(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '')

  if (digits.length === 13) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`
  }

  if (digits.length === 12) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`
  }

  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  }

  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  }

  return value ?? 'Nao informado'
}

function formatDate(value: string | null | undefined): string {
  if (!value) return 'Nao informado'

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return 'Nao informado'
  }

  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function GroupInfoDrawer({
  open,
  onOpenChange,
  userId,
  conversationId,
  contactName,
  contactPhone = null,
  contactAvatarUrl = null,
}: GroupInfoDrawerProps) {
  const router = useRouter()
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const setActiveConversation = useInboxStore((state) => state.setActiveConversation)
  const [groupInfo, setGroupInfo] = useState<GroupInfoData | null>(null)
  const [participants, setParticipants] = useState<GroupInfoParticipant[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isParticipantsLoading, setIsParticipantsLoading] = useState(false)
  const [participantSearch, setParticipantSearch] = useState('')
  const [openingPrivatePhone, setOpeningPrivatePhone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [participantsError, setParticipantsError] = useState<string | null>(null)
  const isGroupConversation = isGroupPhone(contactPhone)

  useEffect(() => {
    if (open) {
      return
    }

    setParticipantSearch('')
    setOpeningPrivatePhone(null)
    setParticipantsError(null)
  }, [open])

  useEffect(() => {
    if (!open || !isGroupConversation) {
      return
    }

    const controller = new AbortController()

    const run = async () => {
      try {
        setIsLoading(true)
        setError(null)

        const response = await fetch(`/api/conversations/${conversationId}/group-info`, {
          signal: controller.signal,
          cache: 'no-store',
        })

        if (!response.ok) {
          throw new Error('Nao foi possivel carregar as informacoes do grupo.')
        }

        const payload = (await response.json()) as GroupInfoData
        setGroupInfo(payload)
      } catch (fetchError) {
        if (fetchError instanceof Error && fetchError.name === 'AbortError') {
          return
        }

        setError(fetchError instanceof Error ? fetchError.message : 'Erro ao carregar grupo.')
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    void run()

    return () => controller.abort()
  }, [conversationId, isGroupConversation, open])

  useEffect(() => {
    if (!open || !isGroupConversation) {
      return
    }

    const controller = new AbortController()

    const run = async () => {
      try {
        setIsParticipantsLoading(true)
        setParticipantsError(null)

        const response = await fetch(`/api/conversations/${conversationId}/participants`, {
          signal: controller.signal,
          cache: 'no-store',
        })

        if (!response.ok) {
          throw new Error('Nao foi possivel carregar os participantes do grupo.')
        }

        const payload = (await response.json()) as { participants?: GroupInfoParticipant[] }
        const normalizedParticipants = (payload.participants ?? [])
          .filter((participant) => Boolean(normalizeDirectContactPhone(participant.phone)))
          .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))

        setParticipants(normalizedParticipants)
      } catch (fetchError) {
        if (fetchError instanceof Error && fetchError.name === 'AbortError') {
          return
        }

        setParticipantsError(
          fetchError instanceof Error ? fetchError.message : 'Erro ao carregar participantes.'
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsParticipantsLoading(false)
        }
      }
    }

    void run()

    return () => controller.abort()
  }, [conversationId, isGroupConversation, open])

  const resolvedInfo = useMemo<GroupInfoData>(
    () => ({
      phone: contactPhone ?? '',
      name: groupInfo?.name ?? contactName,
      avatarUrl: groupInfo?.avatarUrl ?? contactAvatarUrl,
      description: groupInfo?.description ?? null,
      invitationLink: groupInfo?.invitationLink ?? null,
      createdAt: groupInfo?.createdAt ?? null,
      participantCount: groupInfo?.participantCount ?? null,
      adminCount: groupInfo?.adminCount ?? null,
      owner: groupInfo?.owner ?? null,
      settings: groupInfo?.settings ?? null,
    }),
    [contactAvatarUrl, contactName, contactPhone, groupInfo]
  )

  const filteredParticipants = useMemo(
    () => participants.filter((participant) => participantMatchesPrivateSearch(participant, participantSearch)),
    [participantSearch, participants]
  )

  const activeSettings = [
    resolvedInfo.settings?.announcementsOnly ? 'Somente admins enviam mensagens' : null,
    resolvedInfo.settings?.adminOnlySettings ? 'Somente admins alteram configuracoes' : null,
    resolvedInfo.settings?.requireAdminApproval ? 'Entrada depende de aprovacao' : null,
    resolvedInfo.settings?.adminOnlyAddMember ? 'Somente admins adicionam membros' : null,
  ].filter((value): value is string => Boolean(value))

  if (!isGroupConversation) {
    return null
  }

  const handleOpenPrivate = async (participant: GroupInfoParticipant) => {
    const normalizedPhone = normalizeDirectContactPhone(participant.phone)

    if (!normalizedPhone) {
      return
    }

    try {
      setOpeningPrivatePhone(normalizedPhone)

      const response = await fetch(`/api/conversations/${conversationId}/private-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participantPhone: participant.phone,
          participantName: participant.name,
          participantAvatarUrl: participant.avatarUrl ?? null,
        }),
      })

      const payload = (await response.json().catch(() => null)) as
        | { conversationId?: string; error?: string }
        | null

      if (!response.ok || !payload?.conversationId) {
        throw new Error(payload?.error || 'Nao foi possivel abrir o privado desse participante.')
      }

      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            ['conversations', 'conversations-search', 'conversation'].includes(
              String(query.queryKey[0] ?? '')
            ) &&
            query.queryKey[1] === userId,
        }),
        queryClient.invalidateQueries({
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            String(query.queryKey[0] ?? '') === 'messages' &&
            query.queryKey[1] === userId &&
            query.queryKey[query.queryKey.length - 1] === payload.conversationId,
        }),
      ])

      onOpenChange(false)

      if (/^\/inbox\/[^/]+$/i.test(pathname)) {
        router.push(`/inbox/${payload.conversationId}`)
        return
      }

      setActiveConversation(payload.conversationId)
    } catch (openPrivateError) {
      const message =
        openPrivateError instanceof Error
          ? openPrivateError.message
          : 'Nao foi possivel abrir o privado desse participante.'

      import('sonner')
        .then(({ toast }) => toast.error(message))
        .catch(() => {})
    } finally {
      setOpeningPrivatePhone(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="group-info-drawer left-auto right-0 top-0 h-[100dvh] w-[min(92vw,560px)] max-w-[560px] translate-x-0 translate-y-0 rounded-none border-l border-white/8 bg-transparent p-0 shadow-none sm:w-[min(88vw,560px)] sm:max-w-[560px]">
        <div className="group-info-drawer__surface">
          <DialogHeader className="group-info-header">
            <div className="group-info-header__identity">
              <Avatar
                name={resolvedInfo.name}
                src={getSafeAvatarUrl(resolvedInfo.avatarUrl)}
                alt={`Avatar de ${resolvedInfo.name}`}
                size="lg"
                fallbackType="group"
                className="group-info-header__avatar"
              />

              <div className="group-info-header__copy">
                <DialogTitle className="group-info-header__title">{resolvedInfo.name}</DialogTitle>
                <DialogDescription className="group-info-header__subtitle">
                  Informacoes do grupo
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="group-info-body">
            {isLoading ? (
              <div className="group-info-empty">Carregando informacoes do grupo...</div>
            ) : null}

            {!isLoading && error ? (
              <div className="group-info-empty">{error}</div>
            ) : null}

            {!isLoading && !error ? (
              <>
                <section className="group-info-card group-info-card--description">
                  <div className="group-info-card__eyebrow">Descricao do grupo</div>
                  <div className="group-info-description-scroll">
                    <div className="group-info-description">
                      {resolvedInfo.description?.trim() ? resolvedInfo.description : 'Este grupo nao possui descricao.'}
                    </div>
                  </div>
                </section>

                <section className="group-info-card">
                  <div className="group-info-card__eyebrow">Resumo</div>
                  <div className="group-info-stats">
                    <div className="group-info-stat">
                      <Users size={15} />
                      <div>
                        <span className="group-info-stat__label">Participantes</span>
                        <strong>{resolvedInfo.participantCount ?? '—'}</strong>
                      </div>
                    </div>
                    <div className="group-info-stat">
                      <Shield size={15} />
                      <div>
                        <span className="group-info-stat__label">Admins</span>
                        <strong>{resolvedInfo.adminCount ?? '—'}</strong>
                      </div>
                    </div>
                    <div className="group-info-stat">
                      <CalendarDays size={15} />
                      <div>
                        <span className="group-info-stat__label">Criado em</span>
                        <strong>{formatDate(resolvedInfo.createdAt)}</strong>
                      </div>
                    </div>
                    <div className="group-info-stat">
                      <FileText size={15} />
                      <div>
                        <span className="group-info-stat__label">ID do grupo</span>
                        <strong>{resolvedInfo.phone || '—'}</strong>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="group-info-card">
                  <div className="group-info-card__eyebrow">Conversar no privado</div>
                  <div className="group-info-private-copy">
                    Escolha um participante para abrir a conversa individual normal da inbox.
                  </div>

                  <label className="group-info-search" htmlFor="group-private-search">
                    <Search size={14} />
                    <input
                      id="group-private-search"
                      type="text"
                      value={participantSearch}
                      onChange={(event) => setParticipantSearch(event.target.value)}
                      placeholder="Buscar participante..."
                    />
                  </label>

                  {isParticipantsLoading ? (
                    <div className="group-info-empty group-info-empty--inline">
                      Carregando participantes...
                    </div>
                  ) : null}

                  {!isParticipantsLoading && participantsError ? (
                    <div className="group-info-empty group-info-empty--inline">
                      {participantsError}
                    </div>
                  ) : null}

                  {!isParticipantsLoading && !participantsError ? (
                    filteredParticipants.length > 0 ? (
                      <div className="group-info-participants">
                        {filteredParticipants.map((participant) => {
                          const participantPhone = normalizeDirectContactPhone(participant.phone) ?? participant.phone
                          const isOpening = openingPrivatePhone === participantPhone

                          return (
                            <div key={`${participant.phone}:${participant.lid ?? 'direct'}`} className="group-info-participant">
                              <div className="group-info-participant__identity">
                                <Avatar
                                  name={participant.name}
                                  src={getSafeAvatarUrl(participant.avatarUrl)}
                                  alt={`Avatar de ${participant.name}`}
                                  size="sm"
                                  fallbackType="person"
                                />

                                <div className="group-info-participant__copy">
                                  <strong>{participant.name}</strong>
                                  <span>{formatPhone(participantPhone)}</span>
                                </div>
                              </div>

                              <button
                                type="button"
                                className="group-info-private-action"
                                onClick={() => void handleOpenPrivate(participant)}
                                disabled={Boolean(openingPrivatePhone)}
                              >
                                {isOpening ? <Loader2 size={14} className="group-info-private-action__spinner" /> : null}
                                <span>{isOpening ? 'Abrindo...' : 'Abrir privado'}</span>
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="group-info-empty group-info-empty--inline">
                        Nenhum participante encontrado para esse termo.
                      </div>
                    )
                  ) : null}
                </section>

                <section className="group-info-card">
                  <div className="group-info-card__eyebrow">Administrador principal</div>
                  <div className="group-info-owner">
                    <div className="group-info-owner__name">
                      {resolvedInfo.owner?.name?.trim() || 'Numero nao identificado'}
                    </div>
                    <div className="group-info-owner__phone">
                      {resolvedInfo.owner?.phone ? formatPhone(resolvedInfo.owner.phone) : 'Nao informado'}
                    </div>
                  </div>
                </section>

                {resolvedInfo.invitationLink ? (
                  <section className="group-info-card">
                    <div className="group-info-card__eyebrow">Link do grupo</div>
                    <a
                      href={resolvedInfo.invitationLink}
                      target="_blank"
                      rel="noreferrer"
                      className="group-info-link"
                    >
                      <span>Abrir link de convite</span>
                      <ArrowUpRight size={14} />
                    </a>
                  </section>
                ) : null}

                {activeSettings.length > 0 ? (
                  <section className="group-info-card">
                    <div className="group-info-card__eyebrow">Configuracoes</div>
                    <div className="group-info-tags">
                      {activeSettings.map((item) => (
                        <span key={item} className="group-info-tag">
                          {item}
                        </span>
                      ))}
                    </div>
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
