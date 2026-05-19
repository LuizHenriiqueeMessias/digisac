import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  getGroupDisplayName,
  getSafeAvatarUrl,
  isGroupPhone,
  isOpaqueGroupIdentifier,
  normalizeGroupPhone,
} from '@/lib/group-utils'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'

type GroupMetadataResponse = {
  name?: string | null
  subject?: string | null
}

type GroupChatResponse = {
  name?: string | null
  profileThumbnail?: string | null
  isGroup?: boolean
}
type ProfilePictureResponse = {
  link?: string | null
}
type SyncedContact = {
  phone: string
  name: string | null
  avatar_url: string | null
  support_account_id: string
}
type ContactSyncRequest = {
  phone?: string | null
  supportAccountId?: string | null
  supportAccountSlug?: string | null
}
type SupportAccountRow = {
  id: string
  slug: string
}
type CachedGroupMetadata = { value: GroupMetadataResponse | null; ts: number }
type CachedGroupChat = { value: GroupChatResponse | null; ts: number }
const CACHE_TTL_MS = 5 * 60 * 1000
const NULL_CACHE_TTL_MS = 15 * 1000
const groupMetadataCache = new Map<string, CachedGroupMetadata>()
const groupChatCache = new Map<string, CachedGroupChat>()

function getHeaders(zapiAccount: ZapiAccountConfig): Record<string, string> {
  return {
    ...getZapiHeaders(zapiAccount),
    ...(zapiAccount.token ? { 'z-api-token': zapiAccount.token } : {}),
  }
}

function getCacheKey(zapiAccount: ZapiAccountConfig, phone: string): string {
  return `${zapiAccount.slug}:${phone}`
}

function extractGroupPicture(chat: GroupChatResponse): string | null {
  return getSafeAvatarUrl(chat.profileThumbnail)
}

function extractProfilePicture(payload: ProfilePictureResponse | null): string | null {
  return getSafeAvatarUrl(payload?.link)
}

