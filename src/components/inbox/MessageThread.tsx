'use client'

import Link from 'next/link'
import { useRef, useLayoutEffect, useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, FileText, RefreshCw, StickyNote, UserRound } from 'lucide-react'
import { canUseAgentInboxApi, type AppRole } from '@/lib/auth/roles'
import { Avatar } from '@/components/ui/avatar'
import {
  buildReplyTarget,
  formatMessageDayLabel,
  getMessageCalendarDayKey,
  getMentionLookupKeys,
  hasRenderableMessageContent,
  isLikelyEditedMessageEcho,
  isSameRenderableMessage,
  normalizeMessageRow,
  pickPreferredRenderableMessage,
  parseMessageBody,
  resolveMessageDirection,
  getOutboundPrefixSender,
  type ReplyTarget,
} from '@/lib/inbox/message-format'
import { extendMentionDisplayMap } from '@/lib/inbox/participant-mentions'
import { getSafeAvatarUrl, isGroupPhone } from '@/lib/group-utils'
import { useInboxStore } from '@/lib/inbox/store'
import { buildEditedOutboundBodies } from '@/lib/inbox/message-edit'
import { createClient } from '@/lib/supabase/client'
import {
  completeAvatarSync,
  markAvatarSyncQueued,
  shouldQueueAvatarSync,
} from '@/lib/inbox/avatar-sync'
import { getAvatarNameMatchScore } from '@/lib/inbox/group-avatar-resolution'
import { MessageBubble, WHATSAPP_SENDER_COLORS, getStableSenderColor, type MentionProfile } from './MessageBubble'
import { MessageComposer } from './MessageComposer'
import { ConversationTransferControl } from './ConversationTransferControl'
import { ContactAliasDialog } from './ContactAliasDialog'
import { useMessageRealtime } from './hooks/useMessageRealtime'
import {
  deleteAgentMessage,
  editAgentMessage,
  fetchAgentMessages,
  fetchMessagePage,
} from '@/lib/inbox/queries'
import type { MessageRow } from '@/types/inbox'
import type { MentionableParticipant } from '@/lib/inbox/mention-compose'

const GroupInfoDrawer = dynamic(
  () => import('./GroupInfoDrawer').then((module) => module.GroupInfoDrawer),
  { ssr: false }
)
const ForwardMessageDialog = dynamic(
  () => import('./ForwardMessageDialog').then((module) => module.ForwardMessageDialog),
  { ssr: false }
)

const PAGE_SIZE = 50
const NEAR_BOTTOM_THRESHOLD = 100
const EMPTY_LOCAL_MESSAGES: MessageRow[] = []
const EMPTY_MESSAGE_DAY_ITEMS: Array<{
  message: MessageRow
  dayKey: string | null
  showDayDivider: boolean
  dayLabel: string
}> = []
const EMPTY_PARTICIPANT_AVATAR_URLS: Record<string, string> = {}
const EMPTY_PARTICIPANT_AVATAR_IDENTIFIERS: Record<string, string> = {}
const PARTICIPANT_CACHE_TTL_MS = 15 * 60 * 1000
const PARTICIPANT_LOAD_DELAY_MS = 120
const PARTICIPANT_AVATAR_SYNC_LIMIT = 12
const PARTICIPANT_AVATAR_SYNC_DELAY_MS = 120
const PARTICIPANT_AVATAR_SYNC_TTL_MS = 30 * 60 * 1000
const MESSAGE_CACHE_STALE_MS = 90 * 1000
const MESSAGE_CACHE_GC_MS = 10 * 60 * 1000
const MESSAGE_DEDUPE_WINDOW_MINUTES = 2
const QUOTED_MESSAGE_LOOKUP_PAGE_LIMIT = 20
const JUMP_HIGHLIGHT_MS = 1800
const participantResponseCache = new Map<string, { data: ParticipantResponse; ts: number }>()

function isMessageViewportNearBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_THRESHOLD
}

function getMessageViewportBottomScrollTop(element: HTMLElement): number {
  return Math.max(0, element.scrollHeight - element.clientHeight)
}

interface ConversationParticipant {
  phone: string
  lid?: string | null
  name: string
  avatarUrl?: string | null
  aliases?: string[]
}

interface ConversationSenderProfile {
  name: string
  avatarUrl?: string | null
  aliases?: string[]
}

type ParticipantAvatarSyncRequest = {
  phone: string
  supportAccountId: string | null
}

type ParticipantResponse = {
  participants?: ConversationParticipant[]
  senderProfiles?: ConversationSenderProfile[]
}

type SyncedParticipantContact = {
  phone: string
  name: string | null
  avatar_url: string | null
  support_account_id: string | null
}

type ParticipantAvatarSyncResult = {
  contacts?: SyncedParticipantContact[]
}

type ParticipantLookupState = {
  mentionDisplayNames: Record<string, string>
  mentionProfiles: Record<string, MentionProfile>
  participantAvatarUrls: Record<string, string>
  participantAvatarIdentifiers: Record<string, string>
}

type AvatarRefreshSignal = Pick<
  MessageRow,
  'direction' | 'sender_name' | 'sender_phone' | 'sender_lid'
>

function normalizeParticipantNameKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function normalizeReplyMatchKey(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:!?]+$/g, '')
    .toLowerCase()
}

export function resolveQuotedReplySenderNameFromHistory(
  message: MessageRow,
  messageIndex: number,
  messages: MessageRow[],
  fallbackSenderName: string
): string | null {
  const parsed = parseMessageBody(message.body, resolveMessageDirection(message))
  if (!parsed.reply) {
    return null
  }

  const replyExcerptKey = normalizeReplyMatchKey(parsed.reply.excerpt)
  if (!replyExcerptKey) {
    return null
  }

  for (let candidateIndex = messageIndex - 1; candidateIndex >= 0; candidateIndex -= 1) {
    const candidate = messages[candidateIndex]
    if (!candidate || !hasRenderableMessageContent(candidate)) {
      continue
    }

    const candidateReplyTarget = buildReplyTarget(candidate, fallbackSenderName)
    const candidateExcerptKey = normalizeReplyMatchKey(candidateReplyTarget.excerpt)

    if (
      candidateExcerptKey &&
      (
        candidateExcerptKey === replyExcerptKey ||
        candidateExcerptKey.startsWith(replyExcerptKey) ||
        replyExcerptKey.startsWith(candidateExcerptKey)
      )
    ) {
      return candidateReplyTarget.senderName
    }
  }

  return null
}

function resolveParticipantDisplayNameByIdentifiers(
  values: Array<string | null | undefined>,
  mentionLookup: Record<string, string>
): string | null {
  for (const value of values) {
    if (!value) continue

    for (const lookupKey of getMentionLookupKeys(value)) {
      const displayName = mentionLookup[lookupKey]
      if (displayName) {
        return displayName
      }
    }
  }

  return null
}

function isReplyExcerptMatch(replyExcerptKey: string, candidateExcerptKey: string): boolean {
  if (!replyExcerptKey || !candidateExcerptKey) {
    return false
  }

  return (
    candidateExcerptKey === replyExcerptKey ||
    candidateExcerptKey.startsWith(replyExcerptKey) ||
    replyExcerptKey.startsWith(candidateExcerptKey)
  )
}

export function findQuotedMessageTargetId(
  message: MessageRow,
  messageIndex: number,
  messages: MessageRow[],
  fallbackSenderName: string
): string | null {
  const parsed = parseMessageBody(message.body, resolveMessageDirection(message))
  if (!parsed.reply) {
    return null
  }

  const resolvedMessageIndex = messageIndex >= 0
    ? messageIndex
    : messages.findIndex((candidate) => candidate.id === message.id)

  if (resolvedMessageIndex <= 0) {
    return null
  }

  const replyExcerptKey = normalizeReplyMatchKey(parsed.reply.excerpt)
  if (!replyExcerptKey) {
    return null
  }

  const expectedSenderKey =
    parsed.replySource === 'quote_only' && parsed.reply.senderName === 'Mensagem respondida'
      ? ''
      : normalizeParticipantNameKey(parsed.reply.senderName)
  const isShortReply = replyExcerptKey.length < 10
  let bestMatch: { id: string; score: number } | null = null

  for (let candidateIndex = resolvedMessageIndex - 1; candidateIndex >= 0; candidateIndex -= 1) {
    const candidate = messages[candidateIndex]
    if (!candidate || !hasRenderableMessageContent(candidate)) {
      continue
    }

    const candidateReplyTarget = buildReplyTarget(candidate, fallbackSenderName)
    const candidateExcerptKey = normalizeReplyMatchKey(candidateReplyTarget.excerpt)
    if (!isReplyExcerptMatch(replyExcerptKey, candidateExcerptKey)) {
      continue
    }

    const candidateSenderKey = normalizeParticipantNameKey(candidateReplyTarget.senderName)
    const senderMatches = Boolean(expectedSenderKey && candidateSenderKey === expectedSenderKey)

    if (expectedSenderKey && !senderMatches && isShortReply) {
      continue
    }

    const exactExcerpt = candidateExcerptKey === replyExcerptKey
    const score =
      (exactExcerpt ? 4 : 3) +
      (senderMatches ? 2 : expectedSenderKey ? 0 : 1)

    if (!bestMatch || score > bestMatch.score) {
      bestMatch = { id: candidate.id, score }
    }

    if (score >= 6) {
      return candidate.id
    }
  }

  return bestMatch?.id ?? null
}

