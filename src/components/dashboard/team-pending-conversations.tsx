import Link from 'next/link'
import { ArrowRight, Inbox, MessageSquareReply } from 'lucide-react'
import type { TeamPendingConversation } from '@/lib/dashboard/team-pending'

interface TeamPendingConversationsProps {
  data: TeamPendingConversation[]
  selectedSquadId?: string
  selectedSquadName?: string
  selectedResponsibleName?: string
}

function formatWait(minutes: number): string {
  if (minutes < 60) {
    return `${minutes}m`
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}

function inboxHref(params: {
  squadId?: string
  conversationId?: string
  filter?: 'waiting' | 'late'
}): string {
  const searchParams = new URLSearchParams()
  if (params.squadId) searchParams.set('squad', params.squadId)
  if (params.filter) searchParams.set('filter', params.filter)
  if (params.conversationId) searchParams.set('conversation', params.conversationId)

  const query = searchParams.toString()
  return query ? `/inbox?${query}` : '/inbox'
}

export function TeamPendingConversations({
  data,
  selectedSquadId,
  selectedSquadName,
  selectedResponsibleName,
}: TeamPendingConversationsProps) {
  const scopeName = selectedResponsibleName
    ? `${selectedResponsibleName} em ${selectedSquadName ?? 'todos os teams'}`
    : selectedSquadName ?? 'todos os teams'
  const firstPending = data.find((conversation) => !conversation.isBacklog) ?? data[0]

  return (
    <section className="dashboard-action-panel">
      <div className="dashboard-action-copy">
        <span>Clientes sem resposta</span>
        <strong>
          {selectedResponsibleName ?? (selectedSquadName ? selectedSquadName : 'Prioridade geral dos teams')}
        </strong>
        <p>
          {data.length > 0
            ? `Comece pelos clientes do dia em ${scopeName}; backlog antigo fica separado.`
            : `Nenhum cliente aguardando resposta em ${scopeName}.`}
        </p>
      </div>

      <div className="dashboard-action-buttons">
        <Link
          className="dashboard-action-link"
          href={inboxHref({ squadId: selectedSquadId, filter: 'waiting' })}
        >
          <Inbox size={16} aria-hidden="true" />
          Abrir pendentes
        </Link>
        <Link
          className="dashboard-action-link"
          href={inboxHref({ squadId: selectedSquadId, filter: 'late' })}
        >
          <Inbox size={16} aria-hidden="true" />
          Abrir atrasadas
        </Link>
        {firstPending ? (
          <Link
            className="dashboard-action-link dashboard-action-link--primary"
            href={inboxHref({
              squadId: firstPending.squadId,
              conversationId: firstPending.conversationId,
              filter: 'waiting',
            })}
          >
            <MessageSquareReply size={16} aria-hidden="true" />
            Puxar mais antigo
          </Link>
        ) : null}
      </div>

      {data.length === 0 ? (
        <div className="dashboard-pending-empty">
          Tudo respondido agora.
        </div>
      ) : (
        <div className="dashboard-pending-list" aria-label="Clientes aguardando resposta">
          {data.map((conversation) => (
            <Link
              key={conversation.conversationId}
              className="dashboard-pending-row"
              href={inboxHref({
                squadId: conversation.squadId,
                conversationId: conversation.conversationId,
                filter: 'waiting',
              })}
            >
              <div>
                <strong>{conversation.contactName}</strong>
                <span>{conversation.squadName}</span>
              </div>
              <div className="dashboard-pending-meta">
                {conversation.isBacklog ? <small>backlog</small> : conversation.isCurrentLate ? <small>atrasada hoje</small> : null}
                {conversation.unreadCount > 0 ? <small>{conversation.unreadCount} nova(s)</small> : null}
                <b>{formatWait(conversation.businessWaitMinutes ?? conversation.waitingMinutes)}</b>
                <ArrowRight size={15} aria-hidden="true" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}
