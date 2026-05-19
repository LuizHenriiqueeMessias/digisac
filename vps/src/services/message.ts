import { supabaseAdmin } from '../lib/supabase.js'
import { sendRealtimeBroadcast } from '../lib/realtimeBroadcast.js'
import type { ZApiMessagePayload } from '../types/zapi.js'
import { uploadMediaFromUrl } from './mediaUpload.js'
import { resolveSlaAlert } from './sla.js'
import { extractContactBody } from './vCardParser.js'
import { isSlaGroupFollowupEnabled, resolveSlaGroupFollowups } from './slaGroupFollowup.js'
import { handleMondayDemandCommand } from './mondayDemandCommand.js'
import {
  fetchZapiWithClientTokenFallback,
  getConfiguredZapiAccounts,
  DEFAULT_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  getSupportAccountId,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiRuntimeAccount,
} from '../lib/zapiAccounts.js'

const STICKER_FALLBACK_SENTINEL = '[[_sticker_]]'
const MIN_VALID_ZAPI_MOMENT_MS = Date.UTC(2000, 0, 1)
const MAX_ZAPI_MOMENT_FUTURE_DRIFT_MS = 60 * 60 * 1000
const OUTBOUND_EDIT_ECHO_WINDOW_MS = 30 * 60 * 1000
const MISFLAGGED_INBOUND_ECHO_WINDOW_MS = 2 * 60 * 1000
const INTERNAL_SENDER_NAMES_CACHE_MS = 5 * 60 * 1000
const REPLY_EXCERPT_MAX_LENGTH = 120
const SHOPEE_DEFAULT_SQUAD_NAME = 'Jaguar'
const MEDIA_EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

let internalSenderMembershipCache: { loadedAt: number; namesBySquadId: Map<string, Set<string>> } | null = null
const squadIdByNameCache = new Map<string, string | null>()

type WebhookAccountContext = {
  account: ZapiRuntimeAccount
  supportAccountId: string | null
  fallbackSquadId: string | null
  zapiBaseUrl: string
  zapiHeaders: Record<string, string>
}

async function buildWebhookAccountContext(account: ZapiRuntimeAccount): Promise<WebhookAccountContext> {
  const supportAccountId = await getSupportAccountId(account.slug)

  return {
    account,
    supportAccountId,
    fallbackSquadId: account.defaultSquadId,
    zapiBaseUrl: getZapiBaseUrl(account),
    zapiHeaders: getZapiHeaders(account),
  }
}

function isWebhookAccountContext(value: WebhookAccountContext | ZapiRuntimeAccount | undefined): value is WebhookAccountContext {
  return Boolean(value && 'zapiBaseUrl' in value)
}

export function resolveZapiMomentCreatedAt(
  momment: number | string | null | undefined,
  now = Date.now()
): string {
  const rawMoment = typeof momment === 'string' ? Number(momment) : momment

  if (!rawMoment || !Number.isFinite(rawMoment) || rawMoment <= 0) {
    return new Date(now).toISOString()
  }

  const momentMs = rawMoment < 100_000_000_000 ? rawMoment * 1000 : rawMoment
  const maxAcceptedMoment = now + MAX_ZAPI_MOMENT_FUTURE_DRIFT_MS

  if (momentMs < MIN_VALID_ZAPI_MOMENT_MS || momentMs > maxAcceptedMoment) {
    return new Date(now).toISOString()
  }

  return new Date(momentMs).toISOString()
}

async function resolveWebhookAccountContext(
  value?: WebhookAccountContext | ZapiRuntimeAccount
): Promise<WebhookAccountContext> {
  if (isWebhookAccountContext(value)) {
    return value
  }

  const account = value ?? getConfiguredZapiAccounts()[0]
  if (!account) {
    throw new Error('Z-API account is not configured')
  }

  return buildWebhookAccountContext(account)
}

function normalizeGroupPhone(phone: string, isGroupHint = false): string {
  const trimmed = phone.trim()

  if (!trimmed) {
    return trimmed
  }

  if (trimmed.endsWith('@g.us')) {
    return trimmed.replace(/@g\.us$/i, '-group')
  }

  if (isGroupHint && !trimmed.endsWith('-group')) {
    return `${trimmed}-group`
  }

  return trimmed
}

function getGroupPhoneVariants(phone: string, isGroupHint = false): string[] {
  const normalizedPhone = normalizeGroupPhone(phone, isGroupHint)
  if (!normalizedPhone) {
    return []
  }

  return Array.from(new Set([normalizedPhone, normalizedPhone.replace(/-group$/i, '@g.us')]))
}

function normalizeDirectContactPhone(value: string | null | undefined): string | null {
  const trimmed = value?.trim()

  if (!trimmed || trimmed.endsWith('-group') || /@g\.us$/i.test(trimmed) || /@lid$/i.test(trimmed)) {
    return null
  }

  const digits = trimmed
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/\D/g, '')

  return digits.length >= 10 ? digits : null
}

function buildBrazilMobilePhoneAlternate(phone: string): string | null {
  if (!phone.startsWith('55')) {
    return null
  }

  const nationalNumber = phone.slice(2)
  if (nationalNumber.length !== 10 && nationalNumber.length !== 11) {
    return null
  }

  const areaCode = nationalNumber.slice(0, 2)
  const subscriber = nationalNumber.slice(2)

  if (subscriber.length === 9 && subscriber.startsWith('9')) {
    return `55${areaCode}${subscriber.slice(1)}`
  }

  if (subscriber.length === 8) {
    return `55${areaCode}9${subscriber}`
  }

  return null
}

function buildDirectContactPhoneVariants(phone: string): string[] {
  const normalized = normalizeDirectContactPhone(phone)

  if (!normalized) {
    return []
  }

  const digitVariants = new Set([normalized])
  const brazilAlternate = buildBrazilMobilePhoneAlternate(normalized)

  if (brazilAlternate) {
    digitVariants.add(brazilAlternate)
  }

  return Array.from(
    new Set(
      Array.from(digitVariants).flatMap((variant) => [
        variant,
        `+${variant}`,
        `${variant}@c.us`,
        `${variant}@s.whatsapp.net`,
      ])
    )
  )
}

function areEquivalentDirectContactPhones(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const leftVariants = new Set(buildDirectContactPhoneVariants(left ?? ''))
  const rightVariants = buildDirectContactPhoneVariants(right ?? '')

  if (leftVariants.size === 0 || rightVariants.length === 0) {
    return false
  }

  return rightVariants.some((variant) => leftVariants.has(variant))
}

type ContactRecord = {
  id: string
  phone: string
  default_squad_id: string | null
  support_account_id?: string | null
  name: string | null
  avatar_url: string | null
}

async function resolveRows<T>(builder: unknown): Promise<T[]> {
  if (builder && typeof builder === 'object' && 'then' in builder && typeof builder.then === 'function') {
    const { data, error } = await (builder as PromiseLike<{ data?: T[] | null; error?: unknown }>)
    if (error) {
      throw error
    }

    return (data ?? []) as T[]
  }

  if (
    builder &&
    typeof builder === 'object' &&
    'maybeSingle' in builder &&
    typeof builder.maybeSingle === 'function'
  ) {
    const { data, error } = await (
      builder as { maybeSingle: () => Promise<{ data?: T | null; error?: unknown }> }
    ).maybeSingle()

    if (error) {
      throw error
    }

    return data ? [data as T] : []
  }

  return []
}

function scoreExistingDirectContact(contact: ContactRecord, targetPhone: string): number {
  let score = 0

  if (contact.default_squad_id) score += 5
  if (areEquivalentDirectContactPhones(contact.phone, targetPhone)) score += 3
  if (normalizeDirectContactPhone(contact.phone) === normalizeDirectContactPhone(targetPhone)) score += 2
  if (normalizeAvatarUrl(contact.avatar_url)) score += 1
  if (contact.name?.trim()) score += 1

  return score
}

function normalizeGroupSenderProfileName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

function normalizeRoutingName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function looksLikeShopeeGroupName(value: string | null | undefined): boolean {
  return /\bshopee\b/.test(normalizeRoutingName(value))
}

async function findSquadIdByName(name: string): Promise<string | null> {
  const cacheKey = normalizeRoutingName(name)
  if (squadIdByNameCache.has(cacheKey)) {
    return squadIdByNameCache.get(cacheKey) ?? null
  }

  const { data, error } = await supabaseAdmin
    .from('squads')
    .select('id')
    .eq('name', name)
    .maybeSingle()

  if (error) {
    throw error
  }

  const squadId = typeof data?.id === 'string' ? data.id : null
  squadIdByNameCache.set(cacheKey, squadId)
  return squadId
}

async function resolveMarketplaceFallbackSquadId(
  groupName: string | null | undefined
): Promise<string | null> {
  if (looksLikeShopeeGroupName(groupName)) {
    return findSquadIdByName(SHOPEE_DEFAULT_SQUAD_NAME)
  }

  return null
}