export function resolveParticipantAvatarUrl(
  senderName: string,
  avatarMap: Record<string, string>
): string | null {
  const normalizedSenderName = normalizeParticipantNameKey(senderName)
  if (!normalizedSenderName) {
    return null
  }

  if (avatarMap[normalizedSenderName]) {
    return avatarMap[normalizedSenderName]
  }

  let bestAvatarUrl: string | null = null
  let bestScore = 0
  let secondBestScore = 0

  for (const [candidate, avatarUrl] of Object.entries(avatarMap)) {
    const score = getAvatarNameMatchScore(senderName, candidate)

    if (score > bestScore) {
      secondBestScore = bestScore
      bestScore = score
      bestAvatarUrl = avatarUrl
      continue
    }

    if (score > secondBestScore) {
      secondBestScore = score
    }
  }

  if (!bestAvatarUrl || bestScore < 45) {
    return null
  }

  const isStrongButAmbiguous = bestScore >= 80 && secondBestScore >= bestScore
  const isLooseAndTooClose = bestScore < 80 && secondBestScore >= bestScore - 10

  if (isStrongButAmbiguous || isLooseAndTooClose) {
    return null
  }

  return bestAvatarUrl
}

function resolveParticipantAvatarByIdentifier(
  values: Array<string | null | undefined>,
  avatarLookup: Record<string, string>
): string | null {
  for (const value of values) {
    if (!value) continue

    for (const lookupKey of getMentionLookupKeys(value)) {
      const avatarUrl = avatarLookup[lookupKey]
      if (avatarUrl) {
        return avatarUrl
      }
    }
  }

  return null
}

function buildParticipantAvatarMaps(
  participants: ConversationParticipant[],
  senderProfiles: ConversationSenderProfile[]
): ParticipantLookupState {
  const mentionDisplayNames = extendMentionDisplayMap({}, participants)
  const mentionProfiles: Record<string, MentionProfile> = {}
  const participantAvatarUrls: Record<string, string> = {}
  const participantAvatarIdentifiers: Record<string, string> = {}

  for (const participant of participants) {
    if (!participant?.phone || !participant?.name) continue

    const participantAvatarUrl = getSafeAvatarUrl(participant.avatarUrl)
    const mentionProfile: MentionProfile = {
      displayName: participant.name,
      phone: participant.phone,
      avatarUrl: participantAvatarUrl,
    }
    const participantMentionKeys = new Set<string>([
      ...getMentionLookupKeys(participant.phone),
      ...(participant.lid ? getMentionLookupKeys(participant.lid) : []),
      ...getMentionLookupKeys(participant.name),
      ...((participant.aliases ?? []).flatMap((alias) => getMentionLookupKeys(alias))),
    ])

    for (const participantMentionKey of participantMentionKeys) {
      if (!participantMentionKey) continue
      mentionProfiles[participantMentionKey] = mentionProfile
    }

    if (participantAvatarUrl) {
      const participantKeys = new Set<string>([
        normalizeParticipantNameKey(participant.name),
        ...((participant.aliases ?? []).map((alias) => normalizeParticipantNameKey(alias))),
      ])

      for (const participantKey of participantKeys) {
        if (!participantKey) continue
        participantAvatarUrls[participantKey] = participantAvatarUrl
      }

      const participantIdentifiers = new Set<string>([
        ...getMentionLookupKeys(participant.phone),
        ...(participant.lid ? getMentionLookupKeys(participant.lid) : []),
      ])

      for (const participantIdentifier of participantIdentifiers) {
        if (!participantIdentifier) continue
        participantAvatarIdentifiers[participantIdentifier] = participantAvatarUrl
      }
    }
  }

  for (const senderProfile of senderProfiles) {
    const senderAvatarUrl = getSafeAvatarUrl(senderProfile.avatarUrl)
    if (!senderAvatarUrl) continue

    const senderKeys = new Set<string>([
      normalizeParticipantNameKey(senderProfile.name),
      ...((senderProfile.aliases ?? []).map((alias) => normalizeParticipantNameKey(alias))),
    ])

    for (const senderKey of senderKeys) {
      if (!senderKey) continue
      participantAvatarUrls[senderKey] = senderAvatarUrl
    }
  }

  return {
    mentionDisplayNames,
    mentionProfiles,
    participantAvatarUrls,
    participantAvatarIdentifiers,
  }
}

export function orderParticipantsForAvatarRefresh(
  participants: ConversationParticipant[],
  visibleMessages: AvatarRefreshSignal[]
): ConversationParticipant[] {
  const visibleSignals = visibleMessages.filter((message) => message.direction !== 'outbound')

  if (visibleSignals.length === 0) {
    return participants
  }

  const getPriorityScore = (participant: ConversationParticipant): number => {
    const participantIdentifierKeys = new Set<string>([
      ...getMentionLookupKeys(participant.phone),
      ...(participant.lid ? getMentionLookupKeys(participant.lid) : []),
    ])
    const participantAliases = [
      participant.name,
      ...(participant.aliases ?? []),
    ].filter((value): value is string => Boolean(value?.trim()))

    let bestScore = 0

    for (const signal of visibleSignals) {
      const signalIdentifierKeys = new Set<string>([
        ...getMentionLookupKeys(signal.sender_phone),
        ...getMentionLookupKeys(signal.sender_lid),
      ])

      for (const signalIdentifierKey of signalIdentifierKeys) {
        if (participantIdentifierKeys.has(signalIdentifierKey)) {
          return 10_000
        }
      }

      const senderName = signal.sender_name?.trim()
      if (!senderName) {
        continue
      }

      const nameScore = participantAliases.reduce((score, alias) => (
        Math.max(score, getAvatarNameMatchScore(senderName, alias))
      ), 0)

      if (nameScore > bestScore) {
        bestScore = nameScore
      }
    }

    return bestScore
  }

  return participants
    .map((participant, index) => ({
      participant,
      index,
      priority: getPriorityScore(participant),
    }))
    .sort((left, right) => {
      if (right.priority !== left.priority) {
        return right.priority - left.priority
      }

      return left.index - right.index
    })
    .map((entry) => entry.participant)
}

function buildDefaultParticipantLookupState(
  contactName: string,
  contactPhone: string | null,
  isGroupConversation: boolean
): ParticipantLookupState {
  return {
    mentionDisplayNames:
      !isGroupConversation && contactPhone && contactName
        ? extendMentionDisplayMap({}, [{ phone: contactPhone, name: contactName }])
        : {},
    mentionProfiles:
      !isGroupConversation && contactPhone && contactName
        ? getMentionLookupKeys(contactPhone).reduce<Record<string, MentionProfile>>((profiles, key) => {
            profiles[key] = {
              displayName: contactName,
              phone: contactPhone,
              avatarUrl: null,
            }
            return profiles
          }, {})
        : {},
    participantAvatarUrls: EMPTY_PARTICIPANT_AVATAR_URLS,
    participantAvatarIdentifiers: EMPTY_PARTICIPANT_AVATAR_IDENTIFIERS,
  }
}

export function getParticipantAvatarSyncKey(
  phone: string,
  supportAccountId: string | null | undefined
): string {
  return `participant:${supportAccountId?.trim() || 'default'}:${phone.trim()}`
}

function getMessageTimestamp(message: MessageRow): number {
  const timestamp = new Date(message.created_at).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

function normalizeComparableThreadText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/@todos\b/gi, 'Todos')
    .replace(/[.,;:!?]+$/g, '')
    .replace(/\s*([,.;:!?])\s*/g, '$1')
    .toLowerCase()
}

function getMessageDedupeBaseKey(message: MessageRow): string {
  const direction = resolveMessageDirection(message)
  const displayBody = parseMessageBody(message.body, direction).displayBody
  const body = normalizeComparableThreadText(displayBody)

  return [
    direction,
    message.media_type ?? '',
    body,
  ].join('|')
}

function getMessageDedupeKeys(message: MessageRow): string[] {
  const baseKey = getMessageDedupeBaseKey(message)
  const timestamp = new Date(message.created_at).getTime()

  if (Number.isNaN(timestamp)) {
    return [baseKey]
  }

  const minuteBucket = Math.floor(timestamp / 60_000)
  const keys: string[] = []
  for (
    let offset = -MESSAGE_DEDUPE_WINDOW_MINUTES;
    offset <= MESSAGE_DEDUPE_WINDOW_MINUTES;
    offset += 1
  ) {
    keys.push(`${baseKey}|${minuteBucket + offset}`)
  }

  return keys
}

