'use client'
/* eslint-disable @next/next/no-img-element */

import { memo, useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, KeyboardEvent, MouseEvent, PointerEvent, ReactNode, WheelEvent } from 'react'
import dynamic from 'next/dynamic'
import { format } from 'date-fns'
import { CornerUpLeft, Download, ExternalLink, Forward, Minus, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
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
import { Avatar } from '@/components/ui/avatar'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import { DeliveryStatusIcon } from './DeliveryStatusIcon'

const AudioMessagePlayer = dynamic(
  () => import('./AudioMessagePlayer').then((module) => module.AudioMessagePlayer),
  { ssr: false }
)
const StickerMessageMedia = dynamic(
  () => import('./StickerMessageMedia').then((module) => module.StickerMessageMedia),
  { ssr: false }
)
import {
  buildReplyTarget,
  getMentionLookupKeys,
  getOutboundPrefixSender,
  getMessageSenderLabel,
  isStickerMessage,
  parseMessageBody,
  resolveMentionDisplay,
  type ReplyTarget,
} from '@/lib/inbox/message-format'
import {
  getEditableMessageText,
  getMessageEditBlockReason,
  validateEditedMessageText,
} from '@/lib/inbox/message-edit'
import { getEmojiOnlyFontSize } from '@/lib/inbox/emoji-only'
import { isForwardableMessage } from '@/lib/inbox/message-forward'
import {
  getHeadTransferTargetForHeadName,
  normalizeHeadTransferSquadName,
} from '@/lib/inbox/head-transfer'
import type { MessageRow } from '@/types/inbox'

interface MessageBubbleProps {
  message: MessageRow
  fallbackSenderName: string
  onReply: (replyTarget: ReplyTarget) => void
  onForward?: (message: MessageRow) => void
  onQuotedMessageClick?: (message: MessageRow) => void
  onDelete?: (message: MessageRow) => Promise<void> | void
  onEdit?: (message: MessageRow, text: string) => Promise<void> | void
  avatarName?: string
  avatarUrl?: string | null
  avatarFallbackType?: 'person' | 'group'
  mentionDisplayNames?: Record<string, string>
  currentUserDisplayName?: string | null
  currentSquadName?: string | null
  isGroupedWithPrevious?: boolean
  isGroupedWithNext?: boolean
  senderColor?: string
  senderNameOverride?: string | null
  replySenderNameOverride?: string | null
  mentionProfiles?: Record<string, MentionProfile>
}

export type MentionProfile = {
  displayName: string
  phone?: string | null
  avatarUrl?: string | null
}

const MIN_MEDIA_PREVIEW_SCALE = 1
const MAX_MEDIA_PREVIEW_SCALE = 4
const MEDIA_PREVIEW_SCALE_STEP = 0.5
const EXTENSION_BY_MIME_LIKE_SUFFIX: Record<string, string> = {
  'msword': 'doc',
  'vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'vnd.ms-excel': 'xls',
  'vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'vnd.ms-powerpoint': 'ppt',
  'vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

type MediaPreviewTransform = {
  scale: number
  x: number
  y: number
}

type MediaPreviewDragState = {
  pointerId: number
  startClientX: number
  startClientY: number
  initialX: number
  initialY: number
  hasMoved: boolean
}

function getResetMediaPreviewTransform(): MediaPreviewTransform {
  return { scale: MIN_MEDIA_PREVIEW_SCALE, x: 0, y: 0 }
}

function clampMediaPreviewScale(scale: number): number {
  return Math.min(MAX_MEDIA_PREVIEW_SCALE, Math.max(MIN_MEDIA_PREVIEW_SCALE, Number(scale.toFixed(2))))
}

function clampMediaPreviewOffset(value: number, maxOffset: number): number {
  if (maxOffset <= 0) {
    return 0
  }

  return Math.min(maxOffset, Math.max(-maxOffset, value))
}

function getNextMediaPreviewClickScale(currentScale: number): number {
  if (currentScale < 1.75) {
    return 2
  }

  if (currentScale < 2.75) {
    return 3
  }

  if (currentScale < MAX_MEDIA_PREVIEW_SCALE) {
    return MAX_MEDIA_PREVIEW_SCALE
  }

  return MIN_MEDIA_PREVIEW_SCALE
}

function normalizeDirection(direction: string | null | undefined): 'outbound' | 'inbound' | null {
  const normalized = direction?.trim().toLowerCase()
  if (normalized === 'outbound' || normalized === 'inbound') {
    return normalized
  }
  return null
}

function inferOutboundFromMessage(message: MessageRow): boolean {
  const normalizedDirection = normalizeDirection(message.direction)
  if (normalizedDirection) {
    return normalizedDirection === 'outbound'
  }

  const senderName = message.sender_name?.trim()
  const body = message.body?.trim() ?? ''

  if (!senderName || !body) {
    return false
  }

  return body.startsWith(`*${senderName}:*`)
}

function normalizeSenderDisplayPart(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function isGenericTeamSenderName(value: string): boolean {
  const normalized = value.toLowerCase()
  return (
    normalized === 'time operacional' ||
    normalized === 'operacional' ||
    normalized === 'time de atendimento' ||
    normalized === 'atendimento'
  )
}

function buildOutboundSenderDisplayName(senderName: string | null | undefined): string | null {
  const normalizedSenderName = normalizeSenderDisplayPart(senderName)

  if (!normalizedSenderName) {
    return null
  }

  const displaySenderName = isGenericTeamSenderName(normalizedSenderName) ? 'Atendente' : normalizedSenderName

  return displaySenderName
}

function normalizeSenderIdentity(value: string | null | undefined): string {
  return normalizeSenderDisplayPart(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function namesReferToSameSender(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const normalizedLeft = normalizeSenderIdentity(left)
  const normalizedRight = normalizeSenderIdentity(right)

  if (!normalizedLeft || !normalizedRight) {
    return false
  }

  return (
    normalizedLeft === normalizedRight ||
    normalizedLeft.includes(normalizedRight) ||
    normalizedRight.includes(normalizedLeft)
  )
}

function splitSenderLabelParts(value: string | null | undefined): string[] {
  return normalizeSenderDisplayPart(value)
    .split('/')
    .map((part) => normalizeSenderDisplayPart(part))
    .filter(Boolean)
}

function stripConversationSquadSuffix(
  senderName: string | null | undefined,
  currentSquadName?: string | null
): string | null {
  const normalizedSenderName = normalizeSenderDisplayPart(senderName)
  const normalizedCurrentSquad = normalizeHeadTransferSquadName(currentSquadName)

  if (!normalizedSenderName || !normalizedCurrentSquad) {
    return normalizedSenderName || null
  }

  const parts = splitSenderLabelParts(normalizedSenderName)

  if (parts.length < 3) {
    return normalizedSenderName
  }

  const lastPart = parts[parts.length - 1]
  if (normalizeHeadTransferSquadName(lastPart) !== normalizedCurrentSquad) {
    return normalizedSenderName
  }

  return parts.slice(0, -1).join(' / ')
}

function applyKnownHeadSquad(senderName: string | null | undefined): string | null {
  const normalizedSenderName = normalizeSenderDisplayPart(senderName)
  if (!normalizedSenderName) {
    return null
  }

  const parts = splitSenderLabelParts(normalizedSenderName)
  const headName = parts[0] ?? normalizedSenderName
  const knownTarget = getHeadTransferTargetForHeadName(headName)

  if (!knownTarget) {
    return normalizedSenderName
  }

  return `${knownTarget.headName} / ${knownTarget.squadName}`
}

function normalizeOutboundSenderDisplayName(
  senderName: string | null | undefined,
  currentSquadName?: string | null
): string | null {
  const strippedSenderName = stripConversationSquadSuffix(senderName, currentSquadName)
  return applyKnownHeadSquad(strippedSenderName)
}

function isPendingMessage(message: MessageRow): boolean {
  return message.status?.trim().toLowerCase() === 'pending'
}

function getVisibleSenderName(
  message: MessageRow,
  isOutbound: boolean,
  currentUserDisplayName?: string | null,
  currentSquadName?: string | null
): string | null {
  if (!isOutbound) {
    return normalizeSenderDisplayPart(message.sender_name) || null
  }

  const persistedSenderName = normalizeOutboundSenderDisplayName(
    buildOutboundSenderDisplayName(message.sender_name),
    currentSquadName
  )
  const bodySenderName = normalizeOutboundSenderDisplayName(
    buildOutboundSenderDisplayName(getOutboundPrefixSender(message.body)),
    currentSquadName
  )
  const currentUserSenderName = normalizeOutboundSenderDisplayName(
    buildOutboundSenderDisplayName(currentUserDisplayName),
    currentSquadName
  )

  if (bodySenderName && persistedSenderName && !namesReferToSameSender(persistedSenderName, bodySenderName)) {
    return bodySenderName
  }

  if (persistedSenderName || bodySenderName) {
    return persistedSenderName || bodySenderName
  }

  if (isPendingMessage(message)) {
    return currentUserSenderName || 'Voce'
  }

  return 'Atendente'
}

export const WHATSAPP_SENDER_COLORS = [
  '#53bdeb',
  '#35cd96',
  '#ff8a65',
  '#c084fc',
  '#f06292',
  '#4fc3f7',
  '#ffd166',
  '#a3e635',
  '#fb7185',
  '#38bdf8',
  '#f59e0b',
  '#2dd4bf',
  '#ffb4a2',
  '#bdb2ff',
  '#80ed99',
  '#ffafcc',
  '#90dbf4',
  '#f6bd60',
  '#b8f2e6',
  '#f28482',
  '#84a59d',
  '#e879f9',
  '#7dd3fc',
  '#bef264',
]

export function getStableSenderColor(value: string | null | undefined): string {
  const normalized = normalizeSenderDisplayPart(value).toLowerCase()
  if (!normalized) {
    return WHATSAPP_SENDER_COLORS[0]
  }

  let hash = 0
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0
  }

  return WHATSAPP_SENDER_COLORS[hash % WHATSAPP_SENDER_COLORS.length]
}

function renderBodyWithMentions(
  text: string,
  mentionDisplayNames?: Record<string, string>,
  currentUserDisplayName?: string | null,
  mentionProfiles?: Record<string, MentionProfile>,
  onMentionClick?: (profile: MentionProfile) => void
) {
  const parts = text.split(/(https?:\/\/[^\s<]+|www\.[^\s<]+)/g)

  function splitTrailingPunctuation(value: string): { href: string; trailing: string } {
    const match = value.match(/^(.*?)([),.!?;:]+)?$/)

    return {
      href: match?.[1] ?? value,
      trailing: match?.[2] ?? '',
    }
  }

  function splitMentionToken(value: string): { rawValue: string; trailing: string } {
    const rawWithPunctuation = value.trim().replace(/^@+/, '')
    const match = rawWithPunctuation.match(/^(.*?)([),.!?;:]+)?$/)

    return {
      rawValue: match?.[1] ?? rawWithPunctuation,
      trailing: match?.[2] ?? '',
    }
  }

  function getMentionProfileForRawValue(rawValue: string): MentionProfile | null {
    for (const key of getMentionLookupKeys(rawValue)) {
      const profile = mentionProfiles?.[key]
      if (profile) {
        return profile
      }
    }

    return null
  }

  function getKnownMentionDisplayNames(): string[] {
    const names = new Set<string>()

    Object.values(mentionDisplayNames ?? {}).forEach((displayName) => {
      const trimmed = displayName.trim()
      if (trimmed) {
        names.add(trimmed)
      }
    })

    Object.values(mentionProfiles ?? {}).forEach((profile) => {
      const trimmed = profile.displayName.trim()
      if (trimmed) {
        names.add(trimmed)
      }
    })

    return Array.from(names).sort((left, right) => right.length - left.length)
  }

  function isMentionBoundary(value: string | undefined): boolean {
    return !value || /\s|[),.!?;:]/.test(value)
  }

  function renderMentionToken(token: string, key: string) {
    const { rawValue, trailing } = splitMentionToken(token)
    const displayText = resolveMentionDisplay(token, mentionDisplayNames, currentUserDisplayName)
    const profile = getMentionProfileForRawValue(rawValue)
      ?? getMentionProfileForRawValue(displayText.replace(/^@+/, '').replace(/[),.!?;:]+$/g, ''))

    const mentionNode = profile && onMentionClick ? (
      <button
        key={`${key}-mention`}
        type="button"
        className="msg-mention"
        onClick={() => onMentionClick(profile)}
        aria-label={`Abrir perfil de ${profile.displayName}`}
      >
        {displayText.replace(/[),.!?;:]+$/g, '')}
      </button>
    ) : (
      <span key={`${key}-mention`} className="msg-mention msg-mention--static">
        {displayText.replace(/[),.!?;:]+$/g, '')}
      </span>
    )

    return (
      <span key={key}>
        {mentionNode}
        {trailing || displayText.match(/[),.!?;:]+$/)?.[0] || ''}
      </span>
    )
  }

  function renderTextSegment(segment: string, segmentIndex: number) {
    const knownNames = getKnownMentionDisplayNames()
    const nodes: ReactNode[] = []
    let cursor = 0

    while (cursor < segment.length) {
      const atIndex = segment.indexOf('@', cursor)
      if (atIndex === -1) {
        nodes.push(<span key={`${segmentIndex}-text-${cursor}`}>{segment.slice(cursor)}</span>)
        break
      }

      if (atIndex > cursor) {
        nodes.push(<span key={`${segmentIndex}-text-${cursor}`}>{segment.slice(cursor, atIndex)}</span>)
      }

      const displayNameMatch = knownNames.find((name) => {
        const candidate = `@${name}`
        return (
          segment.slice(atIndex, atIndex + candidate.length).toLocaleLowerCase() ===
            candidate.toLocaleLowerCase() &&
          isMentionBoundary(segment[atIndex + candidate.length])
        )
      })

      if (displayNameMatch) {
        const token = `@${displayNameMatch}`
        nodes.push(renderMentionToken(token, `${segmentIndex}-mention-${atIndex}`))
        cursor = atIndex + token.length
        continue
      }

      const tokenMatch = segment.slice(atIndex).match(/^@\S+/)
      if (!tokenMatch) {
        nodes.push(<span key={`${segmentIndex}-at-${atIndex}`}>@</span>)
        cursor = atIndex + 1
        continue
      }

      const token = tokenMatch[0]
      nodes.push(renderMentionToken(token, `${segmentIndex}-mention-${atIndex}`))
      cursor = atIndex + token.length
    }

    return nodes
  }

  return parts.map((part, index) => {
    if (/^(https?:\/\/[^\s<]+|www\.[^\s<]+)$/i.test(part)) {
      const { href, trailing } = splitTrailingPunctuation(part)
      const normalizedHref = /^https?:\/\//i.test(href) ? href : `https://${href}`

      return (
        <span key={index}>
          <a
            href={normalizedHref}
            target="_blank"
            rel="noopener noreferrer"
            className="msg-inline-link"
          >
            {href}
          </a>
          {trailing}
        </span>
      )
    }

    return renderTextSegment(part, index)
  })
}