function normalizeInternalSenderIdentity(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function getInternalSenderIdentityCandidates(value: string | null | undefined): string[] {
  const raw = value?.trim()
  if (!raw) {
    return []
  }

  const candidates = [raw]
  const firstSlashPart = raw.split('/')[0]?.trim()
  if (firstSlashPart && firstSlashPart !== raw) {
    candidates.push(firstSlashPart)
  }

  return Array.from(
    new Set(candidates.map(normalizeInternalSenderIdentity).filter(Boolean))
  )
}

function getAgentPrefixSender(body: string | null | undefined): string | null {
  const trimmedBody = body?.trim() ?? ''
  const match = trimmedBody.match(/^\*([^*\n]{1,120}):\*/)

  return match?.[1]?.trim() || null
}

function firstJoined<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

async function getInternalSenderNamesBySquad(): Promise<Map<string, Set<string>>> {
  const now = Date.now()
  if (
    internalSenderMembershipCache &&
    now - internalSenderMembershipCache.loadedAt < INTERNAL_SENDER_NAMES_CACHE_MS
  ) {
    return internalSenderMembershipCache.namesBySquadId
  }

  const { data, error } = await supabaseAdmin
    .from('squad_members')
    .select('squad_id, profiles!squad_members_profile_fkey(full_name)')

  if (error) {
    console.warn('[webhook] failed to load internal sender memberships', error)
    return internalSenderMembershipCache?.namesBySquadId ?? new Map()
  }

  const namesBySquadId = new Map<string, Set<string>>()
  const members = (data ?? []) as Array<{
    squad_id?: string | null
    profiles?: { full_name?: string | null } | Array<{ full_name?: string | null }> | null
  }>

  for (const member of members) {
    const squadId = typeof member.squad_id === 'string' ? member.squad_id : ''
    if (!squadId) {
      continue
    }

    const profile = firstJoined(member.profiles)
    const normalizedName = normalizeInternalSenderIdentity(
      profile && typeof profile.full_name === 'string' ? profile.full_name : null
    )
    if (normalizedName) {
      const squadNames = namesBySquadId.get(squadId) ?? new Set<string>()
      squadNames.add(normalizedName)
      namesBySquadId.set(squadId, squadNames)
    }
  }

  internalSenderMembershipCache = { loadedAt: now, namesBySquadId }
  return namesBySquadId
}

async function isInternalGroupSenderForSquad(
  senderName: string | null | undefined,
  squadId: string | null | undefined
): Promise<boolean> {
  if (!squadId) {
    return false
  }

  const candidates = getInternalSenderIdentityCandidates(senderName)
  if (candidates.length === 0) {
    return false
  }

  const internalNames = (await getInternalSenderNamesBySquad()).get(squadId)
  if (!internalNames) {
    return false
  }

  return candidates.some((candidate) => internalNames.has(candidate))
}

async function isInternalGroupMessageForSquad(
  body: string | null | undefined,
  squadId: string | null | undefined
): Promise<boolean> {
  const prefixSender = getAgentPrefixSender(body)
  if (!prefixSender) {
    return false
  }

  return isInternalGroupSenderForSquad(prefixSender, squadId)
}

function buildGroupSenderProfileKey(
  groupPhone: string,
  senderName: string | null | undefined
): string | null {
  const normalizedGroupPhone = normalizeGroupPhone(groupPhone).trim().toLowerCase()
  const normalizedSenderName = normalizeGroupSenderProfileName(senderName)

  if (!normalizedGroupPhone || !normalizedSenderName) {
    return null
  }

  return `group-sender:${normalizedGroupPhone}:${normalizedSenderName}`
}

function isOpaqueGroupIdentifier(name: string | null | undefined, phone: string): boolean {
  const trimmed = name?.trim()
  if (!trimmed) return true

  const normalizedPhone = normalizeGroupPhone(phone)
  const normalizedValue = normalizeGroupPhone(trimmed)

  if (normalizedValue === normalizedPhone) return true
  if (/^\d{8,}-group$/i.test(normalizedValue)) return true
  if (/^\d{8,}@g\.us$/i.test(trimmed)) return true
  if (/^\d{8,}$/.test(trimmed)) return true

  return false
}

function isGenericGroupLabel(name: string | null | undefined): boolean {
  return (name?.trim().toLowerCase() ?? '') === 'grupo'
}

function getGroupName(chatName: string | undefined, groupName: string | undefined, phone: string): string {
  const candidates = [groupName, chatName]

  for (const candidate of candidates) {
    const trimmed = candidate?.trim()
    if (trimmed && !isOpaqueGroupIdentifier(trimmed, phone)) {
      return trimmed
    }
  }

  return 'Grupo'
}

function normalizeAvatarUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null

  const normalized = trimmed.toLowerCase()
  if (
    normalized === 'null' ||
    normalized === 'undefined' ||
    normalized === 'none' ||
    normalized === 'nan'
  ) {
    return null
  }

  return trimmed
}

function getContactAvatar(payload: ZApiMessagePayload): string | null {
  const candidates = [
    payload.senderPhoto,
    payload.profilePic,
    payload.groupPic,
    payload.chatPhoto,
    payload.chatImage,
  ]

  for (const candidate of candidates) {
    const avatarUrl = normalizeAvatarUrl(candidate)
    if (avatarUrl) return avatarUrl
  }

  return null
}

function getGroupWebhookAvatar(payload: ZApiMessagePayload): string | null {
  const candidates = [
    payload.groupPic,
    payload.chatPhoto,
    payload.chatImage,
  ]

  for (const candidate of candidates) {
    const avatarUrl = normalizeAvatarUrl(candidate)
    if (avatarUrl) return avatarUrl
  }

  return null
}

function getFallbackGroupName(context: WebhookAccountContext, phone: string): string {
  if (context.account.slug === DEFAULT_SUPPORT_ACCOUNT_SLUG) {
    return 'Grupo'
  }

  const suffix = normalizeGroupPhone(phone).replace(/\D/g, '').slice(-4)
  const label = context.account.name?.trim()

  if (label && suffix) {
    return `Grupo ${label} ${suffix}`
  }

  if (label) {
    return `Grupo ${label}`
  }

  return suffix ? `Grupo ${suffix}` : 'Grupo'
}

async function fetchChatMetadata(
  context: WebhookAccountContext,
  phone: string,
  requireGroup = true
): Promise<{ name: string | null; avatarUrl: string | null } | null> {
  try {
    const response = await fetchZapiWithClientTokenFallback(`${context.zapiBaseUrl}/chats/${encodeURIComponent(phone)}`, {
      headers: context.zapiHeaders,
      cache: 'no-store',
    })

    if (!response.ok) return null

    const json = await response.json() as {
      isGroup?: boolean
      name?: string | null
      profileThumbnail?: string | null
    }

    if (requireGroup && json.isGroup !== true) return null

    return {
      name: json.name?.trim() ?? null,
      avatarUrl: normalizeAvatarUrl(json.profileThumbnail),
    }
  } catch {
    return null
  }
}

async function fetchContactProfilePicture(
  context: WebhookAccountContext,
  phone: string
): Promise<string | null> {
  try {
    const res = await fetchZapiWithClientTokenFallback(`${context.zapiBaseUrl}/profile-picture?phone=${phone}`, {
      headers: context.zapiHeaders,
      cache: 'no-store',
    })
    if (!res.ok) return null
    const json = await res.json() as { link?: string | null }
    return normalizeAvatarUrl(json.link)
  } catch {
    return null
  }
}

const CONTACT_SELECT = 'id, phone, default_squad_id, name, avatar_url, support_account_id'

function scopeContactsByAccount<T extends { eq: (column: string, value: string) => T }>(
  query: T,
  context: WebhookAccountContext
): T {
  return context.supportAccountId ? query.eq('support_account_id', context.supportAccountId) : query
}

async function findGroupByPhone(context: WebhookAccountContext, phone: string): Promise<ContactRecord | null> {
  if (phone.endsWith('-group')) {
    const query = supabaseAdmin
      .from('contacts')
      .select(CONTACT_SELECT)
      .eq('phone', phone)

    const { data } = await scopeContactsByAccount(query, context)
      .maybeSingle()

    return (data as ContactRecord | null) ?? null
  }

  const phoneVariants = buildDirectContactPhoneVariants(phone)
  if (phoneVariants.length === 0) {
    return null
  }

  const query = supabaseAdmin
    .from('contacts')
    .select(CONTACT_SELECT)
    .in('phone', phoneVariants)

  const contacts = await resolveRows<ContactRecord>(
    scopeContactsByAccount(query, context).limit(10)
  )

  if (contacts.length === 0) {
    return null
  }

  return contacts.sort(
    (left, right) =>
      scoreExistingDirectContact(right, phone) - scoreExistingDirectContact(left, phone)
  )[0] ?? null
}

async function upsertGroup(
  context: WebhookAccountContext,
  phone: string,
  groupName: string,
  avatarUrl: string | null,
  nameFallback = 'Grupo',
  avatarResolved = false
) {
  const existing = await findGroupByPhone(context, phone)

  const resolvedName: string =
    !isOpaqueGroupIdentifier(groupName, phone) && !isGenericGroupLabel(groupName)
      ? groupName
      : !isOpaqueGroupIdentifier(existing?.name, phone) && !isGenericGroupLabel(existing?.name)
        ? (existing!.name ?? nameFallback)
        : nameFallback

  // For groups: prefer a fresh avatar from Z-API /chats when we successfully
  // resolved it (avatarResolved=true). This allows self-correction when the
  // stored avatar is stale or wrong (e.g. set from a participant photo in an
  // earlier code version). Only keep the existing value when we did NOT fetch
  // from Z-API (avatarResolved=false), which preserves stability for the normal
  // webhook path where group avatar fetching is skipped.
  // For individual contacts: trust the resolved value unconditionally when
  // avatarResolved=true (we queried Z-API); otherwise prefer the incoming value
  // and fall back to whatever was stored.
  const safeAvatarUrl = normalizeAvatarUrl(avatarUrl)
  const existingAvatarUrl = normalizeAvatarUrl(existing?.avatar_url)
  const resolvedAvatar = phone.endsWith('-group')
    ? (avatarResolved ? (safeAvatarUrl ?? existingAvatarUrl) : (existingAvatarUrl ?? safeAvatarUrl))
    : avatarResolved
      ? safeAvatarUrl
      : (safeAvatarUrl ?? existingAvatarUrl)

  if (existing) {
    const updates: { name?: string; avatar_url?: string | null } = {}

    if (resolvedName && resolvedName !== existing.name) {
      updates.name = resolvedName
    }

    if (resolvedAvatar !== existing.avatar_url) {
      updates.avatar_url = resolvedAvatar
    }

    if (Object.keys(updates).length === 0) {
      return existing
    }

    const { data, error } = await supabaseAdmin
      .from('contacts')
      .update(updates)
      .eq('id', existing.id)
      .select(CONTACT_SELECT)
      .single()

    if (error || !data) {
      const found = await findGroupByPhone(context, phone)
      if (!found) throw error ?? new Error('Failed to update contact')
      return found
    }

    return data as ContactRecord
  }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .upsert(
      {
        phone,
        name: resolvedName,
        avatar_url: resolvedAvatar,
        ...(context.supportAccountId ? { support_account_id: context.supportAccountId } : {}),
      },
      { onConflict: context.supportAccountId ? 'support_account_id,phone' : 'phone', ignoreDuplicates: false }
    )
    .select(CONTACT_SELECT)
    .single()

  if (error || !data) {
    const found = await findGroupByPhone(context, phone)
    if (!found) throw error ?? new Error('Failed to upsert group')
    return found
  }

  return data as ContactRecord
}

async function upsertGroupParticipantContact(
  context: WebhookAccountContext,
  groupPhone: string,
  senderLid: string | undefined,
  senderName: string | undefined,
  senderPhoto: string | undefined
) {
  const normalizedLid = senderLid?.trim().toLowerCase()
  const normalizedName = senderName?.trim()
  const normalizedPhoto = normalizeAvatarUrl(senderPhoto)
  const syntheticSenderKey = buildGroupSenderProfileKey(groupPhone, normalizedName)

  if (!normalizedName) {
    return
  }

  const contactsToUpsert = [
    normalizedLid
      ? {
          phone: normalizedLid,
          name: normalizedName,
          ...(context.supportAccountId ? { support_account_id: context.supportAccountId } : {}),
          ...(normalizedPhoto ? { avatar_url: normalizedPhoto } : {}),
        }
      : null,
    syntheticSenderKey
      ? {
          phone: syntheticSenderKey,
          name: normalizedName,
          ...(context.supportAccountId ? { support_account_id: context.supportAccountId } : {}),
          ...(normalizedPhoto ? { avatar_url: normalizedPhoto } : {}),
        }
      : null,
  ].filter(
    (
      contact
    ): contact is {
      phone: string
      name: string
      avatar_url?: string
    } => Boolean(contact)
  )

  if (contactsToUpsert.length === 0) {
    return
  }

  await supabaseAdmin
    .from('contacts')
    .upsert(contactsToUpsert, {
      onConflict: context.supportAccountId ? 'support_account_id,phone' : 'phone',
      ignoreDuplicates: false,
    })
}

type ConversationRecord = {
  id: string
  squad_id: string
  contact_id: string
  support_account_id?: string | null
}

const CONVERSATION_SELECT = 'id, squad_id, contact_id, support_account_id'

async function findOpenConversations(
  context: WebhookAccountContext,
  contactId: string
): Promise<ConversationRecord[]> {
  return resolveRows<ConversationRecord>(
    supabaseAdmin
      .from('conversations')
      .select(CONVERSATION_SELECT)
      .eq('contact_id', contactId)
      .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .limit(20)
  )
}

