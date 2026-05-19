'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Bell,
  BellOff,
  Check,
  ChevronDown,
  Pin,
  Tag,
  UserRound,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useInboxStore } from '@/lib/inbox/store'
import type { ConversationWithContact } from '@/types/inbox'

type ConversationSettingsMember = {
  userId: string
  fullName: string
  role: string | null
  isServiceResponsible?: boolean
  serviceResponsibleSquadIds?: string[]
}

type ConversationSettingsResponse = {
  conversationId: string
  isPinned: boolean
  isMuted: boolean
  assignedUserId: string | null
  assignedUserIds?: string[]
  assignedProfile: {
    userId: string
    fullName: string
  } | null
  assignedProfiles?: Array<{
    userId: string
    fullName: string
  }>
  assignableSquadId?: string | null
  assignableSquadName?: string | null
  usesServiceResponsibleRoster?: boolean
  canClearAssignee?: boolean
  members: ConversationSettingsMember[]
}

export type ConversationSettingsPatch = Partial<
  Pick<
    ConversationWithContact,
    'is_pinned' | 'is_muted' | 'assigned_user_id' | 'assigned_user_ids' | 'assigned_profile' | 'assigned_profiles'
  >
>

interface ConversationActionsMenuProps {
  conversation: ConversationWithContact
  onSettingsChange: (conversationId: string, patch: ConversationSettingsPatch) => void
}

function toConversationPatch(payload: ConversationSettingsResponse): ConversationSettingsPatch {
  const assignedProfiles = payload.assignedProfiles?.map((profile) => ({
    user_id: profile.userId,
    full_name: profile.fullName,
  })) ?? (
    payload.assignedProfile
      ? [{
          user_id: payload.assignedProfile.userId,
          full_name: payload.assignedProfile.fullName,
        }]
      : []
  )

  return {
    is_pinned: payload.isPinned,
    is_muted: payload.isMuted,
    assigned_user_id: payload.assignedUserId,
    assigned_user_ids: payload.assignedUserIds ?? assignedProfiles.map((profile) => profile.user_id),
    assigned_profile: assignedProfiles[0] ?? null,
    assigned_profiles: assignedProfiles,
  }
}

async function readResponse(response: Response): Promise<ConversationSettingsResponse> {
  const payload = (await response.json().catch(() => null)) as
    | (ConversationSettingsResponse & { error?: string })
    | null

  if (!response.ok || !payload) {
    throw new Error(payload?.error ?? 'Erro ao salvar opcoes da conversa.')
  }

  return payload
}