export function mergeVisibleMessages(
  serverMessages: MessageRow[],
  localMessages: MessageRow[]
): MessageRow[] {
  const merged: MessageRow[] = []
  const indexById = new Map<string, number>()
  const indexByExternalId = new Map<string, number>()
  const indexByDedupeKey = new Map<string, number[]>()

  const indexMessage = (message: MessageRow, index: number) => {
    indexById.set(message.id, index)

    if (message.external_id) {
      indexByExternalId.set(message.external_id, index)
    }

    for (const key of getMessageDedupeKeys(message)) {
      const indexes = indexByDedupeKey.get(key)
      if (!indexes) {
        indexByDedupeKey.set(key, [index])
        continue
      }

      if (!indexes.includes(index)) {
        indexes.push(index)
      }
    }
  }

  const findMergeIndex = (nextMessage: MessageRow) => {
    const idMatchIndex = indexById.get(nextMessage.id)
    if (idMatchIndex !== undefined) {
      return idMatchIndex
    }

    if (nextMessage.external_id) {
      const externalIdMatchIndex = indexByExternalId.get(nextMessage.external_id)
      if (externalIdMatchIndex !== undefined) {
        return externalIdMatchIndex
      }
    }

    const candidateIndexes = new Set<number>()
    for (const key of getMessageDedupeKeys(nextMessage)) {
      for (const index of indexByDedupeKey.get(key) ?? []) {
        candidateIndexes.add(index)
      }
    }

    for (const candidateIndex of candidateIndexes) {
      const candidate = merged[candidateIndex]
      if (candidate && isSameRenderableMessage(candidate, nextMessage)) {
        return candidateIndex
      }
    }

    for (let candidateIndex = 0; candidateIndex < merged.length; candidateIndex += 1) {
      const candidate = merged[candidateIndex]
      if (candidate && isLikelyEditedMessageEcho(candidate, nextMessage)) {
        return candidateIndex
      }
    }

    if (nextMessage.direction === 'outbound') {
      for (let candidateIndex = 0; candidateIndex < merged.length; candidateIndex += 1) {
        const candidate = merged[candidateIndex]
        if (candidate && isSameRenderableMessage(candidate, nextMessage)) {
          return candidateIndex
        }
      }
    }

    return -1
  }

  const mergeMessage = (nextMessage: MessageRow) => {
    const normalizedMessage = normalizeMessageRow(nextMessage)
    const existingIndex = findMergeIndex(normalizedMessage)

    if (existingIndex === -1) {
      merged.push(normalizedMessage)
      indexMessage(normalizedMessage, merged.length - 1)
      return
    }

    const preferredMessage = pickPreferredRenderableMessage(merged[existingIndex], normalizedMessage)
    merged[existingIndex] = preferredMessage
    indexMessage(preferredMessage, existingIndex)
  }

  for (const message of serverMessages) {
    mergeMessage(message)
  }

  for (const message of localMessages) {
    mergeMessage(message)
  }

  return merged.sort(
    (left, right) => getMessageTimestamp(left) - getMessageTimestamp(right)
  )
}

export function flattenMessagePagesForDisplay(
  pages: MessageRow[][] | undefined
): MessageRow[] {
  if (!pages?.length) {
    return EMPTY_LOCAL_MESSAGES
  }

  return [...pages].reverse().flat()
}

function getOutboundMessageSenderKey(message: MessageRow): string {
  return (
    normalizeParticipantNameKey(getOutboundPrefixSender(message.body)) ||
    normalizeParticipantNameKey(message.sender_name) ||
    'unknown'
  )
}

export function getMessageAuthorKey(message: MessageRow): string {
  const normalizedDirection = message.direction?.trim().toLowerCase()
  if (normalizedDirection === 'outbound') {
    return `outbound:${getOutboundMessageSenderKey(message)}`
  }

  const senderKey =
    message.sender_lid?.trim() ||
    message.sender_phone?.trim() ||
    message.sender_name?.trim().toLowerCase() ||
    'unknown'

  return `inbound:${senderKey}`
}

function getMessageSenderColorKey(message: MessageRow): string {
  if (message.direction?.trim().toLowerCase() === 'outbound') {
    return `outbound:${getOutboundMessageSenderKey(message)}`
  }

  return (
    message.sender_lid?.trim() ||
    message.sender_phone?.trim() ||
    message.sender_name?.trim().toLowerCase() ||
    getMessageAuthorKey(message)
  )
}

function getFallbackSenderColor(index: number): string {
  const hue = Math.round((index * 137.508) % 360)
  return `hsl(${hue} 78% 64%)`
}

function resolveNextSenderColor(key: string, usedColors: Set<string>): string {
  const preferredColor = getStableSenderColor(key)

  if (!usedColors.has(preferredColor)) {
    return preferredColor
  }

  const preferredIndex = WHATSAPP_SENDER_COLORS.indexOf(preferredColor)
  const startIndex = preferredIndex >= 0 ? preferredIndex : 0

  for (let offset = 1; offset <= WHATSAPP_SENDER_COLORS.length; offset += 1) {
    const candidate = WHATSAPP_SENDER_COLORS[(startIndex + offset) % WHATSAPP_SENDER_COLORS.length]
    if (!usedColors.has(candidate)) {
      return candidate
    }
  }

  return getFallbackSenderColor(usedColors.size)
}

function isSameMessageAuthor(left: MessageRow | null, right: MessageRow | null): boolean {
  if (!left || !right) {
    return false
  }

  return getMessageAuthorKey(left) === getMessageAuthorKey(right)
}

function removeMessageFromInfiniteData(
  current: InfiniteData<MessageRow[], string | null> | undefined,
  messageId: string
): InfiniteData<MessageRow[], string | null> | undefined {
  if (!current) {
    return current
  }

  const nextPages = current.pages.map((page) =>
    page.filter((message) => message.id !== messageId)
  )

  const didChange = nextPages.some((page, index) => page.length !== current.pages[index].length)

  if (!didChange) {
    return current
  }

  return {
    ...current,
    pages: nextPages,
  }
}

function replaceMessageInInfiniteData(
  current: InfiniteData<MessageRow[], string | null> | undefined,
  nextMessage: MessageRow
): InfiniteData<MessageRow[], string | null> | undefined {
  if (!current) {
    return current
  }

  let didChange = false
  const nextPages = current.pages.map((page) =>
    page.map((message) => {
      const isSameMessage =
        message.id === nextMessage.id ||
        Boolean(message.external_id && nextMessage.external_id && message.external_id === nextMessage.external_id)

      if (!isSameMessage) {
        return message
      }

      didChange = true
      return {
        ...message,
        ...nextMessage,
      }
    })
  )

  if (!didChange) {
    return current
  }

  return {
    ...current,
    pages: nextPages,
  }
}

export function mergeLatestMessagePageIntoInfiniteData(
  current: InfiniteData<MessageRow[], string | null> | undefined,
  latestPage: MessageRow[]
): InfiniteData<MessageRow[], string | null> {
  if (!current) {
    return {
      pages: [latestPage],
      pageParams: [null],
    }
  }

  const currentLatestPage = current.pages[0] ?? EMPTY_LOCAL_MESSAGES
  const mergedLatestPage = mergeVisibleMessages(latestPage, currentLatestPage)

  return {
    ...current,
    pages: [mergedLatestPage, ...current.pages.slice(1)],
  }
}

interface ThreadScrollAnchorSnapshot {
  messageId: string
  topOffset: number
  messageCount: number
  lastMessageId: string | null
}

type ThreadResizeCompensationMode = 'none' | 'stick-bottom' | 'preserve-anchor'

export function getThreadResizeCompensationMode(
  anchor: ThreadScrollAnchorSnapshot | null,
  currentMessageCount: number,
  currentLastMessageId: string | null,
  nearBottom: boolean,
  shouldStickToBottom: boolean,
  isLoadingOlderMessages: boolean
): ThreadResizeCompensationMode {
  if (!anchor || isLoadingOlderMessages) {
    return 'none'
  }

  if (
    anchor.messageCount !== currentMessageCount ||
    anchor.lastMessageId !== currentLastMessageId
  ) {
    return 'none'
  }

  if (shouldStickToBottom || nearBottom) {
    return 'stick-bottom'
  }

  return 'preserve-anchor'
}

interface MessageThreadProps {
  userId: string
  conversationId: string
  squadId: string
  currentSquadName?: string | null
  contactName: string
  contactAvatarUrl?: string | null
  contactPhone?: string | null
  currentUserDisplayName?: string | null
  userRole?: AppRole
  onBack?: () => void
  backHref?: string
}