async function findOpenConversationsByContactIds(
  context: WebhookAccountContext,
  contactIds: string[]
): Promise<ConversationRecord[]> {
  if (contactIds.length === 0) {
    return []
  }

  const conversationsTable = supabaseAdmin.from('conversations')
  const selectQuery = conversationsTable.select(CONVERSATION_SELECT) as unknown as {
    in?: (column: string, values: string[]) => unknown
    eq?: (column: string, value: string) => unknown
  }

  if (typeof selectQuery.in === 'function') {
    return resolveRows<ConversationRecord>(
      (selectQuery.in('contact_id', contactIds) as {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            order: (column: string, options: { ascending: boolean }) => { limit: (count: number) => unknown }
          }
        }
      })
        .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
        .eq('status', 'open')
        .order('updated_at', { ascending: false })
        .limit(50)
    )
  }

  if (typeof selectQuery.eq === 'function') {
    return resolveRows<ConversationRecord>(
      (selectQuery.eq('contact_id', contactIds[0]) as {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            order: (column: string, options: { ascending: boolean }) => { limit: (count: number) => unknown }
          }
        }
      })
        .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
        .eq('status', 'open')
        .order('updated_at', { ascending: false })
        .limit(50)
    )
  }

  return []
}

async function closeDuplicateOpenConversations(
  context: WebhookAccountContext,
  contactId: string,
  squadId: string,
  keepConversationId: string
): Promise<void> {
  const duplicates = await resolveRows<{ id: string }>(
    supabaseAdmin
      .from('conversations')
      .select('id')
      .eq('contact_id', contactId)
      .eq('squad_id', squadId)
      .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
      .eq('status', 'open')
  )

  const duplicateIds = duplicates
    .map((conversation) => conversation.id)
    .filter((conversationId) => conversationId !== keepConversationId)

  if (duplicateIds.length === 0) {
    return
  }

  await supabaseAdmin
    .from('conversations')
    .update({ status: 'closed' })
    .in('id', duplicateIds)
}

async function findClosedConversationsByContactIds(
  context: WebhookAccountContext,
  contactIds: string[],
  squadId: string
): Promise<ConversationRecord[]> {
  if (contactIds.length === 0) {
    return []
  }

  const conversationsTable = supabaseAdmin.from('conversations')
  const selectQuery = conversationsTable.select(CONVERSATION_SELECT) as unknown as {
    in?: (column: string, values: string[]) => unknown
    eq?: (column: string, value: string) => unknown
  }

  const accountId = context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID

  if (typeof selectQuery.in === 'function' && contactIds.length > 1) {
    return resolveRows<ConversationRecord>(
      (selectQuery.in('contact_id', contactIds) as {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, options: { ascending: boolean }) => { limit: (count: number) => unknown }
            }
          }
        }
      })
        .eq('support_account_id', accountId)
        .eq('squad_id', squadId)
        .eq('status', 'closed')
        .order('updated_at', { ascending: false })
        .limit(20)
    )
  }

  if (typeof selectQuery.eq === 'function') {
    return resolveRows<ConversationRecord>(
      (selectQuery.eq('contact_id', contactIds[0]) as {
        eq: (column: string, value: string) => {
          eq: (column: string, value: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, options: { ascending: boolean }) => { limit: (count: number) => unknown }
            }
          }
        }
      })
        .eq('support_account_id', accountId)
        .eq('squad_id', squadId)
        .eq('status', 'closed')
        .order('updated_at', { ascending: false })
        .limit(20)
    )
  }

  return []
}

async function countConversationMessages(conversationId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)

  if (error) {
    throw error
  }

  return count ?? 0
}

async function findBestClosedConversationToReopen(
  context: WebhookAccountContext,
  contactIds: string[],
  squadId: string
): Promise<ConversationRecord | null> {
  const candidates = await findClosedConversationsByContactIds(context, contactIds, squadId)
  if (candidates.length === 0) {
    return null
  }

  let bestConversation = candidates[0]
  let bestMessageCount = -1

  for (const candidate of candidates) {
    const messageCount = await countConversationMessages(candidate.id)
    if (messageCount > bestMessageCount) {
      bestConversation = candidate
      bestMessageCount = messageCount
    }
  }

  return bestConversation
}

async function reopenConversation(
  context: WebhookAccountContext,
  conversation: ConversationRecord,
  contactId: string,
  squadId: string
): Promise<ConversationRecord> {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .update({
      contact_id: contactId,
      squad_id: squadId,
      status: 'open',
    })
    .eq('id', conversation.id)
    .select(CONVERSATION_SELECT)
    .single()

  if (error || !data) {
    throw error ?? new Error('Failed to reopen historical conversation')
  }

  await closeDuplicateOpenConversations(context, contactId, squadId, data.id)
  return data as ConversationRecord
}

async function reopenHistoricalConversationIfAvailable(
  context: WebhookAccountContext,
  contactIds: string[],
  contactId: string,
  squadId: string
): Promise<ConversationRecord | null> {
  const historicalConversation = await findBestClosedConversationToReopen(context, contactIds, squadId)
  if (!historicalConversation) {
    return null
  }

  return reopenConversation(context, historicalConversation, contactId, squadId)
}

async function createConversation(context: WebhookAccountContext, contactId: string, squadId: string) {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .insert({
      contact_id: contactId,
      squad_id: squadId,
      status: 'open',
      ...(context.supportAccountId ? { support_account_id: context.supportAccountId } : {}),
    })
    .select(CONVERSATION_SELECT)
    .single()
  if (error) throw error
  await closeDuplicateOpenConversations(context, contactId, squadId, data.id)
  return data as ConversationRecord
}

async function findOrCreateOpenConversation(
  context: WebhookAccountContext,
  contactId: string,
  squadId: string
): Promise<ConversationRecord> {
  const openConversations = await findOpenConversations(context, contactId)
  const preferredConversation =
    openConversations.find((conversation) => conversation.squad_id === squadId) ??
    openConversations[0]

  if (preferredConversation) {
    if (preferredConversation.squad_id !== squadId) {
      const { data, error } = await supabaseAdmin
        .from('conversations')
        .update({ squad_id: squadId })
        .eq('id', preferredConversation.id)
        .select(CONVERSATION_SELECT)
        .single()

      if (error || !data) {
        throw error ?? new Error('Failed to sync conversation squad')
      }

      await closeDuplicateOpenConversations(context, contactId, squadId, data.id)
      return data as ConversationRecord
    }

    await closeDuplicateOpenConversations(context, contactId, squadId, preferredConversation.id)
    return preferredConversation
  }

  const reopenedConversation = await reopenHistoricalConversationIfAvailable(
    context,
    [contactId],
    contactId,
    squadId
  )

  return reopenedConversation ?? createConversation(context, contactId, squadId)
}

async function findOrCreatePrimaryGroupConversation(
  context: WebhookAccountContext,
  contactId: string,
  groupPhone: string,
  squadId: string
): Promise<ConversationRecord> {
  const relatedContactIds = await findRelatedGroupContactIds(context, groupPhone, contactId)
  const openConversations = await findOpenConversationsByContactIds(context, relatedContactIds)
  const preferredConversation = openConversations.find(
    (conversation) => conversation.squad_id === squadId
  )

  if (preferredConversation) {
    await closeDuplicateOpenConversations(
      context,
      preferredConversation.contact_id,
      squadId,
      preferredConversation.id
    )
    return preferredConversation
  }

  const reopenedConversation = await reopenHistoricalConversationIfAvailable(
    context,
    relatedContactIds,
    contactId,
    squadId
  )

  return reopenedConversation ?? createConversation(context, contactId, squadId)
}

async function findRelatedGroupContactIds(
  context: WebhookAccountContext,
  groupPhone: string,
  seedContactId: string
): Promise<string[]> {
  const phoneVariants = getGroupPhoneVariants(groupPhone)
  if (phoneVariants.length === 0) {
    return [seedContactId]
  }

  const contactsTable = supabaseAdmin.from('contacts')
  const selectQuery = contactsTable.select('id') as unknown as {
    in?: (column: string, values: string[]) => unknown
    or?: (filters: string) => unknown
  }

  let relatedContacts: { id: string }[] = []

  if (typeof selectQuery.in === 'function') {
    let phoneQuery = selectQuery.in('phone', phoneVariants)
    if (
      context.supportAccountId &&
      phoneQuery &&
      typeof phoneQuery === 'object' &&
      'eq' in phoneQuery &&
      typeof phoneQuery.eq === 'function'
    ) {
      phoneQuery = (phoneQuery as { eq: (column: string, value: string) => unknown })
        .eq('support_account_id', context.supportAccountId)
    }

    relatedContacts = await resolveRows<{ id: string }>(phoneQuery)
  } else if (typeof selectQuery.or === 'function') {
    const phoneFilters = phoneVariants.map((phone) => `phone.eq.${phone}`)
    relatedContacts = await resolveRows<{ id: string }>(
      selectQuery.or([`id.eq.${seedContactId}`, ...phoneFilters].join(','))
    )
  }

  return Array.from(new Set([seedContactId, ...relatedContacts.map((contact) => contact.id)]))
}

async function findLinkedGroupSquadIds(
  contactIds: string[],
  ignoredSquadId?: string | null
): Promise<string[]> {
  if (contactIds.length === 0) {
    return []
  }

  const linksTable = supabaseAdmin.from('group_squad_links')
  const selectQuery = linksTable.select('squad_id') as unknown as {
    in?: (column: string, values: string[]) => unknown
    eq?: (column: string, value: string) => unknown
  }

  const query =
    typeof selectQuery.in === 'function'
      ? selectQuery.in('contact_id', contactIds)
      : typeof selectQuery.eq === 'function' && contactIds.length === 1
        ? selectQuery.eq('contact_id', contactIds[0])
        : null

  if (!query) {
    return []
  }

  const links = await resolveRows<{ squad_id: string }>(query)

  return Array.from(
    new Set(
      links
        .map((link) => link.squad_id)
        .filter((squadId): squadId is string =>
          Boolean(squadId) && squadId !== ignoredSquadId
        )
    )
  )
}

async function closeOpenConversationsByIds(conversationIds: string[]): Promise<void> {
  const uniqueConversationIds = Array.from(new Set(conversationIds.filter(Boolean)))

  if (uniqueConversationIds.length === 0) {
    return
  }

  await supabaseAdmin
    .from('conversations')
    .update({ status: 'closed' })
    .in('id', uniqueConversationIds)
}