async function fetchGroupMetadata(
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<GroupMetadataResponse | null> {
  const zapiBaseUrl = getZapiBaseUrl(zapiAccount)
  const now = Date.now()
  const cacheKey = getCacheKey(zapiAccount, phone)
  const cached = groupMetadataCache.get(cacheKey)

  if (cached && now - cached.ts < (cached.value ? CACHE_TTL_MS : NULL_CACHE_TTL_MS)) {
    return cached.value
  }

  try {
    const response = await fetchZapiWithClientTokenFallback(`${zapiBaseUrl}/group-metadata/${encodeURIComponent(phone)}`, {
      headers: getHeaders(zapiAccount),
      cache: 'no-store',
    })

    if (!response.ok) {
      groupMetadataCache.set(cacheKey, { value: null, ts: now })
      return null
    }

    const value = await response.json() as GroupMetadataResponse
    groupMetadataCache.set(cacheKey, { value, ts: now })
    return value
  } catch {
    groupMetadataCache.set(cacheKey, { value: null, ts: now })
    return null
  }
}

async function fetchGroupChat(
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<GroupChatResponse | null> {
  const zapiBaseUrl = getZapiBaseUrl(zapiAccount)
  const now = Date.now()
  const cacheKey = getCacheKey(zapiAccount, phone)
  const cached = groupChatCache.get(cacheKey)

  if (cached && now - cached.ts < (cached.value ? CACHE_TTL_MS : NULL_CACHE_TTL_MS)) {
    return cached.value
  }

  try {
    const response = await fetchZapiWithClientTokenFallback(`${zapiBaseUrl}/chats/${encodeURIComponent(phone)}`, {
      headers: getHeaders(zapiAccount),
      cache: 'no-store',
    })

    if (!response.ok) {
      groupChatCache.set(cacheKey, { value: null, ts: now })
      return null
    }

    const json = await response.json() as GroupChatResponse
    if (json.isGroup !== true) {
      groupChatCache.set(cacheKey, { value: null, ts: now })
      return null
    }
    groupChatCache.set(cacheKey, { value: json, ts: now })
    return json
  } catch {
    groupChatCache.set(cacheKey, { value: null, ts: now })
    return null
  }
}

async function fetchGroupProfilePicture(
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<ProfilePictureResponse | null> {
  const zapiBaseUrl = getZapiBaseUrl(zapiAccount)

  try {
    const response = await fetchZapiWithClientTokenFallback(
      `${zapiBaseUrl}/profile-picture?phone=${encodeURIComponent(phone)}`,
      {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      }
    )

    if (!response.ok) {
      return null
    }

    return await response.json() as ProfilePictureResponse
  } catch {
    return null
  }
}

function getRequestContacts(body: { phones?: unknown; contacts?: unknown } | null): ContactSyncRequest[] {
  if (Array.isArray(body?.contacts)) {
    return body.contacts
      .filter((contact): contact is ContactSyncRequest => contact !== null && typeof contact === 'object')
  }

  if (!Array.isArray(body?.phones)) {
    return []
  }

  return body.phones
    .filter((phone): phone is string => typeof phone === 'string')
    .map((phone) => ({ phone, supportAccountId: DEFAULT_SUPPORT_ACCOUNT_ID }))
}

function getSupportAccountIdForRequest(
  request: ContactSyncRequest,
  supportAccounts: SupportAccountRow[]
): string {
  const requestedId = request.supportAccountId?.trim()

  if (requestedId) {
    return requestedId
  }

  const bySlug = request.supportAccountSlug
    ? supportAccounts.find((account) => account.slug === request.supportAccountSlug)
    : null

  return bySlug?.id ?? DEFAULT_SUPPORT_ACCOUNT_ID
}

function getSupportAccountSlug(
  supportAccountId: string,
  supportAccounts: SupportAccountRow[]
): string | null {
  return supportAccounts.find((account) => account.id === supportAccountId)?.slug ?? null
}

function getZapiAccountForSupportAccount(
  supportAccountId: string,
  supportAccounts: SupportAccountRow[]
): ZapiAccountConfig | null {
  const slug = getSupportAccountSlug(supportAccountId, supportAccounts)

  if (!slug && supportAccountId !== DEFAULT_SUPPORT_ACCOUNT_ID) {
    return null
  }

  return getZapiAccountConfig(slug)
}

function getContactKey(phone: string, supportAccountId: string): string {
  return `${supportAccountId}:${phone}`
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null) as {
    phones?: unknown
    contacts?: unknown
    force?: boolean
  } | null
  const force = body?.force === true
  const requestedContacts = getRequestContacts(body)
  const admin = createAdminClient()
  const { data: supportAccounts } = await admin
    .from('support_accounts')
    .select('id, slug')

  const syncRequests = Array.from(
    requestedContacts.reduce((byKey, contact) => {
      const phone = normalizeGroupPhone(contact.phone)
      if (!isGroupPhone(phone)) {
        return byKey
      }

      const supportAccountId = getSupportAccountIdForRequest(contact, supportAccounts ?? [])
      byKey.set(getContactKey(phone, supportAccountId), { phone, supportAccountId })
      return byKey
    }, new Map<string, { phone: string; supportAccountId: string }>())
      .values()
  )
    .slice(0, 50)

  if (syncRequests.length === 0) {
    return NextResponse.json({ updatedCount: 0, synced: [] })
  }

  const synced: string[] = []
  const updatedContacts: SyncedContact[] = []

  for (const { phone, supportAccountId } of syncRequests) {
    const zapiAccount = getZapiAccountForSupportAccount(supportAccountId, supportAccounts ?? [])

    if (!zapiAccount) {
      continue
    }

    const { data: existingGroup } = await admin
      .from('contacts')
      .select('avatar_url, name')
      .eq('phone', phone)
      .eq('support_account_id', supportAccountId)
      .maybeSingle()

    const [metadata, groupChat, profilePicture] = await Promise.all([
      fetchGroupMetadata(zapiAccount, phone),
      fetchGroupChat(zapiAccount, phone),
      fetchGroupProfilePicture(zapiAccount, phone),
    ])

    const fetchedAvatarUrl =
      (groupChat ? extractGroupPicture(groupChat) : null) ??
      extractProfilePicture(profilePicture)
    const rawExistingAvatarUrl = existingGroup?.avatar_url ?? null
    const existingAvatarUrl = getSafeAvatarUrl(rawExistingAvatarUrl)
    const avatarUrl = force
      ? fetchedAvatarUrl
      : (fetchedAvatarUrl || existingAvatarUrl || null)
    const shouldNormalizeExistingAvatar = rawExistingAvatarUrl !== existingAvatarUrl
    const safeName = (metadata?.subject ?? metadata?.name)?.trim() ?? null
    const updates: { avatar_url?: string | null; name?: string } = {}

    if (force || avatarUrl !== existingAvatarUrl || shouldNormalizeExistingAvatar) {
      updates.avatar_url = avatarUrl
    }

    if (safeName && !isOpaqueGroupIdentifier(safeName, phone)) {
      updates.name = getGroupDisplayName(safeName, phone)
    }

    if (Object.keys(updates).length === 0) {
      synced.push(phone)
      updatedContacts.push({
        phone,
        name: existingGroup?.name ?? null,
        avatar_url: existingAvatarUrl,
        support_account_id: supportAccountId,
      })
      continue
    }

    const { error } = await admin
      .from('contacts')
      .update(updates)
      .eq('phone', phone)
      .eq('support_account_id', supportAccountId)

    if (!error) {
      synced.push(phone)
      updatedContacts.push({
        phone,
        name: updates.name ?? existingGroup?.name ?? null,
        avatar_url: 'avatar_url' in updates ? updates.avatar_url ?? null : existingAvatarUrl,
        support_account_id: supportAccountId,
      })
    }
  }

  return NextResponse.json({
    updatedCount: synced.length,
    synced,
    contacts: updatedContacts,
  })
}
