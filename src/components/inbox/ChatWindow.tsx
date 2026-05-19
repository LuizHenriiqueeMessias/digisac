'use client'

import { ArrowRight, Clock3, Inbox, UsersRound } from 'lucide-react'
import { ElevaxLogo } from '@/components/brand/ElevaxLogo'
import type { AppRole } from '@/lib/auth/roles'
import { useInboxStore } from '@/lib/inbox/store'
import { getContactDisplayName, getSafeAvatarUrl } from '@/lib/group-utils'
import { MessageThread } from './MessageThread'
import type { ConversationWithContact } from '@/types/inbox'

interface ChatWindowProps {
  userId: string
  conversation: ConversationWithContact | null
  userRole: AppRole
  currentUserDisplayName?: string | null
}

function formatAverageWait(minutes: number | null): string {
  if (minutes === null) {
    return '--'
  }

  if (minutes < 60) {
    return `${minutes} min`
  }

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function getAverageWaitSignal(minutes: number | null): {
  className: string
  label: string
  helper: string
  isCritical: boolean
} {
  if (minutes === null) {
    return {
      className: '',
      label: 'Sem fila pendente',
      helper: 'Nenhum cliente aguardando no filtro atual.',
      isCritical: false,
    }
  }

  if (minutes >= 60) {
    return {
      className: 'empty-metric-card--sla-critical',
      label: 'SLA critico',
      helper: 'Acao imediata recomendada.',
      isCritical: true,
    }
  }

  if (minutes >= 30) {
    return {
      className: 'empty-metric-card--sla-watch',
      label: 'Atencao no SLA',
      helper: 'Priorize os badges amarelos e vermelhos.',
      isCritical: false,
    }
  }

  return {
    className: '',
    label: 'Fila saudavel',
    helper: 'Tempo medio dentro do esperado.',
    isCritical: false,
  }
}

export function ChatWindow({
  userId,
  conversation,
  userRole,
  currentUserDisplayName = null,
}: ChatWindowProps) {
  const activeConversationId = useInboxStore((state) => state.activeConversationId)
  const conversationStats = useInboxStore((state) => state.conversationStats)
  const setActiveConversation = useInboxStore((state) => state.setActiveConversation)
  const contactName = getContactDisplayName(
    conversation?.contact?.name,
    conversation?.contact?.phone
  )

  if (!activeConversationId || !conversation) {
    const averageWaitLabel = formatAverageWait(conversationStats.averageWaitMinutes)
    const averageWaitSignal = getAverageWaitSignal(conversationStats.averageWaitMinutes)
    const canPullNext = Boolean(conversationStats.nextWaitingConversationId)
    const waitingHelper =
      conversationStats.waiting === 0
        ? 'Nenhuma conversa aguardando.'
        : conversationStats.waiting === 1
          ? '1 conversa precisa retorno.'
          : `${conversationStats.waiting} conversas precisam retorno.`

    return (
      <div className="empty-state chat-panel-empty chat-panel-empty--clean">
        <div className="empty-logo-mark" aria-hidden="true">
          <ElevaxLogo variant="mark" />
        </div>
        <div className="empty-label">Elevax Web</div>
        <div className="empty-sub">
          Selecione uma conversa para abrir o atendimento. A fila continua atualizando em tempo real.
        </div>

        <div className="empty-status-strip" aria-label="Resumo rapido da inbox">
          <span>
            <Inbox size={15} aria-hidden="true" />
            {conversationStats.totalOpen} abertas
          </span>
          <span title={waitingHelper}>
            <Clock3 size={15} aria-hidden="true" />
            {conversationStats.waiting} aguardando
          </span>
          <span title={`${averageWaitSignal.label}. ${averageWaitSignal.helper}`}>
            <UsersRound size={15} aria-hidden="true" />
            {averageWaitLabel} medio
          </span>
        </div>

        <button
          type="button"
          className="empty-pull-next"
          disabled={!canPullNext}
          onClick={() => {
            if (conversationStats.nextWaitingConversationId) {
              setActiveConversation(conversationStats.nextWaitingConversationId)
            }
          }}
        >
          Puxar proximo
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    )
  }

  return (
    <div className="chat-window">
      <MessageThread
        key={conversation.id}
        userId={userId}
        conversationId={conversation.id}
        squadId={conversation.squad_id}
        currentSquadName={conversation.squad?.name ?? null}
        contactName={contactName}
        contactAvatarUrl={getSafeAvatarUrl(conversation.contact?.avatar_url)}
        contactPhone={conversation.contact?.phone ?? null}
        currentUserDisplayName={currentUserDisplayName}
        userRole={userRole}
        onBack={() => setActiveConversation(null)}
      />
    </div>
  )
}