async function findOrCreateOpenGroupConversations(
  context: WebhookAccountContext,
  contactId: string,
  groupPhone: string,
  squadId: string
): Promise<ConversationRecord[]> {
  const relatedContactIds = await findRelatedGroupContactIds(context, groupPhone, contactId)
  const openConversations = await findOpenConversationsByContactIds(context, relatedContactIds)
  const linkedSquadIds = await findLinkedGroupSquadIds(relatedContactIds, context.fallbackSquadId)
  const allowedSquadIds = new Set(
    linkedSquadIds.length > 0 ? [...linkedSquadIds, squadId] : [squadId]
  )

  if (openConversations.length === 0) {
    const reopenedConversation = await reopenHistoricalConversationIfAvailable(
      context,
      relatedContactIds,
      contactId,
      squadId
    )

    return [reopenedConversation ?? (await createConversation(context, contactId, squadId))]
  }

  if (linkedSquadIds.length === 0 && openConversations.length === 1) {
    if (openConversations[0].squad_id === squadId) {
      return [openConversations[0]]
    }

    const { data, error } = await supabaseAdmin
      .from('conversations')
      .update({ squad_id: squadId })
      .eq('id', openConversations[0].id)
      .select(CONVERSATION_SELECT)
      .single()

    if (error || !data) {
      throw error ?? new Error('Failed to sync shared group conversation squad')
    }

    return [data as ConversationRecord]
  }

  const conversationsByAllowedSquad = new Map<string, ConversationRecord>()
  const duplicateConversationIds: string[] = []
  const unlinkedConversationIds: string[] = []

  for (const conversation of openConversations) {
    if (!allowedSquadIds.has(conversation.squad_id)) {
      unlinkedConversationIds.push(conversation.id)
      continue
    }

    if (conversationsByAllowedSquad.has(conversation.squad_id)) {
      duplicateConversationIds.push(conversation.id)
      continue
    }

    conversationsByAllowedSquad.set(conversation.squad_id, conversation)
  }

  await closeOpenConversationsByIds([...duplicateConversationIds, ...unlinkedConversationIds])

  const allowedConversations = Array.from(conversationsByAllowedSquad.values())
  const existingTargetConversation = allowedConversations.find(
    (conversation) => conversation.squad_id === squadId
  )

  if (existingTargetConversation) {
    return allowedConversations
  }

  if (allowedConversations.length > 0) {
    return allowedConversations
  }

  return [await createConversation(context, contactId, squadId)]
}

async function resolveGroupConversationSquadId(
  context: WebhookAccountContext,
  contactId: string,
  groupPhone: string,
  defaultSquadId: string | null,
  groupName: string | null
): Promise<string | null> {
  const marketplaceFallbackSquadId = await resolveMarketplaceFallbackSquadId(groupName)
  if (marketplaceFallbackSquadId && defaultSquadId !== marketplaceFallbackSquadId) {
    return marketplaceFallbackSquadId
  }

  if (defaultSquadId) {
    return defaultSquadId
  }

  const relatedContactIds = await findRelatedGroupContactIds(context, groupPhone, contactId)
  const linkedSquadIds = await findLinkedGroupSquadIds(relatedContactIds, context.fallbackSquadId)
  if (linkedSquadIds.length > 0) {
    return linkedSquadIds[0] ?? null
  }

  if (marketplaceFallbackSquadId) {
    return marketplaceFallbackSquadId
  }

  const openConversations = await findOpenConversationsByContactIds(context, relatedContactIds)
  const fallbackSquadId = context.fallbackSquadId ?? null
  const linkedConversation =
    openConversations.find((conversation) => conversation.squad_id !== fallbackSquadId) ??
    openConversations[0]

  return linkedConversation?.squad_id ?? fallbackSquadId
}

const WEBHOOK_MESSAGE_SELECT = '*'

type PersistedWebhookMessage = {
  id: string
  conversation_id: string
  body: string
  direction: string
  status: string
  sender_name: string | null
  external_id: string | null
  created_at: string
  media_type: string | null
  media_url: string | null
  support_account_id?: string | null
  edited_at?: string | null
  edited_by?: string | null
  original_body?: string | null
  edit_count?: number | null
  deleted_at?: string | null
  deleted_by?: string | null
  deleted_scope?: string | null
}

let warnedMissingDeletedColumns = false

async function findMessageByExternalId(
  context: WebhookAccountContext,
  externalId: string | null | undefined
) {
  if (!externalId) {
    return null
  }

  const { data, error } = await supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('external_id', externalId)
    .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
    .maybeSingle()

  if (error) {
    throw error
  }

  return (data as PersistedWebhookMessage | null) ?? null
}

async function findStoredWebhookMessageBody(
  context: WebhookAccountContext,
  externalId: string | null | undefined
): Promise<string> {
  const message = await findMessageByExternalId(context, externalId)
  return message?.body?.trim() ?? ''
}

type WebhookMessageEditPayload = {
  body: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
  editedAt: string
}

function hasWebhookEditContentChanged(
  existing: PersistedWebhookMessage,
  payload: WebhookMessageEditPayload
): boolean {
  return (
    existing.body !== payload.body ||
    (existing.media_type ?? null) !== payload.mediaType ||
    (existing.media_url ?? null) !== payload.mediaUrl
  )
}

function buildWebhookEditUpdate(
  existing: PersistedWebhookMessage,
  payload: WebhookMessageEditPayload
) {
  const changed = hasWebhookEditContentChanged(existing, payload)
  if (!changed && existing.edited_at) {
    return null
  }

  return {
    body: payload.body,
    media_type: payload.mediaType,
    media_url: payload.mediaUrl,
    edited_at: payload.editedAt,
    edited_by: null,
    original_body: existing.original_body ?? existing.body,
    edit_count: changed
      ? Math.max(1, (existing.edit_count ?? 0) + 1)
      : Math.max(existing.edit_count ?? 0, 1),
  }
}

async function findEditedMessageClones(
  context: WebhookAccountContext,
  existing: PersistedWebhookMessage
): Promise<PersistedWebhookMessage[]> {
  let query = supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('support_account_id', context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID)
    .neq('id', existing.id)
    .eq('created_at', existing.created_at)
    .eq('direction', existing.direction)
    .eq('body', existing.body)

  query = existing.sender_name
    ? query.eq('sender_name', existing.sender_name)
    : query.is('sender_name', null)

  query = existing.media_type
    ? query.eq('media_type', existing.media_type)
    : query.is('media_type', null)

  query = existing.media_url
    ? query.eq('media_url', existing.media_url)
    : query.is('media_url', null)

  return resolveRows<PersistedWebhookMessage>(query)
}

async function applyWebhookMessageEdit(
  messageId: string,
  update: ReturnType<typeof buildWebhookEditUpdate>
): Promise<void> {
  if (!update) {
    return
  }

  const { error } = await supabaseAdmin
    .from('messages')
    .update(update)
    .eq('id', messageId)

  if (error) {
    throw error
  }
}

async function applyInboundWebhookEdit(
  context: WebhookAccountContext,
  payload: {
    messageId: string
    body: string
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
    mediaUrl: string | null
    editedAt: string
  }
): Promise<boolean> {
  const existing = await findMessageByExternalId(context, payload.messageId)
  if (!existing) {
    return false
  }

  const primaryUpdate = buildWebhookEditUpdate(existing, {
    body: payload.body,
    mediaType: payload.mediaType,
    mediaUrl: payload.mediaUrl,
    editedAt: payload.editedAt,
  })

  await applyWebhookMessageEdit(existing.id, primaryUpdate)

  const clones = await findEditedMessageClones(context, existing)
  for (const clone of clones) {
    await applyWebhookMessageEdit(
      clone.id,
      buildWebhookEditUpdate(clone, {
        body: payload.body,
        mediaType: payload.mediaType,
        mediaUrl: payload.mediaUrl,
        editedAt: payload.editedAt,
      })
    )
  }

  return true
}

const MISSING_DELETED_COLUMNS_PATTERN =
  /deleted_at|deleted_by|deleted_scope|schema cache|column .* does not exist/i

export function isMessageDeleteNotification(
  payload: ZApiMessagePayload
): { targetExternalId: string; scope: 'everyone' | 'me'; by: string | null } | null {
  if (typeof payload.notification === 'string' && /revoke|delet/i.test(payload.notification)) {
    const targetExternalId = payload.referenceMessageId ?? payload.messageId
    if (!targetExternalId) {
      return null
    }
    const scope: 'everyone' | 'me' = /me$|for_me|forme/i.test(payload.notification)
      ? 'me'
      : 'everyone'
    const by = payload.senderName?.trim() || payload.phone || null
    return { targetExternalId, scope, by }
  }

  if (
    [payload.type, payload.messageType].some(
      (value) => typeof value === 'string' && /revoke|delet/i.test(value)
    )
  ) {
    const targetExternalId = payload.referenceMessageId ?? payload.messageId
    if (!targetExternalId) {
      return null
    }
    const by = payload.senderName?.trim() || payload.phone || null
    return { targetExternalId, scope: 'everyone', by }
  }

  return null
}

async function applyWebhookMessageDelete(
  messageId: string,
  update: { deleted_at: string; deleted_by: string | null; deleted_scope: string }
): Promise<boolean> {
  const { error } = await supabaseAdmin.from('messages').update(update).eq('id', messageId)

  if (error) {
    if (MISSING_DELETED_COLUMNS_PATTERN.test(error.message)) {
      if (!warnedMissingDeletedColumns) {
        warnedMissingDeletedColumns = true
        console.warn('[webhook] message-delete columns not migrated yet', {
          reason: error.message,
        })
      }
      return false
    }
    throw error
  }

  return true
}

async function applyInboundWebhookDelete(
  context: WebhookAccountContext,
  params: {
    targetExternalId: string
    scope: 'everyone' | 'me'
    by: string | null
    deletedAt: string
  }
): Promise<boolean> {
  const existing = await findMessageByExternalId(context, params.targetExternalId)
  if (!existing) {
    return false
  }

  if (existing.deleted_at) {
    return true
  }

  const update = {
    deleted_at: params.deletedAt,
    deleted_by: params.by,
    deleted_scope: params.scope,
  }

  const applied = await applyWebhookMessageDelete(existing.id, update)
  if (!applied) {
    return false
  }

  const clones = await findEditedMessageClones(context, existing)
  for (const clone of clones) {
    if (clone.deleted_at) {
      continue
    }
    await applyWebhookMessageDelete(clone.id, update)
  }

  return true
}

async function findMessageByFingerprint(payload: {
  conversationId: string
  direction: 'inbound' | 'outbound'
  body: string
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
}) {
  let query = supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('conversation_id', payload.conversationId)
    .eq('direction', payload.direction)
    .eq('body', payload.body)
    .eq('created_at', payload.createdAt)

  query = payload.mediaType
    ? query.eq('media_type', payload.mediaType)
    : query.is('media_type', null)

  query = payload.mediaUrl
    ? query.eq('media_url', payload.mediaUrl)
    : query.is('media_url', null)

  const { data, error } = await query.maybeSingle()

  if (error) {
    throw error
  }

  return (data as PersistedWebhookMessage | null) ?? null
}

function matchesWebhookMessage(
  existing: PersistedWebhookMessage | null,
  payload: {
    conversationId: string
    direction: 'inbound' | 'outbound'
    body: string
    createdAt: string
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
    mediaUrl: string | null
  }
) {
  if (!existing) {
    return false
  }

  return (
    existing.conversation_id === payload.conversationId &&
    existing.direction === payload.direction &&
    existing.body === payload.body &&
    existing.created_at === payload.createdAt &&
    existing.media_type === payload.mediaType &&
    existing.media_url === payload.mediaUrl
  )
}