export function MessageThread({
  userId,
  conversationId,
  squadId,
  currentSquadName = null,
  contactName,
  contactAvatarUrl = null,
  contactPhone = null,
  currentUserDisplayName = null,
  userRole,
  onBack,
  backHref,
}: MessageThreadProps) {
  const usesAgentInboxApi = canUseAgentInboxApi(userRole)
  const isGroupConversation = isGroupPhone(contactPhone)
  const [resolvedContactName, setResolvedContactName] = useState(contactName)
  const headerSubtitle = isGroupConversation
    ? currentSquadName ?? 'Grupo vinculado'
    : currentSquadName
      ? `Atendimento em ${currentSquadName}`
      : 'Conversa ativa'
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollContentRef = useRef<HTMLDivElement>(null)
  const prevScrollHeight = useRef<number>(0)
  const isFirstLoad = useRef<boolean>(true)
  const shouldStickToBottomRef = useRef<boolean>(true)
  const pendingAutoScrollOnMessageRef = useRef(false)
  const userPausedAutoScrollRef = useRef(false)
  const lastAutoScrolledMessageIdRef = useRef<string | null>(null)
  const isLoadingOlderMessagesRef = useRef(false)
  const lastScrollTopRef = useRef(0)
  const lastScrollIntentRef = useRef<'up' | 'down' | null>(null)
  const scrollUpdateFrameRef = useRef<number | null>(null)
  const initialScrollFrameRef = useRef<number | null>(null)
  const initialScrollSecondFrameRef = useRef<number | null>(null)
  const initialScrollTimeoutRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  const scrollIdleTimeoutRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  const programmaticScrollFrameRef = useRef<number | null>(null)
  const isProgrammaticScrollRef = useRef(false)
  const isUserScrollingRef = useRef(false)
  const showScrollToBottomRef = useRef<boolean>(false)
  const resyncLatestMessagesInFlightRef = useRef<boolean>(false)
  const messageElementByIdRef = useRef(new Map<string, HTMLDivElement>())
  const scrollAnchorRef = useRef<ThreadScrollAnchorSnapshot | null>(null)
  const visibleMessageCountRef = useRef(0)
  const lastVisibleMessageIdRef = useRef<string | null>(null)
  const highlightTimeoutRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null)
  const [forwardMessage, setForwardMessage] = useState<MessageRow | null>(null)
  const [pendingQuotedJumpMessageId, setPendingQuotedJumpMessageId] = useState<string | null>(null)
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false)
  const displayHeaderSubtitle = headerSubtitle.replace('Â·', '/')
  useEffect(() => {
    setResolvedContactName(contactName)
  }, [contactName])

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current !== null) {
        globalThis.clearTimeout(highlightTimeoutRef.current)
        highlightTimeoutRef.current = null
      }
    }
  }, [])

  const defaultParticipantLookupState = useMemo(
    () =>
      buildDefaultParticipantLookupState(
        resolvedContactName,
        contactPhone,
        isGroupConversation
      ),
    [contactPhone, isGroupConversation, resolvedContactName]
  )
  const [participantLookupState, setParticipantLookupState] = useState<ParticipantLookupState>(
    () => defaultParticipantLookupState
  )
  const [mentionableParticipants, setMentionableParticipants] = useState<MentionableParticipant[]>(
    []
  )
  const {
    mentionDisplayNames,
    mentionProfiles,
    participantAvatarUrls,
    participantAvatarIdentifiers,
  } = participantLookupState
  const inboxScope = useInboxStore((state) => state.inboxScope)
  const supportAccountId = useInboxStore((state) => state.supportAccountId)
  const localMessages = useInboxStore(
    (state) => state.threadLocalMessages[conversationId] ?? EMPTY_LOCAL_MESSAGES
  )
  const addThreadLocalMessage = useInboxStore((state) => state.addThreadLocalMessage)
  const upsertThreadLocalMessage = useInboxStore((state) => state.upsertThreadLocalMessage)
  const replaceThreadLocalMessage = useInboxStore((state) => state.replaceThreadLocalMessage)
  const removeThreadLocalMessage = useInboxStore((state) => state.removeThreadLocalMessage)

  const supabase = useMemo(() => createClient(), [])
  const queryClient = useQueryClient()

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
  } = useInfiniteQuery({
    queryKey: ['messages', userId, supportAccountId, inboxScope, conversationId],
    queryFn: ({ pageParam }) =>
      usesAgentInboxApi
        ? fetchAgentMessages(conversationId, pageParam as string | null, userRole === 'supervisor' ? inboxScope : 'ALL')
        : fetchMessagePage(supabase, conversationId, pageParam as string | null),
    initialPageParam: null as string | null,
    getNextPageParam: (firstPageOfGroup: MessageRow[]) =>
      firstPageOfGroup.length === PAGE_SIZE ? firstPageOfGroup[0].created_at : undefined,
    staleTime: MESSAGE_CACHE_STALE_MS,
    gcTime: MESSAGE_CACHE_GC_MS,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  })

  const handleRetryMessages = useCallback(() => {
    void refetch()
  }, [refetch])

  useEffect(() => {
    if (!isError) {
      return
    }

    const retryWhenVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void refetch()
      }
    }

    const retryWhenOnline = () => {
      void refetch()
    }

    document.addEventListener('visibilitychange', retryWhenVisible)
    window.addEventListener('online', retryWhenOnline)

    return () => {
      document.removeEventListener('visibilitychange', retryWhenVisible)
      window.removeEventListener('online', retryWhenOnline)
    }
  }, [isError, refetch])

  const serverMessages = useMemo<MessageRow[]>(
    () => flattenMessagePagesForDisplay(data?.pages),
    [data?.pages]
  )
  const allMessages = useMemo(
    () => mergeVisibleMessages(serverMessages, localMessages),
    [localMessages, serverMessages]
  )
  const visibleMessages = useMemo(
    () => allMessages.filter((message) => hasRenderableMessageContent(message)),
    [allMessages]
  )
  const visibleMessageItems = useMemo(() => {
    if (visibleMessages.length === 0) {
      return EMPTY_MESSAGE_DAY_ITEMS
    }

    let previousDayKey: string | null = null

    return visibleMessages.map((message) => {
      const dayKey = getMessageCalendarDayKey(message.created_at)
      const showDayDivider = dayKey !== previousDayKey
      previousDayKey = dayKey

      return {
        message,
        dayKey,
        showDayDivider,
        dayLabel: showDayDivider ? formatMessageDayLabel(message.created_at) : '',
      }
    })
  }, [visibleMessages])

  const replySenderNameByMessageId = useMemo(() => {
    const senderNameByMessageId = new Map<string, string>()

    for (const [index, message] of visibleMessages.entries()) {
      const resolvedSenderName = resolveQuotedReplySenderNameFromHistory(
        message,
        index,
        visibleMessages,
        resolvedContactName
      )

      if (resolvedSenderName) {
        senderNameByMessageId.set(message.id, resolvedSenderName)
      }
    }

    return senderNameByMessageId
  }, [resolvedContactName, visibleMessages])

  const senderColorByKey = useMemo(() => {
    const colorsByKey = new Map<string, string>()
    const usedColors = new Set<string>()

    for (const { message } of visibleMessageItems) {
      const key = getMessageSenderColorKey(message)
      if (colorsByKey.has(key)) {
        continue
      }

      const color = resolveNextSenderColor(key, usedColors)
      colorsByKey.set(key, color)
      usedColors.add(color)
    }

    return colorsByKey
  }, [visibleMessageItems])

  const participantAvatarUrlByMessageId = useMemo(() => {
    const avatarUrlByMessageId = new Map<string, string | null>()
    if (!isGroupConversation) {
      return avatarUrlByMessageId
    }

    for (const { message } of visibleMessageItems) {
      const senderName = message.sender_name?.trim() ?? ''
      const participantAvatarUrl =
        resolveParticipantAvatarByIdentifier(
          [message.sender_lid, message.sender_phone],
          participantAvatarIdentifiers
        )
        ?? (senderName ? resolveParticipantAvatarUrl(senderName, participantAvatarUrls) : null)

      avatarUrlByMessageId.set(message.id, participantAvatarUrl)
    }

    return avatarUrlByMessageId
  }, [
    isGroupConversation,
    participantAvatarIdentifiers,
    participantAvatarUrls,
    visibleMessageItems,
  ])

  const markProgrammaticScroll = useCallback(() => {
    if (programmaticScrollFrameRef.current !== null) {
      cancelAnimationFrame(programmaticScrollFrameRef.current)
    }

    isProgrammaticScrollRef.current = true
    programmaticScrollFrameRef.current = requestAnimationFrame(() => {
      isProgrammaticScrollRef.current = false
      programmaticScrollFrameRef.current = null
    })
  }, [])

  const captureScrollAnchor = useCallback(() => {
    const element = scrollRef.current
    if (!element) {
      scrollAnchorRef.current = null
      return
    }

    const nearBottom = isMessageViewportNearBottom(element)
    if (shouldStickToBottomRef.current || nearBottom) {
      scrollAnchorRef.current = null
      return
    }

    const containerTop = element.getBoundingClientRect().top
    const messageNodes = element.querySelectorAll<HTMLDivElement>('[data-thread-message-id]')

    for (const messageNode of messageNodes) {
      const messageId = messageNode.dataset.threadMessageId
      if (!messageId) {
        continue
      }

      const rect = messageNode.getBoundingClientRect()
      if (rect.bottom <= containerTop + 1) {
        continue
      }

      scrollAnchorRef.current = {
        messageId,
        topOffset: rect.top - containerTop,
        messageCount: visibleMessageCountRef.current,
        lastMessageId: lastVisibleMessageIdRef.current,
      }
      return
    }

    scrollAnchorRef.current = null
  }, [])

  const updateScrollState = useCallback(() => {
    const element = scrollRef.current
    if (!element) return

    const currentScrollTop = element.scrollTop
    const movedUp = currentScrollTop < lastScrollTopRef.current - 1
    const movedDown = currentScrollTop > lastScrollTopRef.current + 1
    const nearBottom = isMessageViewportNearBottom(element)

    if (!isProgrammaticScrollRef.current && movedUp) {
      lastScrollIntentRef.current = 'up'
      userPausedAutoScrollRef.current = true
      pendingAutoScrollOnMessageRef.current = false
      shouldStickToBottomRef.current = false
    } else if (!isProgrammaticScrollRef.current && movedDown) {
      lastScrollIntentRef.current = 'down'
      if (nearBottom) {
        userPausedAutoScrollRef.current = false
      }
    } else if (isProgrammaticScrollRef.current && nearBottom) {
      lastScrollIntentRef.current = 'down'
      userPausedAutoScrollRef.current = false
    }

    lastScrollTopRef.current = currentScrollTop

    shouldStickToBottomRef.current = nearBottom && !userPausedAutoScrollRef.current
    if (!nearBottom) {
      pendingAutoScrollOnMessageRef.current = false
    }
    const nextShowScrollToBottom = !nearBottom
    if (showScrollToBottomRef.current !== nextShowScrollToBottom) {
      showScrollToBottomRef.current = nextShowScrollToBottom
      setShowScrollToBottom(nextShowScrollToBottom)
    }
    if (nearBottom || shouldStickToBottomRef.current) {
      scrollAnchorRef.current = null
    }
  }, [])

  const scheduleScrollStateUpdate = useCallback(() => {
    if (scrollUpdateFrameRef.current !== null) {
      return
    }

    scrollUpdateFrameRef.current = requestAnimationFrame(() => {
      scrollUpdateFrameRef.current = null
      updateScrollState()
    })
  }, [updateScrollState])

  const clearScrollIdleState = useCallback(() => {
    if (scrollIdleTimeoutRef.current !== null) {
      globalThis.clearTimeout(scrollIdleTimeoutRef.current)
      scrollIdleTimeoutRef.current = null
    }

    isUserScrollingRef.current = false
  }, [])

  const scheduleScrollIdleState = useCallback(() => {
    if (scrollIdleTimeoutRef.current !== null) {
      globalThis.clearTimeout(scrollIdleTimeoutRef.current)
    }

    isUserScrollingRef.current = true
    scrollIdleTimeoutRef.current = globalThis.setTimeout(() => {
      scrollIdleTimeoutRef.current = null
      isUserScrollingRef.current = false
      captureScrollAnchor()
    }, 96)
  }, [captureScrollAnchor])

  const jumpViewportToBottom = useCallback(() => {
    const element = scrollRef.current
    if (!element) return

    const bottomScrollTop = getMessageViewportBottomScrollTop(element)
    markProgrammaticScroll()
    element.scrollTop = bottomScrollTop

    shouldStickToBottomRef.current = true
    userPausedAutoScrollRef.current = false
    pendingAutoScrollOnMessageRef.current = false
    lastScrollTopRef.current = bottomScrollTop
    lastScrollIntentRef.current = 'down'
    scrollAnchorRef.current = null
  }, [markProgrammaticScroll])

  const scrollViewportToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const element = scrollRef.current
    if (!element) return

    if (behavior === 'auto') {
      jumpViewportToBottom()
      return
    }

    markProgrammaticScroll()
    element.scrollTo({
      top: getMessageViewportBottomScrollTop(element),
      behavior,
    })

    shouldStickToBottomRef.current = true
    userPausedAutoScrollRef.current = false
    pendingAutoScrollOnMessageRef.current = false
    lastScrollTopRef.current = getMessageViewportBottomScrollTop(element)
    lastScrollIntentRef.current = 'down'
    scrollAnchorRef.current = null
  }, [jumpViewportToBottom, markProgrammaticScroll])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    scrollViewportToBottom(behavior)
    if (showScrollToBottomRef.current) {
      showScrollToBottomRef.current = false
      setShowScrollToBottom(false)
    }
  }, [scrollViewportToBottom])

  const clearScheduledInitialBottomScroll = useCallback(() => {
    if (initialScrollFrameRef.current !== null) {
      cancelAnimationFrame(initialScrollFrameRef.current)
      initialScrollFrameRef.current = null
    }

    if (initialScrollSecondFrameRef.current !== null) {
      cancelAnimationFrame(initialScrollSecondFrameRef.current)
      initialScrollSecondFrameRef.current = null
    }

    if (initialScrollTimeoutRef.current !== null) {
      globalThis.clearTimeout(initialScrollTimeoutRef.current)
      initialScrollTimeoutRef.current = null
    }

    if (programmaticScrollFrameRef.current !== null) {
      cancelAnimationFrame(programmaticScrollFrameRef.current)
      programmaticScrollFrameRef.current = null
    }

    if (scrollUpdateFrameRef.current !== null) {
      cancelAnimationFrame(scrollUpdateFrameRef.current)
      scrollUpdateFrameRef.current = null
    }

    if (scrollIdleTimeoutRef.current !== null) {
      globalThis.clearTimeout(scrollIdleTimeoutRef.current)
      scrollIdleTimeoutRef.current = null
    }

    isProgrammaticScrollRef.current = false
    isUserScrollingRef.current = false
  }, [])

  const scheduleInitialBottomScroll = useCallback(() => {
    clearScheduledInitialBottomScroll()
    jumpViewportToBottom()

    initialScrollFrameRef.current = requestAnimationFrame(() => {
      initialScrollFrameRef.current = null
      jumpViewportToBottom()

      initialScrollSecondFrameRef.current = requestAnimationFrame(() => {
        initialScrollSecondFrameRef.current = null
        jumpViewportToBottom()
        updateScrollState()
      })
    })

    initialScrollTimeoutRef.current = globalThis.setTimeout(() => {
      initialScrollTimeoutRef.current = null
      if (shouldStickToBottomRef.current) {
        jumpViewportToBottom()
        updateScrollState()
      }
    }, 180)
  }, [clearScheduledInitialBottomScroll, jumpViewportToBottom, updateScrollState])

  const scrollToMessageById = useCallback((messageId: string, behavior: ScrollBehavior = 'smooth') => {
    const element = scrollRef.current
    const messageElement = messageElementByIdRef.current.get(messageId)
    if (!element || !messageElement) {
      return false
    }

    clearScheduledInitialBottomScroll()
    markProgrammaticScroll()
    messageElement.scrollIntoView({ behavior, block: 'center' })

    userPausedAutoScrollRef.current = true
    shouldStickToBottomRef.current = false
    pendingAutoScrollOnMessageRef.current = false
    lastScrollIntentRef.current = null
    if (!showScrollToBottomRef.current) {
      showScrollToBottomRef.current = true
      setShowScrollToBottom(true)
    }

    setHighlightedMessageId(messageId)
    if (highlightTimeoutRef.current !== null) {
      globalThis.clearTimeout(highlightTimeoutRef.current)
    }
    highlightTimeoutRef.current = globalThis.setTimeout(() => {
      highlightTimeoutRef.current = null
      setHighlightedMessageId((current) => (current === messageId ? null : current))
    }, JUMP_HIGHLIGHT_MS)

    requestAnimationFrame(() => {
      lastScrollTopRef.current = element.scrollTop
      updateScrollState()
    })

    return true
  }, [clearScheduledInitialBottomScroll, markProgrammaticScroll, updateScrollState])

  useLayoutEffect(() => {
    if (!pendingQuotedJumpMessageId) {
      return
    }

    if (scrollToMessageById(pendingQuotedJumpMessageId)) {
      setPendingQuotedJumpMessageId(null)
    }
  }, [pendingQuotedJumpMessageId, scrollToMessageById, visibleMessages.length])

  useLayoutEffect(() => {
    clearScheduledInitialBottomScroll()
    isFirstLoad.current = true
    shouldStickToBottomRef.current = true
    pendingAutoScrollOnMessageRef.current = false
    userPausedAutoScrollRef.current = false
    lastAutoScrolledMessageIdRef.current = null
    isLoadingOlderMessagesRef.current = false
    lastScrollTopRef.current = 0
    lastScrollIntentRef.current = null
    prevScrollHeight.current = 0
    showScrollToBottomRef.current = false
    setShowScrollToBottom(false)
    setReplyTarget(null)
    setForwardMessage(null)
    setPendingQuotedJumpMessageId(null)
    setHighlightedMessageId(null)
    setIsGroupInfoOpen(false)
    scrollAnchorRef.current = null
    messageElementByIdRef.current.clear()
    if (highlightTimeoutRef.current !== null) {
      globalThis.clearTimeout(highlightTimeoutRef.current)
      highlightTimeoutRef.current = null
    }

    const element = scrollRef.current
    if (element) {
      const bottomScrollTop = getMessageViewportBottomScrollTop(element)
      markProgrammaticScroll()
      element.scrollTop = bottomScrollTop
      lastScrollTopRef.current = element.scrollTop
    }

    return clearScheduledInitialBottomScroll
  }, [clearScheduledInitialBottomScroll, conversationId, markProgrammaticScroll])

  const addOptimistic = useCallback((message: MessageRow) => {
    addThreadLocalMessage(conversationId, normalizeMessageRow(message))
  }, [addThreadLocalMessage, conversationId])

  const clearOptimistic = useCallback((messageId: string) => {
    removeThreadLocalMessage(conversationId, messageId)
  }, [conversationId, removeThreadLocalMessage])

  const handleMessageSent = useCallback((confirmed: MessageRow, optimisticId: string) => {
    replaceThreadLocalMessage(conversationId, optimisticId, normalizeMessageRow(confirmed))
    requestAnimationFrame(() => scrollToBottom('auto'))
  }, [conversationId, replaceThreadLocalMessage, scrollToBottom])

  const handleMessageFailed = useCallback((optimisticId: string, failedMessage?: MessageRow) => {
    if (failedMessage) {
      replaceThreadLocalMessage(conversationId, optimisticId, normalizeMessageRow(failedMessage))
      requestAnimationFrame(() => scrollToBottom('auto'))
      return
    }

    clearOptimistic(optimisticId)
  }, [clearOptimistic, conversationId, replaceThreadLocalMessage, scrollToBottom])

  const handleMessageDeleted = useCallback(async (message: MessageRow) => {
    const queryKey = ['messages', userId, supportAccountId, inboxScope, conversationId] as const
    const previousPages = queryClient.getQueryData<InfiniteData<MessageRow[], string | null>>(queryKey)

    removeThreadLocalMessage(conversationId, message.id)
    queryClient.setQueryData<InfiniteData<MessageRow[], string | null>>(queryKey, (current) =>
      removeMessageFromInfiniteData(current, message.id)
    )

    try {
      await deleteAgentMessage(conversationId, message.id)
    } catch (error) {
      upsertThreadLocalMessage(conversationId, message)
      queryClient.setQueryData(queryKey, previousPages)
      await queryClient.invalidateQueries({ queryKey, exact: true })
      import('sonner')
        .then(({ toast }) =>
          toast.error(error instanceof Error ? error.message : 'Erro ao apagar mensagem.')
        )
        .catch(() => {})
      return
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey, exact: true }),
      queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          ['conversations', 'conversations-search', 'conversation'].includes(
            String(query.queryKey[0] ?? '')
          ) &&
          query.queryKey[1] === userId,
      }),
    ])

    import('sonner')
      .then(({ toast }) => toast.success('Mensagem apagada do Elevax.'))
      .catch(() => {})
  }, [
    conversationId,
    inboxScope,
    queryClient,
    removeThreadLocalMessage,
    supportAccountId,
    upsertThreadLocalMessage,
    userId,
  ])

  const handleMessageEdited = useCallback(async (message: MessageRow, text: string) => {
    const queryKey = ['messages', userId, supportAccountId, inboxScope, conversationId] as const
    const previousPages = queryClient.getQueryData<InfiniteData<MessageRow[], string | null>>(queryKey)
    const editedBodies = buildEditedOutboundBodies(message.body, text)
    const optimisticMessage = normalizeMessageRow({
      ...message,
      body: editedBodies.persistedBody,
      edited_at: new Date().toISOString(),
      edited_by: userId,
      original_body: message.original_body ?? message.body,
      edit_count: (message.edit_count ?? 0) + 1,
    })

    upsertThreadLocalMessage(conversationId, optimisticMessage)
    queryClient.setQueryData<InfiniteData<MessageRow[], string | null>>(queryKey, (current) =>
      replaceMessageInInfiniteData(current, optimisticMessage)
    )

    try {
      const confirmedMessage = normalizeMessageRow(
        await editAgentMessage(conversationId, message.id, text)
      )
      upsertThreadLocalMessage(conversationId, confirmedMessage)
      queryClient.setQueryData<InfiniteData<MessageRow[], string | null>>(queryKey, (current) =>
        replaceMessageInInfiniteData(current, confirmedMessage)
      )
    } catch (error) {
      upsertThreadLocalMessage(conversationId, message)
      queryClient.setQueryData(queryKey, previousPages)
      await queryClient.invalidateQueries({ queryKey, exact: true })
      import('sonner')
        .then(({ toast }) =>
          toast.error(error instanceof Error ? error.message : 'Erro ao editar mensagem.')
        )
        .catch(() => {})
      throw error
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey, exact: true }),
      queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          ['conversations', 'conversations-search', 'conversation'].includes(
            String(query.queryKey[0] ?? '')
          ) &&
          query.queryKey[1] === userId,
      }),
    ])

    import('sonner')
      .then(({ toast }) => toast.success('Mensagem editada.'))
      .catch(() => {})
  }, [
    conversationId,
    inboxScope,
    queryClient,
    supportAccountId,
    upsertThreadLocalMessage,
    userId,
  ])

  const handleInboundRealtime = useCallback(() => {
    const element = scrollRef.current
    const shouldAutoScroll =
      !userPausedAutoScrollRef.current &&
      (element ? isMessageViewportNearBottom(element) : shouldStickToBottomRef.current)

    pendingAutoScrollOnMessageRef.current = shouldAutoScroll
    shouldStickToBottomRef.current = shouldAutoScroll
  }, [])

  const resyncLatestMessages = useCallback(async () => {
    if (resyncLatestMessagesInFlightRef.current) {
      return
    }

    resyncLatestMessagesInFlightRef.current = true

    try {
      const latestPage = usesAgentInboxApi
        ? await fetchAgentMessages(conversationId, null, userRole === 'supervisor' ? inboxScope : 'ALL')
        : await fetchMessagePage(supabase, conversationId, null)

      queryClient.setQueryData<InfiniteData<MessageRow[], string | null>>(
        ['messages', userId, supportAccountId, inboxScope, conversationId],
        (current) => {
          return mergeLatestMessagePageIntoInfiniteData(current, latestPage)
        }
      )
    } catch (error) {
      console.warn('[messages] realtime resync failed; keeping current thread cache.', error)
    } finally {
      resyncLatestMessagesInFlightRef.current = false
    }
  }, [conversationId, inboxScope, queryClient, supabase, supportAccountId, userId, userRole, usesAgentInboxApi])

  useMessageRealtime(conversationId, squadId, handleInboundRealtime, () => {
    void resyncLatestMessages()
  }, isGroupConversation)

  useEffect(() => {
    if (!isGroupConversation) {
      return
    }

    const controller = new AbortController()
    const loadParticipants = async (forceRefresh = false) => {
      const cachedResponse = forceRefresh ? null : participantResponseCache.get(conversationId)
      if (cachedResponse && Date.now() - cachedResponse.ts < PARTICIPANT_CACHE_TTL_MS) {
        return cachedResponse.data
      }

      const response = await fetch(`/api/conversations/${conversationId}/participants`, {
        signal: controller.signal,
      })
      if (!response.ok) {
        return {
          participants: [] as ConversationParticipant[],
          senderProfiles: [] as ConversationSenderProfile[],
        }
      }
      const payload = await response.json() as ParticipantResponse
      participantResponseCache.set(conversationId, {
        data: payload,
        ts: Date.now(),
      })
      return payload
    }

    const applyParticipantResponse = (data: ParticipantResponse) => {
      const participants = data.participants ?? []
      const senderProfiles = data.senderProfiles ?? []
      const nextMaps = buildParticipantAvatarMaps(participants, senderProfiles)
      setMentionableParticipants(
        participants.map((participant) => ({
          phone: participant.phone,
          lid: participant.lid ?? null,
          name: participant.name,
          aliases: participant.aliases ?? [],
        }))
      )

      setParticipantLookupState({
        mentionDisplayNames: nextMaps.mentionDisplayNames,
        mentionProfiles: nextMaps.mentionProfiles,
        participantAvatarUrls: nextMaps.participantAvatarUrls,
        participantAvatarIdentifiers: nextMaps.participantAvatarIdentifiers,
      })

      return { participants, senderProfiles }
    }

    const refreshMissingParticipantAvatars = async (data: ParticipantResponse) => {
      const participants = data.participants ?? []
      const senderProfiles = data.senderProfiles ?? []
      const prioritizedParticipants = orderParticipantsForAvatarRefresh(participants, visibleMessages)
      const contactsToRefresh = Array.from(
        prioritizedParticipants.reduce((requests, participant) => {
          if (!participant.phone || getSafeAvatarUrl(participant.avatarUrl)) {
            return requests
          }

          const syncRequest = {
            phone: participant.phone,
            supportAccountId,
          } satisfies ParticipantAvatarSyncRequest
          const syncKey = getParticipantAvatarSyncKey(syncRequest.phone, syncRequest.supportAccountId)

          if (!shouldQueueAvatarSync(syncKey, PARTICIPANT_AVATAR_SYNC_TTL_MS)) {
            return requests
          }

          requests.set(syncKey, syncRequest)
          return requests
        }, new Map<string, ParticipantAvatarSyncRequest>())
          .values()
      ).slice(0, PARTICIPANT_AVATAR_SYNC_LIMIT)

      if (contactsToRefresh.length === 0) {
        return
      }

      const syncKeys = contactsToRefresh.map((request) =>
        getParticipantAvatarSyncKey(request.phone, request.supportAccountId)
      )
      markAvatarSyncQueued(syncKeys)

      const syncResponse = await fetch('/api/contacts/sync-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: contactsToRefresh }),
        signal: controller.signal,
      }).catch(() => null)

      completeAvatarSync(syncKeys)

      if (!syncResponse?.ok || controller.signal.aborted) {
        return
      }

      const syncResult = await syncResponse.json().catch(() => null) as ParticipantAvatarSyncResult | null
      const syncedContacts = (syncResult?.contacts ?? []).filter((contact) => {
        const safePhone = contact.phone?.trim()
        const safeAvatarUrl = getSafeAvatarUrl(contact.avatar_url)
        return Boolean(safePhone && safeAvatarUrl)
      })

      if (syncedContacts.length > 0) {
        const syncedContactsByPhone = new Map(
          syncedContacts.map((contact) => [contact.phone.trim(), contact])
        )
        const optimisticData: ParticipantResponse = {
          participants: participants.map((participant) => {
            const syncedContact = syncedContactsByPhone.get(participant.phone.trim())
            if (!syncedContact) {
              return participant
            }

            const optimisticAvatarUrl = getSafeAvatarUrl(syncedContact.avatar_url) ?? participant.avatarUrl ?? null
            const optimisticName = syncedContact.name?.trim()

            return {
              ...participant,
              name: participant.name || optimisticName || participant.name,
              avatarUrl: optimisticAvatarUrl,
              aliases: Array.from(
                new Set(
                  [
                    participant.name,
                    optimisticName,
                    ...(participant.aliases ?? []),
                  ].filter((value): value is string => Boolean(value?.trim()))
                )
              ),
            }
          }),
          senderProfiles,
        }

        participantResponseCache.set(conversationId, {
          data: optimisticData,
          ts: Date.now(),
        })
        applyParticipantResponse(optimisticData)
      }

      const refreshed = await loadParticipants(true).catch(() => null)
      if (!refreshed || controller.signal.aborted) {
        return
      }

      participantResponseCache.set(conversationId, {
        data: refreshed,
        ts: Date.now(),
      })
      applyParticipantResponse(refreshed)
    }

    let participantLoadIdleHandle: number | null = null
    let participantLoadTimeoutHandle: ReturnType<typeof globalThis.setTimeout> | null = null
    let avatarIdleHandle: number | null = null
    let avatarTimeoutHandle: ReturnType<typeof globalThis.setTimeout> | null = null

    const scheduleAvatarRefresh = (data: ParticipantResponse) => {
      if (typeof window === 'undefined') {
        return
      }

      const browserWindow = window as Window & typeof globalThis
      const runRefresh = () => {
        if (controller.signal.aborted) {
          return
        }

        void refreshMissingParticipantAvatars(data)
      }

      if ('requestIdleCallback' in browserWindow) {
        avatarIdleHandle = browserWindow.requestIdleCallback(runRefresh, {
          timeout: PARTICIPANT_AVATAR_SYNC_DELAY_MS,
        })
        return
      }

      avatarTimeoutHandle = globalThis.setTimeout(runRefresh, PARTICIPANT_AVATAR_SYNC_DELAY_MS)
    }

    const run = async () => {
      try {
        const initialData = await loadParticipants()
        applyParticipantResponse(initialData)
        scheduleAvatarRefresh(initialData)
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return
        }

        setMentionableParticipants([])
        setParticipantLookupState(defaultParticipantLookupState)
      }
    }

    const scheduleParticipantLoad = () => {
      if (typeof window === 'undefined') {
        void run()
        return
      }

      const browserWindow = window as Window & typeof globalThis
      const runLoad = () => {
        if (!controller.signal.aborted) {
          void run()
        }
      }

      if ('requestIdleCallback' in browserWindow) {
        participantLoadIdleHandle = browserWindow.requestIdleCallback(runLoad, {
          timeout: PARTICIPANT_LOAD_DELAY_MS,
        })
        return
      }

      participantLoadTimeoutHandle = globalThis.setTimeout(runLoad, PARTICIPANT_LOAD_DELAY_MS)
    }

    scheduleParticipantLoad()

    return () => {
      controller.abort()

      if (typeof window === 'undefined') {
        return
      }

      const browserWindow = window as Window & typeof globalThis
      if (participantLoadIdleHandle !== null && 'cancelIdleCallback' in browserWindow) {
        browserWindow.cancelIdleCallback(participantLoadIdleHandle)
      }

      if (avatarIdleHandle !== null && 'cancelIdleCallback' in browserWindow) {
        browserWindow.cancelIdleCallback(avatarIdleHandle)
      }

      if (participantLoadTimeoutHandle !== null) {
        browserWindow.clearTimeout(participantLoadTimeoutHandle)
      }

      if (avatarTimeoutHandle !== null) {
        browserWindow.clearTimeout(avatarTimeoutHandle)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- visibleMessages omitido intencionalmente: adicioná-lo causaria re-runs excessivos a cada scroll
  }, [conversationId, defaultParticipantLookupState, isGroupConversation, supportAccountId])

  const handleReply = useCallback((nextReplyTarget: ReplyTarget) => {
    setReplyTarget(nextReplyTarget)
  }, [])

  const handleForward = useCallback((message: MessageRow) => {
    setForwardMessage(message)
  }, [])

  const handleQuotedMessageClick = useCallback(async (message: MessageRow) => {
    const findTargetId = (messages: MessageRow[]) => {
      const sourceIndex = messages.findIndex((candidate) => candidate.id === message.id)
      return findQuotedMessageTargetId(message, sourceIndex, messages, resolvedContactName)
    }

    const loadedTargetId = findTargetId(visibleMessages)
    if (loadedTargetId) {
      setPendingQuotedJumpMessageId(loadedTargetId)
      return
    }

    if (!hasNextPage || isFetchingNextPage || isLoadingOlderMessagesRef.current) {
      import('sonner')
        .then(({ toast }) => toast.info('Nao encontrei essa mensagem no historico carregado.'))
        .catch(() => {})
      return
    }

    clearScheduledInitialBottomScroll()
    isLoadingOlderMessagesRef.current = true
    prevScrollHeight.current = scrollRef.current?.scrollHeight ?? 0

    try {
      let canLoadMore: boolean = hasNextPage

      for (let loadCount = 0; loadCount < QUOTED_MESSAGE_LOOKUP_PAGE_LIMIT && canLoadMore; loadCount += 1) {
        const result = await fetchNextPage()
        const pages = result.data?.pages

        if (!pages) {
          canLoadMore = Boolean(result.hasNextPage)
          continue
        }

        const mergedMessages = mergeVisibleMessages(
          flattenMessagePagesForDisplay(pages),
          localMessages
        ).filter((candidate) => hasRenderableMessageContent(candidate))
        const targetId = findTargetId(mergedMessages)

        if (targetId) {
          setPendingQuotedJumpMessageId(targetId)
          return
        }

        canLoadMore = Boolean(result.hasNextPage)
        prevScrollHeight.current = scrollRef.current?.scrollHeight ?? prevScrollHeight.current
      }

      import('sonner')
        .then(({ toast }) => toast.info('Nao consegui localizar a mensagem original neste historico.'))
        .catch(() => {})
    } finally {
      isLoadingOlderMessagesRef.current = false
    }
  }, [
    clearScheduledInitialBottomScroll,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    localMessages,
    resolvedContactName,
    visibleMessages,
  ])

  const handleToolbarPlaceholder = useCallback((actionLabel: string) => {
    import('sonner')
      .then(({ toast }) =>
        toast.info(`${actionLabel} ainda nao esta conectado nesta tela de teste.`)
      )
      .catch(() => {})
  }, [])

  const lastMessageId = visibleMessages[visibleMessages.length - 1]?.id
  visibleMessageCountRef.current = visibleMessages.length
  lastVisibleMessageIdRef.current = lastMessageId ?? null

  useLayoutEffect(() => {
    if (isFirstLoad.current && visibleMessages.length > 0) {
      scheduleInitialBottomScroll()
      lastAutoScrolledMessageIdRef.current = lastMessageId ?? null
      isFirstLoad.current = false
    }
  }, [lastMessageId, scheduleInitialBottomScroll, visibleMessages.length])

  useLayoutEffect(() => {
    if (prevScrollHeight.current > 0 && scrollRef.current) {
      const newScrollHeight = scrollRef.current.scrollHeight
      markProgrammaticScroll()
      scrollRef.current.scrollTop += newScrollHeight - prevScrollHeight.current
      lastScrollTopRef.current = scrollRef.current.scrollTop
      prevScrollHeight.current = 0
      scheduleScrollStateUpdate()
    }
  }, [data?.pages.length, markProgrammaticScroll, scheduleScrollStateUpdate])

  useLayoutEffect(() => {
    const canAutoScrollToNewMessage =
      Boolean(lastMessageId) &&
      lastAutoScrolledMessageIdRef.current !== lastMessageId &&
      (
        pendingAutoScrollOnMessageRef.current ||
        (shouldStickToBottomRef.current && !showScrollToBottomRef.current)
      )

    if (!isFirstLoad.current && canAutoScrollToNewMessage) {
      lastAutoScrolledMessageIdRef.current = lastMessageId ?? null
      pendingAutoScrollOnMessageRef.current = false
      scrollViewportToBottom('auto')
      scheduleScrollStateUpdate()
    } else {
      pendingAutoScrollOnMessageRef.current = false
      scheduleScrollStateUpdate()
    }
  }, [lastMessageId, scheduleScrollStateUpdate, scrollViewportToBottom])

  useLayoutEffect(() => {
    captureScrollAnchor()
  }, [captureScrollAnchor, data?.pages.length, lastMessageId, visibleMessages.length])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return

    lastScrollTopRef.current = element.scrollTop
    updateScrollState()
    const handleScroll = () => {
      const currentElement = scrollRef.current
      const hasManualScroll =
        Boolean(currentElement) &&
        !isProgrammaticScrollRef.current &&
        Math.abs((currentElement?.scrollTop ?? 0) - lastScrollTopRef.current) > 1

      if (hasManualScroll) {
        clearScheduledInitialBottomScroll()
      }

      scheduleScrollStateUpdate()
      scheduleScrollIdleState()
    }

    const handleWheel = (event: WheelEvent) => {
      clearScheduledInitialBottomScroll()
      scheduleScrollIdleState()

      if (event.deltaY < 0) {
        lastScrollIntentRef.current = 'up'
        userPausedAutoScrollRef.current = true
        pendingAutoScrollOnMessageRef.current = false
        shouldStickToBottomRef.current = false
        return
      }

      if (event.deltaY > 0) {
        lastScrollIntentRef.current = 'down'
      }
    }

    element.addEventListener('scroll', handleScroll, { passive: true })
    element.addEventListener('wheel', handleWheel, { passive: true })

    return () => {
      element.removeEventListener('scroll', handleScroll)
      element.removeEventListener('wheel', handleWheel)
    }
  }, [
    clearScheduledInitialBottomScroll,
    scheduleScrollIdleState,
    scheduleScrollStateUpdate,
    updateScrollState,
  ])

  useEffect(() => {
    const element = scrollRef.current
    const contentElement = scrollContentRef.current
    if (!element || !contentElement || typeof ResizeObserver === 'undefined') {
      return
    }

    const observer = new ResizeObserver(() => {
      const compensationMode = getThreadResizeCompensationMode(
        scrollAnchorRef.current,
        visibleMessageCountRef.current,
        lastVisibleMessageIdRef.current,
        isMessageViewportNearBottom(element),
        shouldStickToBottomRef.current,
        isLoadingOlderMessagesRef.current
      )

      if (isUserScrollingRef.current && compensationMode !== 'stick-bottom') {
        return
      }

      if (compensationMode === 'stick-bottom') {
        jumpViewportToBottom()
        scheduleScrollStateUpdate()
        return
      }

      if (compensationMode === 'preserve-anchor') {
        const anchor = scrollAnchorRef.current
        const anchorElement = anchor ? messageElementByIdRef.current.get(anchor.messageId) : null

        if (anchor && anchorElement) {
          const containerTop = element.getBoundingClientRect().top
          const nextTopOffset = anchorElement.getBoundingClientRect().top - containerTop
          const delta = nextTopOffset - anchor.topOffset

          if (Math.abs(delta) > 1) {
            markProgrammaticScroll()
            element.scrollTop += delta
            lastScrollTopRef.current = element.scrollTop
          }
        }
      }

      scheduleScrollStateUpdate()
    })

    observer.observe(contentElement)

    return () => {
      observer.disconnect()
    }
  }, [jumpViewportToBottom, markProgrammaticScroll, scheduleScrollStateUpdate])

  useEffect(() => {
    return clearScrollIdleState
  }, [clearScrollIdleState])

  const handleLoadOlderMessages = useCallback(async () => {
    const element = scrollRef.current
    if (!element || !hasNextPage || isFetchingNextPage || isLoadingOlderMessagesRef.current) {
      return
    }

    clearScheduledInitialBottomScroll()
    isLoadingOlderMessagesRef.current = true
    prevScrollHeight.current = element.scrollHeight
    userPausedAutoScrollRef.current = true
    shouldStickToBottomRef.current = false
    pendingAutoScrollOnMessageRef.current = false

    try {
      await fetchNextPage()
    } finally {
      isLoadingOlderMessagesRef.current = false
    }
  }, [clearScheduledInitialBottomScroll, fetchNextPage, hasNextPage, isFetchingNextPage])

  if (isLoading) {
    return (
      <div className="empty-state chat-panel-empty">
        <div className="empty-label">Carregando mensagens...</div>
      </div>
    )
  }

  if (isError) {
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'

    return (
      <div className="empty-state chat-panel-empty">
        <div className="thread-error-card" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <div>
            <strong>Nao foi possivel carregar as mensagens</strong>
            <p>
              A conexao oscilou ou a API demorou para responder. Nada foi apagado; tente
              sincronizar novamente.
            </p>
            <small>{errorMessage}</small>
          </div>
          <button type="button" className="thread-error-retry" onClick={handleRetryMessages}>
            <RefreshCw size={15} aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="thread-shell">
      <div className={`thread-header ${isGroupConversation ? 'thread-header--group' : 'thread-header--direct'}`}>
        {onBack ? (
          <button type="button" onClick={onBack} className="thread-back thread-back--button" aria-label="Voltar para conversas">
            <ChevronLeft size={16} />
            <span>Voltar</span>
          </button>
        ) : backHref ? (
          <Link href={backHref} className="thread-back" aria-label="Voltar para conversas">
            <ChevronLeft size={16} />
            <span>Voltar</span>
          </Link>
        ) : null}

        {isGroupConversation ? (
          <button
            type="button"
            className="thread-header-trigger"
            onClick={() => setIsGroupInfoOpen(true)}
            aria-label={`Abrir informacoes do grupo ${resolvedContactName}`}
          >
            <Avatar
              name={resolvedContactName}
              src={getSafeAvatarUrl(contactAvatarUrl)}
              alt={`Avatar de ${resolvedContactName}`}
              size="md"
              fallbackType="group"
              className="thread-header-avatar"
            />

            <div className="thread-header-copy">
              <div className="thread-header-title">{resolvedContactName}</div>
              <div className="thread-header-subtitle">{displayHeaderSubtitle}</div>
            </div>

            <ChevronRight size={16} className="thread-header-chevron" />
          </button>
        ) : (
          <>
            <Avatar
              name={resolvedContactName}
              src={getSafeAvatarUrl(contactAvatarUrl)}
              alt={`Avatar de ${resolvedContactName}`}
              size="md"
              fallbackType="person"
              className="thread-header-avatar"
            />

            <div className="thread-header-copy">
              <div className="thread-header-title">{resolvedContactName}</div>
              <div className="thread-header-subtitle">{displayHeaderSubtitle}</div>
            </div>
          </>
        )}

        <div className="thread-header-actions">
          {!isGroupConversation && contactPhone ? (
            <ContactAliasDialog
              userId={userId}
              conversationId={conversationId}
              contactName={resolvedContactName}
              contactPhone={contactPhone}
              onNameUpdated={setResolvedContactName}
            />
          ) : null}
          <div className="thread-quick-toolbar" aria-label="Acoes rapidas da conversa">
            <ConversationTransferControl
              conversationId={conversationId}
              currentSquadName={currentSquadName}
            />
            <button
              type="button"
              className="thread-toolbar-button thread-toolbar-button--neutral"
              onClick={() => handleToolbarPlaceholder('Notas')}
            >
              <StickyNote size={14} aria-hidden="true" />
              <span>Notas</span>
            </button>
            <button
              type="button"
              className="thread-toolbar-button thread-toolbar-button--neutral"
              onClick={() => {
                if (isGroupConversation) {
                  setIsGroupInfoOpen(true)
                  return
                }

                handleToolbarPlaceholder('Dados do cliente')
              }}
            >
              {isGroupConversation ? <FileText size={14} aria-hidden="true" /> : <UserRound size={14} aria-hidden="true" />}
              <span>Dados</span>
            </button>
          </div>
        </div>
      </div>

      <div className="thread-body">
        <div ref={scrollRef} className="thread-messages">
          <div ref={scrollContentRef} className="thread-messages-content">
            <div className="thread-history-control">
              {isFetchingNextPage ? (
                <p className="thread-loader">Carregando mensagens antigas...</p>
              ) : hasNextPage ? (
                <button
                  type="button"
                  className="thread-load-older-button"
                  onClick={handleLoadOlderMessages}
                >
                  Carregar mensagens antigas
                </button>
              ) : null}
            </div>

            {visibleMessageItems.map(({ message, showDayDivider, dayLabel }, index) => {
              const previousItem = visibleMessageItems[index - 1] ?? null
              const nextItem = visibleMessageItems[index + 1] ?? null
              const isGroupedWithPrevious =
                !showDayDivider && isSameMessageAuthor(message, previousItem?.message ?? null)
              const isGroupedWithNext =
                Boolean(nextItem) &&
                !nextItem?.showDayDivider &&
                isSameMessageAuthor(message, nextItem?.message ?? null)
              const senderName =
                message.sender_name?.trim() ||
                (
                  isGroupConversation
                    ? resolveParticipantDisplayNameByIdentifiers(
                        [message.sender_phone, message.sender_lid],
                        mentionDisplayNames
                      )
                    : null
                ) ||
                ''
              const avatarUrl = isGroupConversation
                ? participantAvatarUrlByMessageId.get(message.id) ?? null
                : getSafeAvatarUrl(contactAvatarUrl)
              const avatarName = senderName || resolvedContactName
              const avatarFallbackType =
                isGroupConversation && senderName ? 'person' : isGroupConversation ? 'group' : 'person'

              return (
                <div
                  key={message.id}
                  data-thread-message-id={message.id}
                  ref={(node) => {
                    if (node) {
                      messageElementByIdRef.current.set(message.id, node)
                    } else {
                      messageElementByIdRef.current.delete(message.id)
                    }
                  }}
                  className={`thread-message-item ${isGroupedWithPrevious ? 'is-same-author' : 'is-new-author'} ${highlightedMessageId === message.id ? 'is-jump-highlight' : ''}`}
                >
                  {showDayDivider && dayLabel ? (
                    <div className="thread-day-divider" aria-label={`Mensagens de ${dayLabel}`}>
                      <span className="thread-day-divider__line" />
                      <span className="thread-day-divider__label">{dayLabel}</span>
                      <span className="thread-day-divider__line" />
                    </div>
                  ) : null}

                  <MessageBubble
                    message={message}
                    fallbackSenderName={resolvedContactName}
                    onDelete={handleMessageDeleted}
                    onEdit={handleMessageEdited}
                    avatarName={avatarName}
                    avatarUrl={avatarUrl}
                    avatarFallbackType={avatarFallbackType}
                    mentionDisplayNames={mentionDisplayNames}
                    mentionProfiles={mentionProfiles}
                    currentUserDisplayName={currentUserDisplayName}
                    currentSquadName={currentSquadName}
                    senderColor={senderColorByKey.get(getMessageSenderColorKey(message))}
                    senderNameOverride={senderName || null}
                    replySenderNameOverride={replySenderNameByMessageId.get(message.id) ?? null}
                    onReply={handleReply}
                    onForward={handleForward}
                    onQuotedMessageClick={handleQuotedMessageClick}
                    isGroupedWithPrevious={isGroupedWithPrevious}
                    isGroupedWithNext={isGroupedWithNext}
                  />
                </div>
              )
            })}
          </div>
        </div>

        {showScrollToBottom && (
          <button
            type="button"
            className="thread-scroll-bottom"
            onClick={() => scrollToBottom('auto')}
            aria-label="Ir para a ultima mensagem"
            title="Ir para a ultima mensagem"
          >
            <ChevronDown size={18} />
          </button>
        )}
      </div>

      <MessageComposer
        conversationId={conversationId}
        addOptimistic={addOptimistic}
        onMessageSent={handleMessageSent}
        onMessageFailed={handleMessageFailed}
        replyTarget={replyTarget}
        onCancelReply={() => setReplyTarget(null)}
        participants={isGroupConversation ? mentionableParticipants : []}
        enableCommandTemplates={isGroupConversation}
      />

      {isGroupInfoOpen ? (
        <GroupInfoDrawer
          open={isGroupInfoOpen}
          onOpenChange={setIsGroupInfoOpen}
          userId={userId}
          conversationId={conversationId}
          contactName={resolvedContactName}
          contactPhone={contactPhone}
          contactAvatarUrl={contactAvatarUrl}
        />
      ) : null}

      {forwardMessage ? (
        <ForwardMessageDialog
          open={Boolean(forwardMessage)}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setForwardMessage(null)
            }
          }}
          message={forwardMessage}
          currentConversationId={conversationId}
          userId={userId}
          userRole={userRole}
          inboxScope={inboxScope}
          supportAccountId={supportAccountId}
        />
      ) : null}
    </div>
  )
}
