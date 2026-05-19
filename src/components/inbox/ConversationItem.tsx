'use client'

import { memo, type KeyboardEvent } from 'react'
import { format, isToday, isYesterday } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { BellOff, Camera, Clock3, FileText, MessageCircle, Mic, Pin, Smile, UserRound, Video } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import {
  getContactDisplayName,
  getFallbackGroupDisplayName,
  getSafeAvatarUrl,
  isGroupPhone,
} from '@/lib/group-utils'
import {
  getConversationActivityTime,
  getWaitingElapsedCalendarDays,
  getWaitingElapsedMinutes,
} from '@/lib/inbox/conversation-priority'
import { getConversationPreviewParts } from '@/lib/inbox/message-format'
import { useInboxStore } from '@/lib/inbox/store'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'
import {
  ConversationActionsMenu,
  type ConversationSettingsPatch,
} from './ConversationActionsMenu'
import type { ConversationWithContact } from '@/types/inbox'

type WaitingState = {
  label: string
  severity: 'fresh' | 'warn' | 'danger'
}

interface ConversationItemProps {
  conversation: ConversationWithContact
  isActive: boolean
  fallbackUnreadCount: number
  onClick: () => void
  onSettingsChange: (conversationId: string, patch: ConversationSettingsPatch) => void
}

function getUnreadBadgeTone(unreadCount: number): string {
  if (unreadCount > 99 || unreadCount >= 15) {
    return 'nbadge--danger'
  }

  if (unreadCount >= 5) {
    return 'nbadge--warn'
  }

  return 'nbadge--ok'
}

function formatConversationTime(isoString: string | null): string {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (isToday(date)) return format(date, 'HH:mm')
  if (isYesterday(date)) return 'Ontem'
  return format(date, 'dd/MM', { locale: ptBR })
}

function getConversationActivityIso(conversation: ConversationWithContact): string | null {
  const activityTime = getConversationActivityTime(conversation)

  return activityTime > 0 ? new Date(activityTime).toISOString() : null
}

function getWaitingState(conversation: ConversationWithContact): WaitingState | null {
  const elapsedMinutes = getWaitingElapsedMinutes(conversation)
  if (elapsedMinutes === null) return null

  if (elapsedMinutes < 60) {
    return {
      label: `${elapsedMinutes}m`,
      severity: elapsedMinutes > 45 ? 'danger' : elapsedMinutes >= 15 ? 'warn' : 'fresh',
    }
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) {
    return {
      label: `${elapsedHours}h`,
      severity: 'danger',
    }
  }

  const elapsedCalendarDays = getWaitingElapsedCalendarDays(conversation)

  return {
    label: `${Math.max(1, elapsedCalendarDays ?? Math.floor(elapsedHours / 24))}d`,
    severity: 'danger',
  }
}

function getMediaPreview(
  mediaType: ConversationWithContact['last_message'][number]['media_type'] | undefined
) {
  switch (mediaType) {
    case 'image':
      return { label: 'Imagem', icon: Camera }
    case 'audio':
      return { label: 'Audio', icon: Mic }
    case 'video':
      return { label: 'Video', icon: Video }
    case 'document':
      return { label: 'Arquivo', icon: FileText }
    case 'sticker':
      return { label: 'Figurinha', icon: Smile }
    default:
      return null
  }
}

function getConversationContactName(conversation: ConversationWithContact): string {
  const displayName = getContactDisplayName(
    conversation.contact?.name,
    conversation.contact?.phone
  )

  if (displayName !== 'Grupo' || !isGroupPhone(conversation.contact?.phone)) {
    return displayName
  }

  return getFallbackGroupDisplayName(
    conversation.contact?.phone,
    conversation.support_account_id === TIKTOK_SUPPORT_ACCOUNT_ID
      ? 'TikTok'
      : conversation.support_account_id === ADSCALE_SUPPORT_ACCOUNT_ID
        ? 'ADSCALE'
        : null
  )
}