function isSameExternalWebhookEcho(
  existing: PersistedWebhookMessage | null,
  payload: {
    conversationId: string
    direction: 'inbound' | 'outbound'
    body: string
    createdAt: string
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  }
): existing is PersistedWebhookMessage {
  if (!existing) {
    return false
  }

  if (
    existing.conversation_id !== payload.conversationId ||
    existing.direction !== payload.direction
  ) {
    return false
  }

  const existingMediaType = existing.media_type ?? null
  const payloadMediaType = payload.mediaType ?? null
  const mediaTypesCompatible =
    existingMediaType === payloadMediaType ||
    (existingMediaType === 'image' && payloadMediaType === 'sticker')

  if (!mediaTypesCompatible) {
    return false
  }

  if (
    payload.direction !== 'outbound' &&
    existingMediaType === null &&
    !areEquivalentOutboundBodies(existing, payload.body)
  ) {
    return false
  }

  const existingTimestamp = Date.parse(existing.created_at)
  const payloadTimestamp = Date.parse(payload.createdAt)

  if (!Number.isFinite(existingTimestamp) || !Number.isFinite(payloadTimestamp)) {
    return true
  }

  if (payload.direction === 'outbound' && existing.edited_at) {
    return true
  }

  // Z-API webhooks can echo the same outbound message with a different body
  // or media URL after the app route already persisted it. Keep the richer app
  // record and ignore this weak echo instead of creating a null-external copy.
  return Math.abs(existingTimestamp - payloadTimestamp) <= 5 * 60 * 1000
}

function stripAgentPrefix(
  body: string | null | undefined,
  senderName: string | null | undefined
): string {
  const trimmedBody = body?.trim() ?? ''
  const trimmedSenderName = senderName?.trim() ?? ''

  if (!trimmedBody) {
    return trimmedBody
  }

  if (!trimmedSenderName) {
    return stripAnyAgentPrefix(trimmedBody)
  }

  const prefix = `*${trimmedSenderName}:*`

  if (!trimmedBody.startsWith(prefix)) {
    return stripAnyAgentPrefix(trimmedBody)
  }

  return trimmedBody
    .slice(prefix.length)
    .replace(/^\s+/, '')
}

function stripAnyAgentPrefix(body: string | null | undefined): string {
  const trimmedBody = body?.trim() ?? ''
  const prefixMatch = trimmedBody.match(/^\*[^*\n]{1,120}:\*\s*/)

  if (!prefixMatch) {
    return trimmedBody
  }

  return trimmedBody.slice(prefixMatch[0].length).replace(/^\s+/, '')
}

function normalizeComparableMessageBody(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/@todos\b/gi, 'Todos')
    .replace(/\s+/g, ' ')
    .trim()
}

function collapseDuplicateFileExtension(value: string | null | undefined): string {
  const trimmed = normalizeComparableMessageBody(value)
  const match = trimmed.match(/^(.*?)(\.[a-z0-9]{1,10})(?:\2)+$/i)
  if (!match) {
    return trimmed
  }

  return `${match[1]}${match[2]}`
}

function areEquivalentOutboundBodies(
  existing: PersistedWebhookMessage,
  payloadBody: string
): boolean {
  const strippedPayloadBody = stripAnyAgentPrefix(payloadBody)
  const strippedExistingBody = stripAgentPrefix(existing.body, existing.sender_name)
  const payloadVariants = new Set([
    normalizeComparableMessageBody(payloadBody),
    collapseDuplicateFileExtension(payloadBody),
    normalizeComparableMessageBody(strippedPayloadBody),
    collapseDuplicateFileExtension(strippedPayloadBody),
  ])
  const existingVariants = new Set([
    normalizeComparableMessageBody(existing.body),
    collapseDuplicateFileExtension(existing.body),
    normalizeComparableMessageBody(strippedExistingBody),
    collapseDuplicateFileExtension(strippedExistingBody),
  ])
  payloadVariants.delete('')
  existingVariants.delete('')

  if (payloadVariants.size === 0) {
    return existingVariants.size === 0
  }

  return Array.from(payloadVariants).some((payloadVariant) => existingVariants.has(payloadVariant))
}

async function findRecentEquivalentWebhookMessage(payload: {
  conversationId: string
  direction: 'inbound' | 'outbound'
  body: string
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
}): Promise<PersistedWebhookMessage | null> {
  if (payload.direction !== 'outbound') {
    return null
  }

  const baseQuery = supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('conversation_id', payload.conversationId)
    .eq('direction', payload.direction)

  const orderedQuery =
    baseQuery && typeof baseQuery === 'object' && 'order' in baseQuery && typeof baseQuery.order === 'function'
      ? baseQuery.order('created_at', { ascending: false })
      : baseQuery

  const limitedQuery =
    orderedQuery && typeof orderedQuery === 'object' && 'limit' in orderedQuery && typeof orderedQuery.limit === 'function'
      ? orderedQuery.limit(20)
      : orderedQuery

  const recentMessages = await resolveRows<PersistedWebhookMessage>(
    limitedQuery
  )

  const targetTimestamp = Date.parse(payload.createdAt)

  const compatibleMessages = recentMessages.filter((message) => {
    if (message.media_type !== payload.mediaType) {
      return false
    }

    if (
      payload.mediaType !== 'document' &&
      (message.media_url ?? null) !== (payload.mediaUrl ?? null)
    ) {
      return false
    }

    if (!areEquivalentOutboundBodies(message, payload.body)) {
      return false
    }

    if (!Number.isFinite(targetTimestamp)) {
      return true
    }

    const existingTimestamp = Date.parse(message.created_at)
    if (!Number.isFinite(existingTimestamp)) {
      return false
    }

    return Math.abs(existingTimestamp - targetTimestamp) <= 90_000
  })

  if (compatibleMessages.length === 0) {
    return null
  }

  return compatibleMessages.sort((left, right) => {
    const leftDistance = Math.abs(Date.parse(left.created_at) - targetTimestamp)
    const rightDistance = Math.abs(Date.parse(right.created_at) - targetTimestamp)
    return leftDistance - rightDistance
  })[0] ?? null
}

function isLikelyMisflaggedInboundOutboundEcho(
  message: PersistedWebhookMessage,
  payload: {
    conversationId: string
    direction: 'inbound' | 'outbound'
    body: string
    createdAt: string
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
    mediaUrl: string | null
  }
): boolean {
  if (
    payload.direction !== 'inbound' ||
    message.direction !== 'outbound' ||
    message.conversation_id !== payload.conversationId ||
    message.status === 'failed'
  ) {
    return false
  }

  if ((message.media_type ?? null) !== (payload.mediaType ?? null)) {
    return false
  }

  if (!areEquivalentOutboundBodies(message, payload.body)) {
    return false
  }

  const existingTimestamp = Date.parse(message.created_at)
  const payloadTimestamp = Date.parse(payload.createdAt)

  if (!Number.isFinite(existingTimestamp) || !Number.isFinite(payloadTimestamp)) {
    return true
  }

  return Math.abs(existingTimestamp - payloadTimestamp) <= MISFLAGGED_INBOUND_ECHO_WINDOW_MS
}

async function findMisflaggedInboundOutboundEcho(payload: {
  conversationId: string
  direction: 'inbound' | 'outbound'
  body: string
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
}): Promise<PersistedWebhookMessage | null> {
  if (payload.direction !== 'inbound') {
    return null
  }

  const baseQuery = supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('conversation_id', payload.conversationId)
    .eq('direction', 'outbound')

  const orderedQuery =
    baseQuery && typeof baseQuery === 'object' && 'order' in baseQuery && typeof baseQuery.order === 'function'
      ? baseQuery.order('created_at', { ascending: false })
      : baseQuery

  const limitedQuery =
    orderedQuery && typeof orderedQuery === 'object' && 'limit' in orderedQuery && typeof orderedQuery.limit === 'function'
      ? orderedQuery.limit(30)
      : orderedQuery

  const recentMessages = await resolveRows<PersistedWebhookMessage>(limitedQuery)
  const targetTimestamp = Date.parse(payload.createdAt)
  const compatibleMessages = recentMessages.filter((message) =>
    isLikelyMisflaggedInboundOutboundEcho(message, payload)
  )

  if (compatibleMessages.length === 0) {
    return null
  }

  if (!Number.isFinite(targetTimestamp)) {
    return compatibleMessages[0] ?? null
  }

  return compatibleMessages.sort((left, right) => {
    const leftDistance = Math.abs(Date.parse(left.created_at) - targetTimestamp)
    const rightDistance = Math.abs(Date.parse(right.created_at) - targetTimestamp)
    return leftDistance - rightDistance
  })[0] ?? null
}

function isEditedOutboundWebhookEcho(
  message: PersistedWebhookMessage,
  payload: {
    conversationId: string
    direction: 'inbound' | 'outbound'
    body: string
    createdAt: string
    mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  }
): boolean {
  if (
    payload.direction !== 'outbound' ||
    message.direction !== 'outbound' ||
    message.conversation_id !== payload.conversationId ||
    (message.media_type ?? null) !== (payload.mediaType ?? null) ||
    !message.edited_at
  ) {
    return false
  }

  if (!areEquivalentOutboundBodies(message, payload.body)) {
    return false
  }

  const editedAt = Date.parse(message.edited_at)
  const payloadCreatedAt = Date.parse(payload.createdAt)
  if (!Number.isFinite(editedAt) || !Number.isFinite(payloadCreatedAt)) {
    return true
  }

  return (
    payloadCreatedAt >= editedAt - 60_000 &&
    payloadCreatedAt <= editedAt + OUTBOUND_EDIT_ECHO_WINDOW_MS
  )
}

async function findRecentEditedOutboundWebhookEcho(payload: {
  conversationId: string
  direction: 'inbound' | 'outbound'
  body: string
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
}): Promise<PersistedWebhookMessage | null> {
  if (payload.direction !== 'outbound') {
    return null
  }

  const baseQuery = supabaseAdmin
    .from('messages')
    .select(WEBHOOK_MESSAGE_SELECT)
    .eq('conversation_id', payload.conversationId)
    .eq('direction', payload.direction)

  const orderedQuery =
    baseQuery && typeof baseQuery === 'object' && 'order' in baseQuery && typeof baseQuery.order === 'function'
      ? baseQuery.order('created_at', { ascending: false })
      : baseQuery

  const limitedQuery =
    orderedQuery && typeof orderedQuery === 'object' && 'limit' in orderedQuery && typeof orderedQuery.limit === 'function'
      ? orderedQuery.limit(30)
      : orderedQuery

  const recentMessages = await resolveRows<PersistedWebhookMessage>(limitedQuery)
  return recentMessages.find((message) => isEditedOutboundWebhookEcho(message, payload)) ?? null
}

function getNestedString(
  source: unknown,
  path: string[]
): string | null {
  let current: unknown = source

  for (const key of path) {
    if (!current || typeof current !== 'object' || !(key in current)) {
      return null
    }

    current = (current as Record<string, unknown>)[key]
  }

  return typeof current === 'string' ? current : null
}

function getNestedValue(source: unknown, path: string[]): unknown {
  let current: unknown = source

  for (const key of path) {
    if (!current || typeof current !== 'object' || !(key in current)) {
      return null
    }

    current = (current as Record<string, unknown>)[key]
  }

  return current
}

function pickFirstNestedValue(source: unknown, paths: string[][]): unknown {
  for (const path of paths) {
    const value = getNestedValue(source, path)
    if (value) {
      return value
    }
  }

  return null
}

function pickFirstNestedString(source: unknown, paths: string[][]): string | null {
  for (const path of paths) {
    const value = getNestedString(source, path)
    if (value?.trim()) {
      return value.trim()
    }
  }

  return null
}