export function ConversationActionsMenu({
  conversation,
  onSettingsChange,
}: ConversationActionsMenuProps) {
  const squadFilter = useInboxStore((state) => state.squadFilter)
  const [isOpen, setIsOpen] = useState(false)
  const [settings, setSettings] = useState<ConversationSettingsResponse | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [isLoadingSettings, setIsLoadingSettings] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const effectivePinned = settings?.isPinned ?? conversation.is_pinned === true
  const effectiveMuted = settings?.isMuted ?? conversation.is_muted === true
  const effectiveAssignedUserIds = settings?.assignedUserIds ?? (
    conversation.assigned_user_ids?.length
      ? conversation.assigned_user_ids
      : conversation.assigned_user_id
        ? [conversation.assigned_user_id]
        : []
  )

  const loadSettings = useCallback(async () => {
    if (settings || isLoadingSettings) {
      return
    }

    setIsLoadingSettings(true)
    setSettingsError(null)
    try {
      const params = new URLSearchParams()
      if (squadFilter !== 'ALL') {
        params.set('squadFilter', squadFilter)
      }

      const response = await fetch(
        `/api/conversations/${conversation.id}/settings${params.size ? `?${params}` : ''}`
      )
      const payload = await readResponse(response)
      setSettings(payload)
      onSettingsChange(conversation.id, toConversationPatch(payload))
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Erro ao carregar atendentes.')
      import('sonner')
        .then(({ toast }) =>
          toast.error(error instanceof Error ? error.message : 'Erro ao carregar opcoes.')
        )
        .catch(() => undefined)
    } finally {
      setIsLoadingSettings(false)
    }
  }, [conversation.id, isLoadingSettings, onSettingsChange, settings, squadFilter])

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setIsOpen(nextOpen)
      if (nextOpen) {
        void loadSettings()
      }
    },
    [loadSettings]
  )

  const saveSettings = useCallback(
    async (patch: {
      isPinned?: boolean
      isMuted?: boolean
      assignedUserId?: string | null
      toggleAssignedUserId?: string
      clearAssignees?: boolean
    }) => {
      setIsSaving(true)
      try {
        const params = new URLSearchParams()
        if (squadFilter !== 'ALL') {
          params.set('squadFilter', squadFilter)
        }

        const response = await fetch(
          `/api/conversations/${conversation.id}/settings${params.size ? `?${params}` : ''}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          }
        )
        const payload = await readResponse(response)
        setSettings(payload)
        onSettingsChange(conversation.id, toConversationPatch(payload))
        if (patch.isPinned !== undefined || patch.isMuted !== undefined || patch.clearAssignees) {
          setIsOpen(false)
        }
      } catch (error) {
        import('sonner')
          .then(({ toast }) =>
            toast.error(error instanceof Error ? error.message : 'Erro ao salvar opcoes.')
          )
          .catch(() => undefined)
      } finally {
        setIsSaving(false)
      }
    },
    [conversation.id, onSettingsChange, squadFilter]
  )

  useEffect(() => {
    setSettings(null)
    setSettingsError(null)
  }, [conversation.id, squadFilter])

  return (
    <DropdownMenu open={isOpen} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="conv-row-menu-trigger"
          aria-label="Abrir opcoes da conversa"
          title="Opcoes da conversa"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <ChevronDown size={17} strokeWidth={2.3} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={-2}
        className="conv-row-menu"
        onClick={(event) => event.stopPropagation()}
      >
        <DropdownMenuLabel className="conv-row-menu-label">Conversa</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={isSaving}
          onSelect={(event) => {
            event.preventDefault()
            void saveSettings({ isMuted: !effectiveMuted })
          }}
          className="conv-row-menu-item"
        >
          {effectiveMuted ? <Bell size={17} /> : <BellOff size={17} />}
          {effectiveMuted ? 'Ativar notificacoes' : 'Silenciar notificacoes'}
          {effectiveMuted ? <Check className="conv-row-menu-check" size={15} /> : null}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isSaving}
          onSelect={(event) => {
            event.preventDefault()
            void saveSettings({ isPinned: !effectivePinned })
          }}
          className="conv-row-menu-item"
        >
          <Pin size={17} />
          {effectivePinned ? 'Desafixar conversa' : 'Fixar conversa'}
          {effectivePinned ? <Check className="conv-row-menu-check" size={15} /> : null}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            disabled={isSaving}
            className="conv-row-menu-item"
            onPointerEnter={() => void loadSettings()}
            onFocus={() => void loadSettings()}
            onClick={() => void loadSettings()}
          >
            <Tag size={17} />
            Tags
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent
              sideOffset={10}
              alignOffset={-8}
              collisionPadding={12}
              className="conv-row-menu conv-row-tag-menu"
              onClick={(event) => event.stopPropagation()}
            >
              <DropdownMenuLabel className="conv-row-menu-label">
                {settings?.assignableSquadName
                  ? settings.usesServiceResponsibleRoster
                    ? `Carteira - ${settings.assignableSquadName}`
                    : `Responsaveis - ${settings.assignableSquadName}`
                  : 'Responsaveis do squad'}
              </DropdownMenuLabel>
              {isLoadingSettings ? (
                <DropdownMenuItem disabled className="conv-row-menu-item conv-row-menu-item--sub">
                  Carregando atendentes...
                </DropdownMenuItem>
              ) : settingsError ? (
                <div className="conv-row-tags-error">
                  {settingsError}
                </div>
              ) : (
                <>
                  {settings?.canClearAssignee !== false ? (
                    <DropdownMenuItem
                      disabled={isSaving}
                      onSelect={(event) => {
                        event.preventDefault()
                        void saveSettings({ clearAssignees: true })
                      }}
                      className="conv-row-menu-item conv-row-menu-item--sub"
                    >
                      <UserRound size={17} />
                      Sem responsavel
                      {effectiveAssignedUserIds.length === 0 ? <Check className="conv-row-menu-check" size={15} /> : null}
                    </DropdownMenuItem>
                  ) : null}
                  {settings?.members.length ? (
                    settings.members.map((member) => (
                      <DropdownMenuItem
                        key={member.userId}
                        disabled={isSaving}
                        onSelect={(event) => {
                          event.preventDefault()
                          void saveSettings({ toggleAssignedUserId: member.userId })
                        }}
                        className="conv-row-menu-item conv-row-menu-item--sub"
                      >
                        <UserRound size={17} />
                        <span className="conv-row-menu-member">
                          <strong>{member.fullName}</strong>
                          <small>
                            {member.isServiceResponsible
                              ? 'Responsavel oficial'
                              : member.role === 'leader'
                                ? 'Lider'
                                : 'Atendente'}
                          </small>
                        </span>
                        {effectiveAssignedUserIds.includes(member.userId) ? (
                          <Check className="conv-row-menu-check" size={15} />
                        ) : null}
                      </DropdownMenuItem>
                    ))
                  ) : (
                    <div className="conv-row-tags-empty">
                      {settings?.usesServiceResponsibleRoster
                        ? 'Seu usuario nao esta como responsavel oficial deste squad.'
                        : 'Nenhum atendente encontrado neste squad.'}
                    </div>
                  )}
                </>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