function ConversationItemComponent({
  conversation,
  isActive,
  fallbackUnreadCount,
  onClick,
  onSettingsChange,
}: ConversationItemProps) {
  const unreadCount = useInboxStore(
    (state) => state.unreadMap[conversation.id] ?? fallbackUnreadCount
  )
  const lastMessage = conversation.last_message?.[0]
  const timeStr = formatConversationTime(getConversationActivityIso(conversation))
  const isGroup = isGroupPhone(conversation.contact?.phone)
  const contactName = getConversationContactName(conversation)
  const avatarUrl = getSafeAvatarUrl(conversation.contact?.avatar_url)
  const previewParts = lastMessage
    ? getConversationPreviewParts(lastMessage, { showInboundSender: isGroup })
    : { senderPrefix: '', body: 'Sem mensagens', mediaFallbackLabel: '' }
  // Build the full string for the hover tooltip and accessibility, even
  // when the rendered body span is omitted to avoid the icon-label vs
  // body-label duplication described below.
  const previewText = `${previewParts.senderPrefix}${previewParts.body}`
  const waitingState = getWaitingState(conversation)
  const mediaPreview = getMediaPreview(lastMessage?.media_type)
  const MediaPreviewIcon = mediaPreview?.icon
  const assignedProfiles = conversation.assigned_profiles?.length
    ? conversation.assigned_profiles
    : conversation.assigned_profile
      ? [conversation.assigned_profile]
      : []
  const assignedNames = assignedProfiles
    .map((profile) => profile.full_name?.trim())
    .filter((name): name is string => Boolean(name))
  const assignedName = assignedNames[0] ?? null
  const assignedTagLabel = assignedNames.length > 1
    ? `${assignedNames[0]} +${assignedNames.length - 1}`
    : assignedName
  const assignedTagTitle = assignedNames.length > 0
    ? `Responsaveis: ${assignedNames.join(', ')}`
    : undefined

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }

    event.preventDefault()
    onClick()
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      className={`conv-item ${isActive ? 'active' : ''} ${unreadCount > 0 ? 'has-unread' : ''} ${conversation.is_pinned ? 'is-pinned' : ''} ${assignedName ? 'has-owner-tag' : ''}`}
      aria-pressed={isActive}
      title={contactName}
    >
      <Avatar
        name={contactName}
        src={avatarUrl}
        alt={`Avatar de ${contactName}`}
        size="md"
        fallbackType={isGroup ? 'group' : 'person'}
        className="conv-avatar"
      />

      <div className="conv-body">
        <div className="conv-copy">
          <span className="conv-name">{contactName}</span>
          <div className="conv-preview" title={previewText}>
            {previewParts.senderPrefix ? (
              <span className="conv-preview-sender">{previewParts.senderPrefix}</span>
            ) : null}
            {MediaPreviewIcon ? (
              <span className="conv-preview-media">
                <MediaPreviewIcon size={12} strokeWidth={2} aria-hidden="true" />
                {mediaPreview.label}
              </span>
            ) : null}
            {/* Hide the body span when it would just repeat the media label
                shown by the icon (e.g., "📷 IMAGEM Imagem"). Show it for
                captions or anything different from the fallback label. */}
            {previewParts.body && (!MediaPreviewIcon || previewParts.body !== previewParts.mediaFallbackLabel) ? (
              <span className="conv-preview-text">{previewParts.body}</span>
            ) : null}
          </div>
          {assignedTagLabel ? (
            <span className="conv-owner-tag" title={assignedTagTitle}>
              <UserRound size={11} strokeWidth={2.2} aria-hidden="true" />
              <span className="conv-owner-tag__name">{assignedTagLabel}</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="conv-meta">
        <span className="conv-time">{timeStr}</span>
        {unreadCount > 0 && (
          <span className={`nbadge ${getUnreadBadgeTone(unreadCount)}`}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
        <div className="conv-badges" aria-label="Metadados da conversa">
          {conversation.is_pinned ? (
            <span className="conv-state-badge" title="Conversa fixada">
              <Pin size={10} strokeWidth={2.2} aria-hidden="true" />
            </span>
          ) : null}
          {conversation.is_muted ? (
            <span className="conv-state-badge" title="Notificacoes silenciadas">
              <BellOff size={10} strokeWidth={2.2} aria-hidden="true" />
            </span>
          ) : null}
          <span className="conv-origin-badge conv-origin-badge--whatsapp" title="Canal WhatsApp">
            <MessageCircle size={10} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">WhatsApp</span>
          </span>
          {waitingState ? (
            <span
              className={`conv-wait-badge conv-wait-badge--${waitingState.severity}`}
              title={`${waitingState.label} aguardando resposta`}
            >
              <Clock3 size={10} strokeWidth={2} aria-hidden="true" />
              {waitingState.label}
            </span>
          ) : null}
        </div>
      </div>
      <ConversationActionsMenu
        conversation={conversation}
        onSettingsChange={onSettingsChange}
      />
    </div>
  )
}

export const ConversationItem = memo(
  ConversationItemComponent,
  (prevProps, nextProps) => {
    const prevLastMessage = prevProps.conversation.last_message?.[0]
    const nextLastMessage = nextProps.conversation.last_message?.[0]

    return (
      prevProps.isActive === nextProps.isActive &&
      prevProps.fallbackUnreadCount === nextProps.fallbackUnreadCount &&
      prevProps.conversation.id === nextProps.conversation.id &&
      prevProps.conversation.last_inbound_at === nextProps.conversation.last_inbound_at &&
      prevProps.conversation.last_outbound_at === nextProps.conversation.last_outbound_at &&
      prevProps.conversation.updated_at === nextProps.conversation.updated_at &&
      prevProps.conversation.is_pinned === nextProps.conversation.is_pinned &&
      prevProps.conversation.is_muted === nextProps.conversation.is_muted &&
      prevProps.conversation.assigned_user_id === nextProps.conversation.assigned_user_id &&
      (prevProps.conversation.assigned_user_ids ?? []).join('|') === (nextProps.conversation.assigned_user_ids ?? []).join('|') &&
      prevProps.conversation.assigned_profile?.full_name === nextProps.conversation.assigned_profile?.full_name &&
      (prevProps.conversation.assigned_profiles ?? []).map((profile) => profile.full_name).join('|') ===
        (nextProps.conversation.assigned_profiles ?? []).map((profile) => profile.full_name).join('|') &&
      prevProps.conversation.contact?.name === nextProps.conversation.contact?.name &&
      prevProps.conversation.contact?.phone === nextProps.conversation.contact?.phone &&
      prevProps.conversation.contact?.avatar_url === nextProps.conversation.contact?.avatar_url &&
      prevLastMessage?.external_id === nextLastMessage?.external_id &&
      prevLastMessage?.body === nextLastMessage?.body &&
      prevLastMessage?.created_at === nextLastMessage?.created_at &&
      prevLastMessage?.direction === nextLastMessage?.direction &&
      prevLastMessage?.media_type === nextLastMessage?.media_type &&
      prevLastMessage?.media_url === nextLastMessage?.media_url &&
      prevLastMessage?.sender_name === nextLastMessage?.sender_name
    )
  }
)