function isQuestionMarkPlaceholder(value: string | null | undefined): boolean {
  const trimmed = value?.trim() ?? ''
  return trimmed.length > 0 && /^[?]+$/.test(trimmed)
}

function pickBestTextCandidate(candidates: Array<string | null | undefined>): string {
  const trimmedCandidates = candidates
    .map((candidate) => (typeof candidate === 'string' ? candidate.trim() : ''))
    .filter((candidate) => candidate.length > 0)

  if (trimmedCandidates.length === 0) {
    return ''
  }

  return trimmedCandidates.find((candidate) => !isQuestionMarkPlaceholder(candidate))
    ?? trimmedCandidates[0]
}

function unwrapMessageEnvelope(source: unknown): unknown {
  let current = source

  for (let depth = 0; depth < 5; depth += 1) {
    const next = pickFirstNestedValue(current, [
      ['ephemeralMessage', 'message'],
      ['viewOnceMessage', 'message'],
      ['viewOnceMessageV2', 'message'],
      ['viewOnceMessageV2Extension', 'message'],
    ])

    if (!next) {
      return current
    }

    current = next
  }

  return current
}

function getQuotedMessageLabel(quotedMessage: unknown): string | null {
  const normalizedQuotedMessage = unwrapMessageEnvelope(quotedMessage)

  if (!normalizedQuotedMessage || typeof normalizedQuotedMessage !== 'object') {
    return null
  }

  const quotedRecord = normalizedQuotedMessage as Record<string, unknown>

  if ('stickerMessage' in quotedRecord) return 'Figurinha'
  if ('imageMessage' in quotedRecord) return 'Imagem'
  if ('videoMessage' in quotedRecord) return 'Video'
  if ('documentMessage' in quotedRecord) return 'Documento'
  if ('audioMessage' in quotedRecord) return 'Audio'
  if ('reactionMessage' in quotedRecord) return 'Reacao'

  return null
}

function getPersistedMessageMediaLabel(
  mediaType: string | null | undefined
): string | null {
  switch (mediaType) {
    case 'image':
      return 'Imagem'
    case 'video':
      return 'Video'
    case 'document':
      return 'Documento'
    case 'audio':
      return 'Audio'
    case 'sticker':
      return 'Figurinha'
    default:
      return null
  }
}

function normalizePhoneIdentifier(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/@g\.us$/i, '')
    .replace(/@lid$/i, '')
    .replace(/\D/g, '')
}

function resolveQuotedSenderName(payload: ZApiMessagePayload): string | null {
  const quotedMessage = getPayloadQuotedMessage(payload)
  const participantName = pickBestTextCandidate([
    getNestedString(payload, ['extendedTextMessage', 'contextInfo', 'participantName']),
    getNestedString(payload, ['extendedTextMessage', 'contextInfo', 'quotedParticipantName']),
    getNestedString(quotedMessage, ['senderName']),
    getNestedString(quotedMessage, ['participantName']),
    getNestedString(quotedMessage, ['authorName']),
    getNestedString(quotedMessage, ['pushName']),
  ])

  if (participantName) {
    return participantName
  }

  const participantIdentifier = pickBestTextCandidate([
    getNestedString(payload, ['extendedTextMessage', 'contextInfo', 'participant']),
    getNestedString(payload, ['extendedTextMessage', 'contextInfo', 'quotedParticipant']),
  ])

  const normalizedParticipant = normalizePhoneIdentifier(participantIdentifier)
  const normalizedConnectedPhone = normalizePhoneIdentifier(payload.connectedPhone)

  if (normalizedParticipant && normalizedConnectedPhone && normalizedParticipant === normalizedConnectedPhone) {
    return 'Voce'
  }

  return participantIdentifier || null
}

function getPayloadQuotedMessage(payload: ZApiMessagePayload): unknown {
  const candidates = [
    getNestedValue(payload, ['extendedTextMessage', 'contextInfo', 'quotedMessage']),
    getNestedValue(payload, ['contextInfo', 'quotedMessage']),
    getNestedValue(payload, ['text', 'contextInfo', 'quotedMessage']),
    getNestedValue(payload, ['quotedMessage']),
    getNestedValue(payload, ['quotedMsg']),
  ]

  return unwrapMessageEnvelope(candidates.find((candidate) => Boolean(candidate)) ?? null)
}

function stripReplyEnvelope(body: string): string {
  const lines = body.trim().split('\n')
  const headerMatch = lines[0]?.trim().match(/^\*Respondendo a (.+):\*$/)
  const quoteLine = lines[1]?.trim()

  if (!headerMatch || !quoteLine?.startsWith('>')) {
    return body.trim()
  }

  let remainingLines = lines.slice(2)
  while (remainingLines[0]?.trim() === '') {
    remainingLines = remainingLines.slice(1)
  }

  return remainingLines.join('\n').trim()
}

function buildReplyContextFromPersistedMessage(
  message: PersistedWebhookMessage | null
): { senderName: string; excerpt: string } | null {
  if (!message) {
    return null
  }

  const bodyWithoutPrefix = stripAgentPrefix(message.body, message.sender_name)
  const textExcerpt = stripReplyEnvelope(bodyWithoutPrefix)
    .replace(/\s+/g, ' ')
    .trim()
  const excerpt =
    (textExcerpt ? textExcerpt.slice(0, REPLY_EXCERPT_MAX_LENGTH) : '') ||
    getPersistedMessageMediaLabel(message.media_type) ||
    'Mensagem'

  return {
    senderName: message.direction === 'outbound'
      ? 'Voce'
      : message.sender_name?.trim() || 'Contato',
    excerpt,
  }
}

async function extractReplyContext(
  context: WebhookAccountContext,
  payload: ZApiMessagePayload
): Promise<{ senderName: string; excerpt: string } | null> {
  const quotedMessage = getPayloadQuotedMessage(payload)

  if (quotedMessage && typeof quotedMessage === 'object') {
    const excerpt = pickBestTextCandidate([
      getNestedString(quotedMessage, ['conversation']),
      getNestedString(quotedMessage, ['body']),
      getNestedString(quotedMessage, ['message']),
      getNestedString(quotedMessage, ['text']),
      getNestedString(quotedMessage, ['caption']),
      getNestedString(quotedMessage, ['description']),
      getNestedString(quotedMessage, ['title']),
      getNestedString(quotedMessage, ['textMessage', 'text']),
      getNestedString(quotedMessage, ['textMessage', 'message']),
      getNestedString(quotedMessage, ['extendedTextMessage', 'text']),
      getNestedString(quotedMessage, ['extendedTextMessage', 'caption']),
      getNestedString(quotedMessage, ['extendedTextMessage', 'description']),
      getNestedString(quotedMessage, ['extendedTextMessage', 'title']),
      getNestedString(quotedMessage, ['imageMessage', 'caption']),
      getNestedString(quotedMessage, ['videoMessage', 'caption']),
      getNestedString(quotedMessage, ['documentMessage', 'caption']),
      getNestedString(quotedMessage, ['documentMessage', 'fileName']),
      getNestedString(quotedMessage, ['reactionMessage', 'text']),
      getNestedString(quotedMessage, ['reactionMessage', 'emoji']),
      getQuotedMessageLabel(quotedMessage),
    ])

    if (excerpt) {
      return {
        senderName: resolveQuotedSenderName(payload) || 'Contato',
        excerpt,
      }
    }
  }

  const referencedMessage = await findMessageByExternalId(context, payload.referenceMessageId)
  const referencedContext = buildReplyContextFromPersistedMessage(referencedMessage)

  if (referencedContext) {
    return referencedContext
  }

  return payload.referenceMessageId
    ? { senderName: 'Contato', excerpt: 'Mensagem respondida' }
    : null
}

function formatReplyEnvelope(
  body: string,
  replyContext: { senderName: string; excerpt: string } | null
): string {
  const trimmedBody = body.trim()

  if (!replyContext) {
    return trimmedBody
  }

  const senderName = replyContext.senderName.trim() || 'Contato'
  const excerpt = replyContext.excerpt.trim() || 'Mensagem'
  const header = `*Respondendo a ${senderName}:*`
  const quote = `> ${excerpt}`

  return trimmedBody ? `${header}\n${quote}\n\n${trimmedBody}` : `${header}\n${quote}`
}

function extractTextBody(payload: ZApiMessagePayload): string {
  return pickBestTextCandidate([
    payload.text?.message,
    payload.message,
    payload.body,
    payload.caption,
    payload.text?.description,
    payload.text?.title,
    payload.document?.caption,
    payload.reaction?.emoji,
    payload.reaction?.text,
    payload.emoji,
    getNestedString(payload, ['extendedTextMessage', 'text']),
    getNestedString(payload, ['extendedTextMessage', 'caption']),
    getNestedString(payload, ['extendedTextMessage', 'description']),
    getNestedString(payload, ['extendedTextMessage', 'title']),
  ])
}

function buildStickerFallbackBody(body: string): string {
  return body ? `${STICKER_FALLBACK_SENTINEL}\n${body}` : STICKER_FALLBACK_SENTINEL
}

function isStickerConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const code = 'code' in error ? String(error.code ?? '') : ''
  const message = 'message' in error ? String(error.message ?? '') : ''

  return code === '23514' && message.includes('messages_media_type_check')
}

function isExternalIdConflictError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const code = 'code' in error ? String(error.code ?? '') : ''
  const message = 'message' in error ? String(error.message ?? '') : ''

  return code === '23505' && /external_id|duplicate key/i.test(message)
}

async function broadcastNewMessage(
  squadId: string,
  payload: {
    conversation_id: string
    message_id: string
    external_id: string | null
    support_account_id: string | null
    squad_id: string
    contact_name: string
    contact_phone: string | null
    body: string
    direction: 'inbound' | 'outbound'
    created_at: string
    sender_name: string | null
    status: string
    media_type: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
    media_url: string | null
  }
): Promise<void> {
  console.log('[realtime] publishing inbound/outbound message', {
    channelName: `squad:${squadId}`,
    eventName: 'new_message',
    conversationId: payload.conversation_id,
    messageId: payload.message_id,
    direction: payload.direction,
  })
  const channel = supabaseAdmin.channel(`squad:${squadId}`)
  await sendRealtimeBroadcast(channel, 'new_message', payload).catch(() => {
    // broadcast errors are non-critical — message is already saved to DB
  })
  await supabaseAdmin.removeChannel(channel)
}