function formatMentionProfilePhone(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  const nationalNumber = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits

  if (nationalNumber.length !== 10 && nationalNumber.length !== 11) {
    return value?.trim() || null
  }

  const areaCode = nationalNumber.slice(0, 2)
  const subscriber = nationalNumber.slice(2)
  const firstPart = subscriber.length === 9 ? subscriber.slice(0, 5) : subscriber.slice(0, 4)
  const secondPart = subscriber.length === 9 ? subscriber.slice(5) : subscriber.slice(4)

  return `+55 (${areaCode}) ${firstPart}-${secondPart}`
}

function getFileNameFromUrl(mediaUrl: string | null | undefined): string | null {
  if (!mediaUrl) {
    return null
  }

  try {
    const url = new URL(mediaUrl, 'https://elevax.local')
    const segment = url.pathname.split('/').filter(Boolean).pop()
    return segment ? decodeURIComponent(segment) : null
  } catch {
    const segment = mediaUrl.split(/[?#]/)[0]?.split('/').filter(Boolean).pop()
    if (!segment) {
      return null
    }

    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  }
}

function normalizeDocumentFileName(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim() || 'Arquivo'
  const lower = trimmed.toLowerCase()

  for (const [mimeLikeSuffix, extension] of Object.entries(EXTENSION_BY_MIME_LIKE_SUFFIX)) {
    const suffix = `.${mimeLikeSuffix}`
    if (lower.endsWith(suffix)) {
      const baseName = trimmed.slice(0, -suffix.length).replace(/\.+$/g, '').trim() || 'arquivo'
      return `${baseName}.${extension}`
    }
  }

  return trimmed
}

function getDocumentFileName(displayBody: string, mediaUrl: string | null | undefined): string {
  return normalizeDocumentFileName(displayBody.trim() || getFileNameFromUrl(mediaUrl) || 'Arquivo')
}

function getDocumentExtension(fileName: string): string {
  const match = normalizeDocumentFileName(fileName).trim().match(/\.([a-z0-9]{1,8})$/i)
  return (match?.[1] ?? 'ARQ').toUpperCase()
}

function getDocumentDownloadUrl(mediaUrl: string, fileName: string): string {
  const params = new URLSearchParams({
    url: mediaUrl,
    filename: fileName,
  })

  return `/api/media/download?${params.toString()}`
}

function getDocumentMeta(extension: string): string {
  if (extension === 'ARQ') {
    return 'Arquivo'
  }

  return `Arquivo ${extension}`
}

function areMessageRowsVisuallyEqual(left: MessageRow, right: MessageRow): boolean {
  return (
    left.id === right.id &&
    left.conversation_id === right.conversation_id &&
    left.external_id === right.external_id &&
    left.direction === right.direction &&
    left.body === right.body &&
    left.sender_name === right.sender_name &&
    left.sender_phone === right.sender_phone &&
    left.sender_lid === right.sender_lid &&
    left.status === right.status &&
    left.created_at === right.created_at &&
    left.media_type === right.media_type &&
    left.media_url === right.media_url &&
    left.edited_at === right.edited_at &&
    left.edited_by === right.edited_by &&
    left.original_body === right.original_body &&
    left.edit_count === right.edit_count &&
    left.deleted_at === right.deleted_at &&
    left.deleted_by === right.deleted_by &&
    left.deleted_scope === right.deleted_scope
  )
}

function areMessageBubblePropsEqual(
  previous: MessageBubbleProps,
  next: MessageBubbleProps
): boolean {
  return (
    areMessageRowsVisuallyEqual(previous.message, next.message) &&
    previous.fallbackSenderName === next.fallbackSenderName &&
    previous.onReply === next.onReply &&
    previous.onForward === next.onForward &&
    previous.onQuotedMessageClick === next.onQuotedMessageClick &&
    previous.onDelete === next.onDelete &&
    previous.onEdit === next.onEdit &&
    previous.avatarName === next.avatarName &&
    previous.avatarUrl === next.avatarUrl &&
    previous.avatarFallbackType === next.avatarFallbackType &&
    previous.mentionDisplayNames === next.mentionDisplayNames &&
    previous.mentionProfiles === next.mentionProfiles &&
    previous.currentUserDisplayName === next.currentUserDisplayName &&
    previous.currentSquadName === next.currentSquadName &&
    previous.isGroupedWithPrevious === next.isGroupedWithPrevious &&
    previous.isGroupedWithNext === next.isGroupedWithNext &&
    previous.senderColor === next.senderColor &&
    previous.senderNameOverride === next.senderNameOverride &&
    previous.replySenderNameOverride === next.replySenderNameOverride
  )
}

export const MessageBubble = memo(function MessageBubble({
  message,
  fallbackSenderName,
  onReply,
  onForward,
  onQuotedMessageClick,
  onDelete,
  onEdit,
  avatarName,
  avatarUrl = null,
  avatarFallbackType = 'person',
  mentionDisplayNames,
  mentionProfiles,
  currentUserDisplayName = null,
  currentSquadName = null,
  isGroupedWithPrevious = false,
  isGroupedWithNext = false,
  senderColor,
  senderNameOverride = null,
  replySenderNameOverride = null,
}: MessageBubbleProps) {
  const [isMediaPreviewOpen, setIsMediaPreviewOpen] = useState(false)
  const [mediaPreviewTransform, setMediaPreviewTransform] = useState<MediaPreviewTransform>(
    getResetMediaPreviewTransform
  )
  const [isMediaPreviewDragging, setIsMediaPreviewDragging] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const [editText, setEditText] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [activeMentionProfile, setActiveMentionProfile] = useState<MentionProfile | null>(null)
  const mediaPreviewViewportRef = useRef<HTMLDivElement | null>(null)
  const mediaPreviewShellRef = useRef<HTMLDivElement | null>(null)
  const mediaPreviewDragRef = useRef<MediaPreviewDragState | null>(null)
  const ignoreMediaPreviewClickRef = useRef(false)
  const isOutbound = inferOutboundFromMessage(message)
  const effectiveDirection: MessageRow['direction'] = isOutbound ? 'outbound' : 'inbound'

  const createdAt = message.created_at ? new Date(message.created_at) : new Date()
  const timeStr = isNaN(createdAt.getTime()) ? '--:--' : format(createdAt, 'HH:mm')
  const effectiveSenderName = normalizeSenderDisplayPart(senderNameOverride) || message.sender_name
  const messageForRender = {
    ...message,
    direction: effectiveDirection,
    sender_name: effectiveSenderName,
  }
  const parsedBody = parseMessageBody(message.body, effectiveDirection)
  const senderLabel = getMessageSenderLabel(messageForRender, fallbackSenderName)
  const visibleBody = parsedBody.displayBody.trim()
  const rendersAsSticker = isStickerMessage(message)
  const avatarDisplayName = avatarName?.trim() || senderLabel
  const visibleSenderName = getVisibleSenderName(messageForRender, isOutbound, currentUserDisplayName, currentSquadName)
  const baseReplyTarget = buildReplyTarget(messageForRender, fallbackSenderName)
  const hasAmbiguousReplyPlaceholder = Boolean(
    parsedBody.reply &&
    !replySenderNameOverride?.trim() &&
    parsedBody.replySource === 'explicit' &&
    normalizeSenderDisplayPart(parsedBody.reply.senderName) === 'Contato' &&
    /^(mensagem|mensagem respondida)$/i.test(parsedBody.reply.excerpt)
  )
  const visibleReplyExcerpt = parsedBody.reply
    ? hasAmbiguousReplyPlaceholder
      ? 'Mensagem anterior'
      : parsedBody.reply.excerpt
    : ''
  const visibleReplySenderName = parsedBody.reply
    ? (
        replySenderNameOverride?.trim()
          ? replySenderNameOverride.trim()
          : hasAmbiguousReplyPlaceholder
            ? ''
            : (
                parsedBody.replySource === 'quote_only' &&
                parsedBody.reply.senderName === 'Mensagem respondida'
                  ? ''
                  : parsedBody.reply.senderName
              )
      )
    : ''
  const hasGenericBaseReplyExcerpt = /^mensagem$/i.test(baseReplyTarget.excerpt.trim())
  const replyTarget = {
    ...baseReplyTarget,
    senderName: visibleSenderName || senderLabel || baseReplyTarget.senderName,
    excerpt:
      visibleBody ||
      (
        hasGenericBaseReplyExcerpt
          ? visibleReplyExcerpt || baseReplyTarget.excerpt
          : baseReplyTarget.excerpt
      ),
  }
  const senderColorKey =
    message.sender_lid ??
    message.sender_phone ??
    visibleSenderName ??
    message.sender_name ??
    senderLabel
  const senderStyle = { '--msg-sender-color': senderColor ?? getStableSenderColor(senderColorKey) } as CSSProperties
  const previewMediaUrl = message.media_url ?? ''
  const previewMediaAlt = visibleBody || (rendersAsSticker ? 'Figurinha' : 'Imagem')
  const documentFileName = getDocumentFileName(visibleBody, previewMediaUrl)
  const documentExtension = getDocumentExtension(documentFileName)
  const documentMeta = getDocumentMeta(documentExtension)
  const documentDownloadUrl = previewMediaUrl
    ? getDocumentDownloadUrl(previewMediaUrl, documentFileName)
    : previewMediaUrl
  const isDeleted = Boolean(message.deleted_at)
  const hasVisibleBody = !isDeleted && visibleBody.length > 0
  const isImageMessage = !isDeleted && message.media_type === 'image' && previewMediaUrl.length > 0
  const isAudioMessage = !isDeleted && message.media_type === 'audio' && previewMediaUrl.length > 0
  const isVideoMessage = !isDeleted && message.media_type === 'video' && previewMediaUrl.length > 0
  const isDocumentMessage = !isDeleted && message.media_type === 'document' && previewMediaUrl.length > 0
  const isMediaBubble =
    !isDeleted &&
    (rendersAsSticker || isImageMessage || isAudioMessage || isVideoMessage || isDocumentMessage)
  const bubbleVariantClassName = isDeleted
    ? 'msg-bubble--deleted'
    : rendersAsSticker
    ? 'msg-bubble--sticker'
    : isImageMessage
      ? 'msg-bubble--image'
      : isAudioMessage
        ? 'msg-bubble--audio'
        : isVideoMessage
          ? 'msg-bubble--video'
          : isDocumentMessage
            ? 'msg-bubble--document'
            : 'msg-bubble--text'
  const isFailedOutbound = isOutbound && message.status?.trim().toLowerCase() === 'failed'
  const canDelete = isOutbound && message.status !== 'pending' && typeof onDelete === 'function'
  const canDeleteRemotely = canDelete && message.status === 'sent' && Boolean(message.external_id)
  const canForward = message.status !== 'pending' && typeof onForward === 'function' && isForwardableMessage(message)
  const messageEditReason = getMessageEditBlockReason(messageForRender)
  const canEdit = typeof onEdit === 'function' && messageEditReason === null
  const messageBubbleClassName = [
    isOutbound ? 'msg-outbound' : 'msg-inbound',
    bubbleVariantClassName,
    isMediaBubble ? 'msg-bubble--media' : '',
    isMediaBubble && hasVisibleBody ? 'msg-bubble--has-caption' : '',
    isMediaBubble && !hasVisibleBody ? 'msg-bubble--standalone-media' : '',
    visibleSenderName ? 'msg-bubble--has-sender' : '',
    parsedBody.reply ? 'msg-bubble--has-quoted' : '',
    parsedBody.isForwarded ? 'msg-bubble--forwarded' : '',
    'has-message-action-reply',
    canForward ? 'has-message-action-forward' : '',
    canDelete ? 'has-message-action-delete' : '',
    canEdit ? 'has-message-action-edit' : '',
  ].filter(Boolean).join(' ')
  const shouldShowAvatar = !isOutbound && !isGroupedWithPrevious
  const isMediaPreviewZoomed = mediaPreviewTransform.scale > MIN_MEDIA_PREVIEW_SCALE
  const mediaPreviewScaleLabel = `${Math.round(mediaPreviewTransform.scale * 100)}%`
  const mediaPreviewImageStyle = {
    transform: `translate3d(${mediaPreviewTransform.x}px, ${mediaPreviewTransform.y}px, 0) scale(${mediaPreviewTransform.scale})`,
  } as CSSProperties

  useEffect(() => {
    setMediaPreviewTransform(getResetMediaPreviewTransform())
    setIsMediaPreviewDragging(false)
    mediaPreviewDragRef.current = null
    ignoreMediaPreviewClickRef.current = false
  }, [isMediaPreviewOpen, previewMediaUrl])

  function constrainMediaPreviewTransform(transform: MediaPreviewTransform): MediaPreviewTransform {
    if (transform.scale <= MIN_MEDIA_PREVIEW_SCALE) {
      return getResetMediaPreviewTransform()
    }

    const viewport = mediaPreviewViewportRef.current
    const shell = mediaPreviewShellRef.current

    if (!viewport || !shell) {
      return transform
    }

    const viewportRect = viewport.getBoundingClientRect()
    const shellRect = shell.getBoundingClientRect()

    if (viewportRect.width <= 0 || viewportRect.height <= 0 || shellRect.width <= 0 || shellRect.height <= 0) {
      return transform
    }

    const scaledWidth = shellRect.width * transform.scale
    const scaledHeight = shellRect.height * transform.scale
    const maxX = Math.max(0, (scaledWidth - viewportRect.width) / 2)
    const maxY = Math.max(0, (scaledHeight - viewportRect.height) / 2)

    return {
      scale: transform.scale,
      x: clampMediaPreviewOffset(transform.x, maxX),
      y: clampMediaPreviewOffset(transform.y, maxY),
    }
  }

  function getMediaPreviewViewportCenter(): { clientX: number; clientY: number } | null {
    const viewport = mediaPreviewViewportRef.current

    if (!viewport) {
      return null
    }

    const rect = viewport.getBoundingClientRect()

    if (rect.width <= 0 || rect.height <= 0) {
      return null
    }

    return {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
  }

  function updateMediaPreviewScale(
    getNextScale: (currentScale: number) => number,
    clientX?: number,
    clientY?: number
  ) {
    setMediaPreviewTransform((current) => {
      const nextScale = clampMediaPreviewScale(getNextScale(current.scale))

      if (nextScale === MIN_MEDIA_PREVIEW_SCALE) {
        return getResetMediaPreviewTransform()
      }

      const shell = mediaPreviewShellRef.current
      const fallbackPoint = getMediaPreviewViewportCenter()
      const zoomClientX = clientX ?? fallbackPoint?.clientX
      const zoomClientY = clientY ?? fallbackPoint?.clientY

      if (!shell || zoomClientX === undefined || zoomClientY === undefined) {
        return constrainMediaPreviewTransform({ ...current, scale: nextScale })
      }

      const rect = shell.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const pointX = zoomClientX - centerX
      const pointY = zoomClientY - centerY
      const localPointX = (pointX - current.x) / current.scale
      const localPointY = (pointY - current.y) / current.scale

      return constrainMediaPreviewTransform({
        scale: nextScale,
        x: pointX - localPointX * nextScale,
        y: pointY - localPointY * nextScale,
      })
    })
  }

  function resetMediaPreviewTransform() {
    setMediaPreviewTransform(getResetMediaPreviewTransform())
  }

  function handleMediaPreviewWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()

    updateMediaPreviewScale(
      (currentScale) =>
        currentScale + (event.deltaY < 0 ? MEDIA_PREVIEW_SCALE_STEP : -MEDIA_PREVIEW_SCALE_STEP),
      event.clientX,
      event.clientY
    )
  }

  function handleMediaPreviewClick(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation()

    if (ignoreMediaPreviewClickRef.current) {
      return
    }

    updateMediaPreviewScale(getNextMediaPreviewClickScale, event.clientX, event.clientY)
  }

  function handleMediaPreviewPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.stopPropagation()

    if (!isMediaPreviewZoomed) {
      return
    }

    mediaPreviewDragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      initialX: mediaPreviewTransform.x,
      initialY: mediaPreviewTransform.y,
      hasMoved: false,
    }
    setIsMediaPreviewDragging(true)
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
  }

  function handleMediaPreviewPointerMove(event: PointerEvent<HTMLDivElement>) {
    const dragState = mediaPreviewDragRef.current

    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const deltaX = event.clientX - dragState.startClientX
    const deltaY = event.clientY - dragState.startClientY

    if (Math.hypot(deltaX, deltaY) > 4) {
      dragState.hasMoved = true
    }

    setMediaPreviewTransform((current) =>
      constrainMediaPreviewTransform({
        ...current,
        x: dragState.initialX + deltaX,
        y: dragState.initialY + deltaY,
      })
    )
  }

  function stopMediaPreviewDrag(event?: PointerEvent<HTMLDivElement>) {
    const dragState = mediaPreviewDragRef.current
    if (
      event &&
      dragState?.pointerId === event.pointerId &&
      typeof event.currentTarget.hasPointerCapture === 'function' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    if (dragState?.hasMoved) {
      ignoreMediaPreviewClickRef.current = true
      window.setTimeout(() => {
        ignoreMediaPreviewClickRef.current = false
      }, 0)
    }

    mediaPreviewDragRef.current = null
    setIsMediaPreviewDragging(false)
  }

  function handleMediaPreviewKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      updateMediaPreviewScale((currentScale) => currentScale + MEDIA_PREVIEW_SCALE_STEP)
      return
    }

    if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      updateMediaPreviewScale((currentScale) => currentScale - MEDIA_PREVIEW_SCALE_STEP)
      return
    }

    if (event.key === '0') {
      event.preventDefault()
      resetMediaPreviewTransform()
    }
  }

  async function handleDelete() {
    if (!onDelete) {
      return
    }

    setIsDeleting(true)

    try {
      await onDelete(message)
      setIsDeleteDialogOpen(false)
    } finally {
      setIsDeleting(false)
    }
  }

  function openEditDialog() {
    setEditText(getEditableMessageText(messageForRender))
    setEditError(null)
    setIsEditDialogOpen(true)
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!onEdit) {
      return
    }

    const validationError = validateEditedMessageText(editText)
    if (validationError) {
      setEditError(validationError)
      return
    }

    const currentText = getEditableMessageText(messageForRender)
    if (currentText === editText.trim()) {
      setEditError('A mensagem ja esta com esse texto.')
      return
    }

    setIsEditing(true)
    setEditError(null)

    try {
      await onEdit(message, editText)
      setIsEditDialogOpen(false)
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Nao foi possivel editar a mensagem.')
    } finally {
      setIsEditing(false)
    }
  }

  return (
    <>
      <div
        className={`msg-row ${isOutbound ? 'is-outbound' : 'is-inbound'} ${isGroupedWithPrevious ? 'is-grouped-with-previous' : ''} ${isGroupedWithNext ? 'is-grouped-with-next' : ''}`}
        style={senderStyle}
      >
        {!isOutbound && (
          <div className="msg-avatar-wrap">
            {shouldShowAvatar ? (
              <Avatar
                name={avatarDisplayName}
                src={avatarUrl}
                alt={`Avatar de ${avatarDisplayName}`}
                size="sm"
                fallbackType={avatarFallbackType}
                className="msg-avatar"
              />
            ) : (
              <span className="msg-avatar-spacer" aria-hidden="true" />
            )}
          </div>
        )}

        <div className={messageBubbleClassName} style={senderStyle}>
          <div className="msg-topline">
            <div className="msg-topline-copy">
              {visibleSenderName && (
                <button
                  type="button"
                  className={`${isOutbound ? 'msg-sender-out' : 'msg-sender-in'} msg-sender-button`}
                  onClick={() => {
                    setActiveMentionProfile({
                      displayName: visibleSenderName,
                      phone: message.sender_phone ?? null,
                      avatarUrl: avatarUrl ?? null,
                    })
                  }}
                  aria-label={`Abrir perfil de ${visibleSenderName}`}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    margin: 0,
                    font: 'inherit',
                    color: 'inherit',
                    cursor: 'pointer',
                    textAlign: 'inherit',
                  }}
                >
                  {visibleSenderName}
                </button>
              )}
            </div>

            <div className="msg-actions" aria-label="Acoes da mensagem">
              <button
                type="button"
                className="msg-reply-button"
                onClick={() => onReply(replyTarget)}
                aria-label={`Responder mensagem de ${senderLabel}`}
                title={`Responder mensagem de ${senderLabel}`}
              >
                <CornerUpLeft size={14} />
                <span>Responder</span>
              </button>
              {canForward ? (
                <button
                  type="button"
                  className="msg-reply-button msg-forward-button"
                  onClick={() => onForward?.(message)}
                  aria-label={`Encaminhar mensagem de ${senderLabel}`}
                  title={`Encaminhar mensagem de ${senderLabel}`}
                >
                  <Forward size={14} />
                  <span>Encaminhar</span>
                </button>
              ) : null}
              {canEdit ? (
                <button
                  type="button"
                  className="msg-reply-button msg-edit-button"
                  onClick={openEditDialog}
                  aria-label="Editar mensagem"
                  title="Editar mensagem"
                >
                  <Pencil size={14} />
                  <span>Editar</span>
                </button>
              ) : null}
              {canDelete ? (
                <button
                  type="button"
                  className="msg-reply-button msg-delete-button"
                  onClick={() => setIsDeleteDialogOpen(true)}
                  aria-label="Apagar mensagem"
                  title="Apagar mensagem"
                >
                  <Trash2 size={14} />
                  <span>Apagar</span>
                </button>
              ) : null}
            </div>
          </div>

          {isDeleted ? (
            <p className="msg-body msg-body--deleted">🚫 Mensagem apagada</p>
          ) : (
          <>
          {parsedBody.isForwarded ? (
            <div className="msg-forwarded-label" aria-label="Mensagem encaminhada">
              <Forward size={12} aria-hidden="true" />
              <span>Encaminhada</span>
            </div>
          ) : null}

          {parsedBody.reply && onQuotedMessageClick ? (
            <button
              type="button"
              className="msg-quoted msg-quoted-button"
              onClick={() => onQuotedMessageClick(message)}
              aria-label="Ir para mensagem respondida"
              title="Ir para mensagem respondida"
            >
              {visibleReplySenderName ? (
                <span className="msg-quoted-sender">{visibleReplySenderName}</span>
              ) : null}
              <p className="msg-quoted-body">{visibleReplyExcerpt}</p>
            </button>
          ) : parsedBody.reply ? (
            <div className="msg-quoted">
              {visibleReplySenderName ? (
                <span className="msg-quoted-sender">{visibleReplySenderName}</span>
              ) : null}
              <p className="msg-quoted-body">{visibleReplyExcerpt}</p>
            </div>
          ) : null}

          {rendersAsSticker && !message.media_url ? (
            <p className="msg-body msg-body--muted">[Figurinha]</p>
          ) : rendersAsSticker && message.media_url ? (
            <>
              <button
                type="button"
                className="msg-media-trigger msg-sticker-link"
                onClick={() => setIsMediaPreviewOpen(true)}
                aria-label="Abrir figurinha"
              >
                <StickerMessageMedia
                  key={message.media_url}
                  src={message.media_url}
                  alt={visibleBody || 'Figurinha'}
                />
              </button>
              {hasVisibleBody && (
                <p className="msg-body msg-body--with-media">{renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}</p>
              )}
            </>
          ) : isImageMessage ? (
            <>
              <button
                type="button"
                className="msg-media-trigger msg-media-trigger--image"
                onClick={() => setIsMediaPreviewOpen(true)}
                aria-label="Abrir imagem"
              >
                <img
                  src={previewMediaUrl}
                  alt={visibleBody || 'Imagem'}
                  className="msg-media"
                  loading="lazy"
                  decoding="async"
                />
              </button>
              {hasVisibleBody && (
                <p className="msg-body msg-body--with-media">{renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}</p>
              )}
            </>
          ) : isAudioMessage ? (
            <>
              <AudioMessagePlayer src={previewMediaUrl} isOutbound={isOutbound} />
              {hasVisibleBody && (
                <p className="msg-body msg-body--with-media">{renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}</p>
              )}
            </>
          ) : isVideoMessage ? (
            <>
              <video controls preload="metadata" className="msg-video msg-video--below-caption">
                <source src={previewMediaUrl} type="video/mp4" />
              </video>
              {hasVisibleBody && (
                <p className="msg-body msg-body--with-media">{renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}</p>
              )}
            </>
          ) : isDocumentMessage ? (
            <>
              <a
                href={documentDownloadUrl}
                download={documentFileName}
                target="_blank"
                rel="noopener noreferrer"
                className={`msg-document msg-document--${documentExtension.toLowerCase()}`}
                aria-label={`Abrir ou baixar ${documentFileName}`}
              >
                <span className="msg-document-icon" aria-hidden="true">
                  {documentExtension}
                </span>
                <span className="msg-document-copy">
                  <span className="msg-document-name">{documentFileName}</span>
                  <span className="msg-document-meta">{documentMeta}</span>
                </span>
                <span className="msg-document-action" aria-hidden="true">
                  <ExternalLink size={13} />
                  Abrir
                </span>
              </a>
              {/* Show the body as a caption only when it differs from the
                  filename. When no caption was typed, our outbound flow
                  persists the filename in `body` as a fallback — without
                  this guard the filename would be rendered twice (once
                  inside the document card, once as a faux caption below). */}
              {hasVisibleBody &&
                visibleBody.trim().toLowerCase() !== documentFileName.trim().toLowerCase() && (
                <p className="msg-body msg-body--with-media">{renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}</p>
              )}
            </>
          ) : hasVisibleBody ? (
            (() => {
              const emojiFontSize = getEmojiOnlyFontSize(visibleBody)
              const emojiBodyStyle: CSSProperties | undefined =
                emojiFontSize !== null
                  ? { fontSize: emojiFontSize, lineHeight: 1.1, letterSpacing: 0 }
                  : undefined
              const emojiBodyClass = emojiFontSize !== null ? ' msg-body--emoji-only' : ''
              return (
                <p className={`msg-body${emojiBodyClass}`} style={emojiBodyStyle}>
                  {renderBodyWithMentions(visibleBody, mentionDisplayNames, currentUserDisplayName, mentionProfiles, setActiveMentionProfile)}
                </p>
              )
            })()
          ) : null}
          </>
          )}

          <div className={`msg-meta ${isOutbound ? 'is-outbound' : 'is-inbound'}`}>
            {!isDeleted && message.edited_at ? <span className="msg-edited-label">editada</span> : null}
            <span className="msg-time">{timeStr}</span>
            {isOutbound && <DeliveryStatusIcon status={message.status} />}
          </div>
          {isFailedOutbound ? (
            <div className="msg-delivery-error" role="status">
              Falha no envio. A mensagem nao chegou ao WhatsApp.
            </div>
          ) : null}
        </div>
      </div>

      {!isDeleted && previewMediaUrl && (message.media_type === 'image' || rendersAsSticker) ? (
        <Dialog open={isMediaPreviewOpen} onOpenChange={setIsMediaPreviewOpen}>
          <DialogPortal>
            <DialogOverlay className="media-preview-overlay" />
            <DialogPrimitive.Content className="media-preview-dialog" onKeyDown={handleMediaPreviewKeyDown}>
              <DialogTitle className="sr-only">{previewMediaAlt}</DialogTitle>
              <DialogDescription className="sr-only">
                Visualizacao ampliada da midia enviada na conversa com zoom e movimento.
              </DialogDescription>
              <div className="media-preview-toolbar" aria-label="Controles da imagem">
                <button
                  type="button"
                  className="media-preview-tool"
                  onClick={() => updateMediaPreviewScale((currentScale) => currentScale - MEDIA_PREVIEW_SCALE_STEP)}
                  disabled={mediaPreviewTransform.scale <= MIN_MEDIA_PREVIEW_SCALE}
                  aria-label="Reduzir imagem"
                  title="Reduzir imagem"
                >
                  <Minus size={17} aria-hidden="true" />
                </button>
                <span className="media-preview-scale" aria-live="polite">
                  {mediaPreviewScaleLabel}
                </span>
                <button
                  type="button"
                  className="media-preview-tool"
                  onClick={() => updateMediaPreviewScale((currentScale) => currentScale + MEDIA_PREVIEW_SCALE_STEP)}
                  disabled={mediaPreviewTransform.scale >= MAX_MEDIA_PREVIEW_SCALE}
                  aria-label="Ampliar imagem"
                  title="Ampliar imagem"
                >
                  <Plus size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="media-preview-tool"
                  onClick={resetMediaPreviewTransform}
                  disabled={!isMediaPreviewZoomed}
                  aria-label="Ajustar imagem"
                  title="Ajustar imagem"
                >
                  <RotateCcw size={16} aria-hidden="true" />
                </button>
                <a
                  className="media-preview-tool"
                  href={previewMediaUrl}
                  download={previewMediaAlt}
                  aria-label="Baixar imagem"
                  title="Baixar imagem"
                >
                  <Download size={16} aria-hidden="true" />
                </a>
                <a
                  className="media-preview-tool"
                  href={previewMediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Abrir imagem original"
                  title="Abrir imagem original"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                </a>
              </div>
              <div
                ref={mediaPreviewViewportRef}
                className="media-preview-viewport"
                onClick={() => setIsMediaPreviewOpen(false)}
                onWheel={handleMediaPreviewWheel}
              >
                <div
                  ref={mediaPreviewShellRef}
                  className={`media-preview-shell ${isMediaPreviewZoomed ? 'is-zoomed' : ''} ${isMediaPreviewDragging ? 'is-dragging' : ''}`}
                  onClick={handleMediaPreviewClick}
                  onPointerDown={handleMediaPreviewPointerDown}
                  onPointerMove={handleMediaPreviewPointerMove}
                  onPointerUp={stopMediaPreviewDrag}
                  onPointerCancel={stopMediaPreviewDrag}
                >
                  <img
                    src={previewMediaUrl}
                    alt={previewMediaAlt}
                    className={`media-preview-image ${rendersAsSticker ? 'media-preview-image--sticker' : ''}`}
                    decoding="async"
                    draggable={false}
                    style={mediaPreviewImageStyle}
                  />
                </div>
              </div>
              <p className="media-preview-hint">
                Clique na parte que quer aproximar, role para ajustar e arraste a imagem ampliada.
              </p>
              <DialogClose className="media-preview-close" aria-label="Fechar imagem">
                <X size={18} />
              </DialogClose>
            </DialogPrimitive.Content>
          </DialogPortal>
        </Dialog>
      ) : null}

      <Dialog
        open={Boolean(activeMentionProfile)}
        onOpenChange={(open) => {
          if (!open) {
            setActiveMentionProfile(null)
          }
        }}
      >
        <DialogPortal>
          <DialogOverlay className="mention-profile-overlay" />
          <DialogPrimitive.Content className="mention-profile-dialog">
            {activeMentionProfile ? (
              <>
                <div className="mention-profile-card">
                  <Avatar
                    name={activeMentionProfile.displayName}
                    src={activeMentionProfile.avatarUrl}
                    alt={`Avatar de ${activeMentionProfile.displayName}`}
                    size="lg"
                    fallbackType="person"
                  />
                  <div className="mention-profile-copy">
                    <DialogTitle className="mention-profile-title">
                      {activeMentionProfile.displayName}
                    </DialogTitle>
                    <DialogDescription className="mention-profile-description">
                      {formatMentionProfilePhone(activeMentionProfile.phone) ?? 'Participante do grupo'}
                    </DialogDescription>
                  </div>
                </div>
                <DialogClose className="mention-profile-close" aria-label="Fechar perfil">
                  <X size={17} />
                </DialogClose>
              </>
            ) : null}
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>

      {canEdit ? (
        <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
          <DialogPortal>
            <DialogOverlay className="message-edit-overlay" />
            <DialogPrimitive.Content className="message-edit-dialog">
              <DialogTitle className="message-edit-title">Editar mensagem</DialogTitle>
              <DialogDescription className="message-edit-description">
                Altere o texto enviado. O WhatsApp aceita edicao por ate 15 minutos.
              </DialogDescription>

              <form className="message-edit-form" onSubmit={handleEditSubmit}>
                <label className="sr-only" htmlFor={`message-edit-${message.id}`}>
                  Novo texto da mensagem
                </label>
                <textarea
                  id={`message-edit-${message.id}`}
                  className="message-edit-textarea"
                  value={editText}
                  onChange={(event) => {
                    setEditText(event.target.value)
                    if (editError) {
                      setEditError(null)
                    }
                  }}
                  maxLength={4096}
                  rows={5}
                  disabled={isEditing}
                  autoFocus
                />
                <div className="message-edit-footer">
                  <span className="message-edit-count">{editText.trim().length}/4096</span>
                  {editError ? (
                    <span className="message-edit-error" role="alert">
                      {editError}
                    </span>
                  ) : null}
                </div>
                <div className="message-edit-actions">
                  <DialogClose type="button" className="message-edit-cancel" disabled={isEditing}>
                    Cancelar
                  </DialogClose>
                  <button type="submit" className="message-edit-save" disabled={isEditing}>
                    {isEditing ? 'Salvando...' : 'Salvar'}
                  </button>
                </div>
              </form>
            </DialogPrimitive.Content>
          </DialogPortal>
        </Dialog>
      ) : null}

      {canDelete ? (
        <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Apagar mensagem?</AlertDialogTitle>
              <AlertDialogDescription>
                {canDeleteRemotely
                  ? 'Isso apaga a mensagem no Elevax e tenta remover do WhatsApp para o grupo ou contato.'
                  : 'Isso remove a mensagem apenas do Elevax. Como ela ainda nao foi confirmada no WhatsApp, nao ha nada para revogar no chat.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeleting}>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={handleDelete} disabled={isDeleting}>
                {isDeleting ? 'Apagando...' : 'Apagar'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}, areMessageBubblePropsEqual)