async function persistWebhookMessage(payload: {
  context: WebhookAccountContext
  conversationId: string
  messageId: string | null
  direction: 'inbound' | 'outbound'
  body: string
  senderName: string | null
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
}): Promise<{ message: PersistedWebhookMessage; created: boolean }> {
  const existingByExternalId = await findMessageByExternalId(payload.context, payload.messageId)
  if (matchesWebhookMessage(existingByExternalId, payload)) {
    return { message: existingByExternalId!, created: false }
  }
  if (isSameExternalWebhookEcho(existingByExternalId, payload)) {
    return { message: existingByExternalId, created: false }
  }

  const existingByFingerprint = await findMessageByFingerprint(payload)
  if (existingByFingerprint) {
    return { message: existingByFingerprint, created: false }
  }

  const recentEquivalentMessage = await findRecentEquivalentWebhookMessage(payload)
  if (recentEquivalentMessage) {
    return { message: recentEquivalentMessage, created: false }
  }

  const misflaggedInboundEcho = await findMisflaggedInboundOutboundEcho(payload)
  if (misflaggedInboundEcho) {
    return { message: misflaggedInboundEcho, created: false }
  }

  const recentEditedEcho = await findRecentEditedOutboundWebhookEcho(payload)
  if (recentEditedEcho) {
    return { message: recentEditedEcho, created: false }
  }

  const insertMessage = async (externalId: string | null) =>
    supabaseAdmin
      .from('messages')
      .insert({
        conversation_id: payload.conversationId,
        external_id: externalId,
        direction: payload.direction,
        body: payload.body,
        sender_name: payload.senderName,
        created_at: payload.createdAt,
        media_type: payload.mediaType,
        media_url: payload.mediaUrl,
        ...(payload.context.supportAccountId ? { support_account_id: payload.context.supportAccountId } : {}),
      })
      .select(WEBHOOK_MESSAGE_SELECT)
      .single()

  let { data, error } = await insertMessage(payload.messageId)

  if (error && payload.messageId && isExternalIdConflictError(error)) {
    const conflictByExternalId = await findMessageByExternalId(payload.context, payload.messageId)
    if (matchesWebhookMessage(conflictByExternalId, payload)) {
      return { message: conflictByExternalId!, created: false }
    }
    if (isSameExternalWebhookEcho(conflictByExternalId, payload)) {
      return { message: conflictByExternalId, created: false }
    }

    const conflictByFingerprint = await findMessageByFingerprint(payload)
    if (conflictByFingerprint) {
      return { message: conflictByFingerprint, created: false }
    }

    const recentEquivalentConflict = await findRecentEquivalentWebhookMessage(payload)
    if (recentEquivalentConflict) {
      return { message: recentEquivalentConflict, created: false }
    }

    const misflaggedInboundEchoConflict = await findMisflaggedInboundOutboundEcho(payload)
    if (misflaggedInboundEchoConflict) {
      return { message: misflaggedInboundEchoConflict, created: false }
    }

    const recentEditedEchoConflict = await findRecentEditedOutboundWebhookEcho(payload)
    if (recentEditedEchoConflict) {
      return { message: recentEditedEchoConflict, created: false }
    }

    ;({ data, error } = await insertMessage(null))
  }

  if (error || !data) {
    throw error ?? new Error('Failed to persist webhook message')
  }

  return {
    message: data as PersistedWebhookMessage,
    created: true,
  }
}

async function persistWebhookMessageWithFallback(payload: {
  context: WebhookAccountContext
  conversationId: string
  messageId: string | null
  direction: 'inbound' | 'outbound'
  body: string
  senderName: string | null
  createdAt: string
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaUrl: string | null
}): Promise<{ message: PersistedWebhookMessage; created: boolean }> {
  try {
    return await persistWebhookMessage(payload)
  } catch (error) {
    if (!(payload.mediaType === 'sticker' && isStickerConstraintError(error))) {
      throw error
    }

    return persistWebhookMessage({
      ...payload,
      mediaType: 'image',
      body: buildStickerFallbackBody(payload.body),
    })
  }
}

async function updateConversationTimestampIfNewer(
  conversationId: string,
  column: 'last_inbound_at' | 'last_outbound_at' | 'updated_at',
  createdAt: string
): Promise<void> {
  let query = supabaseAdmin
    .from('conversations')
    .update({ [column]: createdAt })
    .eq('id', conversationId)

  if (query && typeof query === 'object' && 'or' in query && typeof query.or === 'function') {
    query = query.or(`${column}.is.null,${column}.lt.${createdAt}`)
  }

  const { error } = await query
  if (error) {
    throw error
  }
}

async function syncConversationActivityFromMessage(
  conversationId: string,
  direction: 'inbound' | 'outbound',
  createdAt: string
): Promise<void> {
  await updateConversationTimestampIfNewer(
    conversationId,
    direction === 'inbound' ? 'last_inbound_at' : 'last_outbound_at',
    createdAt
  )
  await updateConversationTimestampIfNewer(conversationId, 'updated_at', createdAt)
}

function detectMedia(payload: ZApiMessagePayload): {
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  mediaRemoteUrl: string | null
  mimeType: string
  body: string
} {
  const mediaSource = unwrapMessageEnvelope(payload)
  const imageRemoteUrl = pickFirstNestedString(mediaSource, [
    ['image', 'imageUrl'],
    ['image', 'url'],
    ['image', 'mediaUrl'],
    ['imageMessage', 'imageUrl'],
    ['imageMessage', 'url'],
    ['imageMessage', 'mediaUrl'],
  ])
  if (imageRemoteUrl) return {
    mediaType: 'image',
    mediaRemoteUrl: imageRemoteUrl,
    mimeType: pickFirstNestedString(mediaSource, [
      ['image', 'mimeType'],
      ['imageMessage', 'mimeType'],
    ]) ?? 'image/jpeg',
    body: pickFirstNestedString(mediaSource, [
      ['image', 'caption'],
      ['imageMessage', 'caption'],
      ['caption'],
    ]) ?? '',
  }
  const audioRemoteUrl = pickFirstNestedString(mediaSource, [
    ['audio', 'audioUrl'],
    ['audioMessage', 'audioUrl'],
    ['audioMessage', 'url'],
    ['audioMessage', 'mediaUrl'],
  ])
  if (audioRemoteUrl) return {
    mediaType: 'audio',
    mediaRemoteUrl: audioRemoteUrl,
    mimeType: 'audio/ogg; codecs=opus',
    body: '',
  }
  const videoRemoteUrl = pickFirstNestedString(mediaSource, [
    ['video', 'videoUrl'],
    ['video', 'url'],
    ['video', 'mediaUrl'],
    ['video', 'fileUrl'],
    ['videoMessage', 'videoUrl'],
    ['videoMessage', 'url'],
    ['videoMessage', 'mediaUrl'],
  ])
  if (videoRemoteUrl) return {
    mediaType: 'video',
    mediaRemoteUrl: videoRemoteUrl,
    mimeType: pickFirstNestedString(mediaSource, [
      ['video', 'mimeType'],
      ['videoMessage', 'mimeType'],
    ]) ?? 'video/mp4',
    body: pickFirstNestedString(mediaSource, [
      ['video', 'caption'],
      ['videoMessage', 'caption'],
      ['caption'],
    ]) ?? '',
  }
  const documentRemoteUrl = pickFirstNestedString(mediaSource, [
    ['document', 'documentUrl'],
    ['documentMessage', 'documentUrl'],
    ['documentMessage', 'url'],
    ['documentMessage', 'mediaUrl'],
  ])
  if (documentRemoteUrl) return {
    mediaType: 'document',
    mediaRemoteUrl: documentRemoteUrl,
    mimeType: pickFirstNestedString(mediaSource, [
      ['document', 'mimeType'],
      ['documentMessage', 'mimeType'],
    ]) ?? 'application/octet-stream',
    body: pickFirstNestedString(mediaSource, [
      ['document', 'fileName'],
      ['documentMessage', 'fileName'],
      ['document', 'caption'],
      ['documentMessage', 'caption'],
    ]) ?? '',
  }
  const stickerRemoteUrl = pickFirstNestedString(mediaSource, [
    ['sticker', 'stickerUrl'],
    ['stickerMessage', 'stickerUrl'],
    ['stickerMessage', 'url'],
    ['stickerMessage', 'mediaUrl'],
  ])
  if (stickerRemoteUrl) return {
    mediaType: 'sticker',
    mediaRemoteUrl: stickerRemoteUrl,
    mimeType: pickFirstNestedString(mediaSource, [
      ['sticker', 'mimeType'],
      ['stickerMessage', 'mimeType'],
    ]) ?? 'image/webp',
    body: '',
  }
  const contactBody = extractContactBody(payload)
  if (contactBody) return {
    mediaType: null,
    mediaRemoteUrl: null,
    mimeType: '',
    body: contactBody,
  }
  return {
    mediaType: null,
    mediaRemoteUrl: null,
    mimeType: '',
    body: extractTextBody(payload),
  }
}

function getMediaStorageExtension(
  mimeType: string | null | undefined,
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
): string {
  const normalizedMimeType = mimeType?.split(';')[0]?.trim().toLowerCase() ?? ''
  const mappedExtension = MEDIA_EXTENSION_BY_MIME_TYPE[normalizedMimeType]
  if (mappedExtension) {
    return mappedExtension
  }

  const subtypeExtension = normalizedMimeType.split('/')[1]?.replace(/[^a-z0-9]+/g, '') ?? ''
  if (subtypeExtension) {
    return subtypeExtension
  }

  if (mediaType === 'image') return 'jpg'
  if (mediaType === 'audio') return 'ogg'
  if (mediaType === 'video') return 'mp4'
  if (mediaType === 'sticker') return 'webp'
  return 'bin'
}

function buildMediaStoragePath(
  conversationId: string,
  messageId: string,
  mediaType: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
  mimeType: string
): string {
  const extension = getMediaStorageExtension(mimeType, mediaType)
  return `${conversationId}/${messageId}.${extension}`
}

export async function processInboundMessage(
  payload: ZApiMessagePayload,
  contextOrAccount?: WebhookAccountContext | ZapiRuntimeAccount
): Promise<void> {
  const context = await resolveWebhookAccountContext(contextOrAccount)
  const { messageId, phone, senderName, chatName, groupName, momment } = payload

  const normalizedPhone = normalizeGroupPhone(phone, payload.isGroup)
  const isGroup = normalizedPhone.endsWith('-group')

  // For groups: resolve name from groupName/chatName fields
  // For individual contacts: use senderName (the WhatsApp display name of the contact)
  let resolvedContactName = isGroup
    ? getGroupName(chatName, groupName, normalizedPhone)
    : (senderName?.trim() || chatName?.trim() || normalizedPhone)

  let groupAvatar = isGroup
    ? context.account.slug !== DEFAULT_SUPPORT_ACCOUNT_SLUG
      ? getGroupWebhookAvatar(payload)
      : null
    : getContactAvatar(payload)
  // For default WhatsApp groups, prefer /chats metadata because webhook photo
  // fields may be the last speaker. For extra accounts whose chat metadata is
  // not available, keep group-specific webhook photo fields as a fallback.
  let avatarResolved = groupAvatar !== null

  if (isGroup) {
    const chatMetadata = await fetchChatMetadata(context, normalizedPhone, true)
    avatarResolved = chatMetadata !== null || groupAvatar !== null
    if (chatMetadata?.avatarUrl) {
      groupAvatar = chatMetadata.avatarUrl
    }
    if (chatMetadata?.name && !isOpaqueGroupIdentifier(chatMetadata.name, normalizedPhone)) {
      resolvedContactName = chatMetadata.name
    }
  } else if (!isGroup && !groupAvatar) {
    // For individual contacts, use the dedicated profile-picture endpoint for the avatar
    // and /chats/{phone} for the name (if available in chat history)
    const [picUrl, chatMeta] = await Promise.all([
      fetchContactProfilePicture(context, normalizedPhone),
      fetchChatMetadata(context, normalizedPhone, false),
    ])
    avatarResolved = true // we queried Z-API — trust whatever comes back
    if (picUrl) groupAvatar = picUrl
    if (chatMeta?.name && !isOpaqueGroupIdentifier(chatMeta.name, normalizedPhone)) {
      resolvedContactName = chatMeta.name
    }
  }

  const group = await upsertGroup(
    context,
    normalizedPhone,
    resolvedContactName,
    groupAvatar,
    isGroup ? getFallbackGroupName(context, normalizedPhone) : normalizedPhone,
    avatarResolved
  )

  if (isGroup) {
    void upsertGroupParticipantContact(context, normalizedPhone, payload.senderLid, senderName, payload.senderPhoto)
  }

  const squadId = isGroup
    ? await resolveGroupConversationSquadId(
        context,
        group.id,
        normalizedPhone,
        group.default_squad_id,
        group.name
      )
    : group.default_squad_id ?? context.fallbackSquadId
  if (!squadId) {
    throw new Error('DEFAULT_SQUAD_ID is required when a contact does not have default_squad_id')
  }

  const conversations = isGroup
    ? await findOrCreateOpenGroupConversations(context, group.id, normalizedPhone, squadId)
    : [await findOrCreateOpenConversation(context, group.id, squadId)]

  const { mediaType, mediaRemoteUrl, mimeType, body: messageBody } = detectMedia(payload)
  const normalizedBody = formatReplyEnvelope(messageBody, await extractReplyContext(context, payload))

  if (!mediaType && !normalizedBody) {
    return
  }

  const createdAt = resolveZapiMomentCreatedAt(momment)
  let hasOutboundMessage = false

  let mediaUrl: string | null = null
  if (mediaType && mediaRemoteUrl) {
    const storagePath = buildMediaStoragePath(conversations[0].id, messageId, mediaType, mimeType)
    mediaUrl = await uploadMediaFromUrl(mediaRemoteUrl, storagePath, mimeType) ?? mediaRemoteUrl
  }

  if (payload.isEdit && await applyInboundWebhookEdit(context, {
    messageId,
    body: normalizedBody,
    mediaType,
    mediaUrl,
    editedAt: createdAt,
  })) {
    return
  }

  for (const [index, conversation] of conversations.entries()) {
    const direction =
      isGroup && await isInternalGroupMessageForSquad(normalizedBody, conversation.squad_id)
        ? 'outbound'
        : 'inbound'

    if (direction === 'outbound') {
      hasOutboundMessage = true
    }

    const { message, created } = await persistWebhookMessageWithFallback({
      context,
      conversationId: conversation.id,
      messageId: index === 0 ? messageId : null,
      direction,
      body: normalizedBody,
      senderName: senderName ?? null,
      createdAt,
      mediaType,
      mediaUrl,
    })

    console.log('[webhook] message persisted', {
      conversationId: conversation.id,
      messageId: message.id,
      externalId: message.external_id,
      direction: message.direction,
      mediaType: message.media_type,
    })

    if (!created) {
      continue
    }

    if (direction === 'inbound') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabaseAdmin as any).rpc('increment_unread', { conv_id: conversation.id })
    }

    await syncConversationActivityFromMessage(
      conversation.id,
      direction,
      createdAt
    )

    if (direction === 'outbound') {
      await resolveSlaAlert(conversation.id, conversation.squad_id)
    }

    await broadcastNewMessage(conversation.squad_id, {
      conversation_id: conversation.id,
      message_id: message.id,
      external_id: message.external_id,
      support_account_id: conversation.support_account_id ?? context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID,
      squad_id: conversation.squad_id,
      contact_name: group.name ?? normalizedPhone,
      contact_phone: normalizedPhone,
      body: message.body,
      direction: message.direction as 'inbound' | 'outbound',
      created_at: message.created_at,
      sender_name: message.sender_name,
      status: message.status,
      media_type: message.media_type as 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
      media_url: message.media_url,
    })
  }

  await handleMondayDemandCommand({
    payload,
    context: {
      accountSlug: context.account.slug,
      zapiBaseUrl: context.zapiBaseUrl,
      zapiHeaders: context.zapiHeaders,
      supportAccountId: context.supportAccountId,
    },
    groupName: group.name ?? resolvedContactName,
    groupPhone: normalizedPhone,
    body: normalizedBody,
    conversationId: conversations[0]?.id ?? null,
    squadId: conversations[0]?.squad_id ?? squadId,
  })

  if (hasOutboundMessage && isSlaGroupFollowupEnabled()) {
    await resolveSlaGroupFollowups(conversations.map((conversation) => conversation.id))
  }
}

export async function processWebhookMessage(
  payload: ZApiMessagePayload,
  account?: ZapiRuntimeAccount
): Promise<void> {
  const context = await resolveWebhookAccountContext(account)

  const deleteInfo = isMessageDeleteNotification(payload)
  if (deleteInfo) {
    const applied = await applyInboundWebhookDelete(context, {
      ...deleteInfo,
      deletedAt: resolveZapiMomentCreatedAt(payload.momment),
    })
    console.log('[webhook] delete notification processed', {
      account: context.account.slug,
      target: deleteInfo.targetExternalId,
      scope: deleteInfo.scope,
      applied,
    })
    return
  }

  if (payload.type === 'DeliveryCallback') {
    console.log('[webhook] skipping delivery callback message event', {
      account: context.account.slug,
      phone: payload.phone,
      messageId: payload.messageId,
    })
    return
  }

  if (payload.fromMe !== true) {
    await processInboundMessage(payload, context)
    return
  }

  const { messageId, phone, senderName, chatName, groupName, momment } = payload

  const normalizedPhone = normalizeGroupPhone(phone, payload.isGroup)
  const isGroup = normalizedPhone.endsWith('-group')

  let resolvedContactName = isGroup
    ? getGroupName(chatName, groupName, normalizedPhone)
    : (chatName?.trim() || senderName?.trim() || normalizedPhone)

  let contactAvatar = isGroup
    ? context.account.slug !== DEFAULT_SUPPORT_ACCOUNT_SLUG
      ? getGroupWebhookAvatar(payload)
      : null
    : getContactAvatar(payload)
  let avatarResolved = contactAvatar !== null

  if (isGroup) {
    const chatMetadata = await fetchChatMetadata(context, normalizedPhone, true)
    avatarResolved = chatMetadata !== null || contactAvatar !== null
    if (chatMetadata?.avatarUrl) {
      contactAvatar = chatMetadata.avatarUrl
    }
    if (chatMetadata?.name && !isOpaqueGroupIdentifier(chatMetadata.name, normalizedPhone)) {
      resolvedContactName = chatMetadata.name
    }
  } else if (!contactAvatar) {
    const [picUrl, chatMeta] = await Promise.all([
      fetchContactProfilePicture(context, normalizedPhone),
      fetchChatMetadata(context, normalizedPhone, false),
    ])

    avatarResolved = true
    if (picUrl) contactAvatar = picUrl
    if (chatMeta?.name && !isOpaqueGroupIdentifier(chatMeta.name, normalizedPhone)) {
      resolvedContactName = chatMeta.name
    }
  }

  const contact = await upsertGroup(
    context,
    normalizedPhone,
    resolvedContactName,
    contactAvatar,
    isGroup ? getFallbackGroupName(context, normalizedPhone) : normalizedPhone,
    avatarResolved
  )

  const squadId = isGroup
    ? await resolveGroupConversationSquadId(
        context,
        contact.id,
        normalizedPhone,
        contact.default_squad_id,
        contact.name
      )
    : contact.default_squad_id ?? context.fallbackSquadId
  if (!squadId) {
    throw new Error('DEFAULT_SQUAD_ID is required when a contact does not have default_squad_id')
  }

  const conversations = [
    isGroup
      ? await findOrCreatePrimaryGroupConversation(context, contact.id, normalizedPhone, squadId)
      : await findOrCreateOpenConversation(context, contact.id, squadId),
  ]

  const { mediaType, mediaRemoteUrl, mimeType, body: messageBody } = detectMedia(payload)
  const normalizedBody = formatReplyEnvelope(messageBody, await extractReplyContext(context, payload))
  let mondayCommandBody = normalizedBody

  if (!mondayCommandBody && isGroup) {
    // Some Z-API outbound echoes arrive without the message text. The app has
    // already persisted that outbound message, so use it to keep automations reliable.
    mondayCommandBody = await findStoredWebhookMessageBody(context, messageId)
  }

  if (!mediaType && !normalizedBody) {
    if (mondayCommandBody) {
      await handleMondayDemandCommand({
        payload,
        context: {
          accountSlug: context.account.slug,
          zapiBaseUrl: context.zapiBaseUrl,
          zapiHeaders: context.zapiHeaders,
          supportAccountId: context.supportAccountId,
        },
        groupName: contact.name ?? resolvedContactName,
        groupPhone: normalizedPhone,
        body: mondayCommandBody,
        conversationId: conversations[0]?.id ?? null,
        squadId: conversations[0]?.squad_id ?? squadId,
      })
    }

    return
  }

  const createdAt = resolveZapiMomentCreatedAt(momment)

  let mediaUrl: string | null = null
  if (mediaType && mediaRemoteUrl) {
    const storagePath = buildMediaStoragePath(conversations[0].id, messageId, mediaType, mimeType)
    mediaUrl = await uploadMediaFromUrl(mediaRemoteUrl, storagePath, mimeType) ?? mediaRemoteUrl
  }

  for (const [index, conversation] of conversations.entries()) {
    const { message, created } = await persistWebhookMessageWithFallback({
      context,
      conversationId: conversation.id,
      messageId: index === 0 ? messageId : null,
      direction: 'outbound',
      body: normalizedBody,
      senderName: null,
      createdAt,
      mediaType,
      mediaUrl,
    })

    console.log('[webhook] outbound message persisted', {
      conversationId: conversation.id,
      messageId: message.id,
      externalId: message.external_id,
      direction: message.direction,
      mediaType: message.media_type,
    })

    if (!created) {
      continue
    }

    await syncConversationActivityFromMessage(
      conversation.id,
      'outbound',
      createdAt
    )

    await broadcastNewMessage(conversation.squad_id, {
      conversation_id: conversation.id,
      message_id: message.id,
      external_id: message.external_id,
      support_account_id: conversation.support_account_id ?? context.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID,
      squad_id: conversation.squad_id,
      contact_name: contact.name ?? normalizedPhone,
      contact_phone: normalizedPhone,
      body: message.body,
      direction: message.direction as 'inbound' | 'outbound',
      created_at: message.created_at,
      sender_name: message.sender_name,
      status: message.status,
      media_type: message.media_type as 'image' | 'audio' | 'video' | 'document' | 'sticker' | null,
      media_url: message.media_url,
    })
  }

  await handleMondayDemandCommand({
    payload,
    context: {
      accountSlug: context.account.slug,
      zapiBaseUrl: context.zapiBaseUrl,
      zapiHeaders: context.zapiHeaders,
      supportAccountId: context.supportAccountId,
    },
    groupName: contact.name ?? resolvedContactName,
    groupPhone: normalizedPhone,
    body: mondayCommandBody,
    conversationId: conversations[0]?.id ?? null,
    squadId: conversations[0]?.squad_id ?? squadId,
  })

  await Promise.all(
    conversations.map((conversation) => resolveSlaAlert(conversation.id, conversation.squad_id))
  )
  if (isSlaGroupFollowupEnabled()) {
    await resolveSlaGroupFollowups(conversations.map((conversation) => conversation.id))
  }
}
