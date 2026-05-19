import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSafeAvatarUrl, isGroupPhone, isOpaqueGroupIdentifier } from '@/lib/group-utils'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'

type ProfilePictureResponse = { link?: string | null; errorMessage?: string }
type ChatResponse = { name?: string | null; profileThumbnail?: string | null }
const SYNC_BATCH_SIZE = 8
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
type CachedProfilePicture = { value: string | null; ts: number }
type CachedContactChat = { value: { name: string | null; thumbnailUrl: string | null }; ts: number }
const CACHE_TTL_MS = 5 * 60 * 1000
const NULL_CACHE_TTL_MS = 15 * 1000
const profilePictureCache = new Map<string, CachedProfilePicture>()
const contactChatCache = new Map<string, CachedContactChat>()

function getHeaders(zapiAccount: ZapiAccountConfig): Record<string, string> {
  return {
    ...getZapiHeaders(zapiAccount),
    ...(zapiAccount.token ? { 'z-api-token': zapiAccount.token } : {}),
  }
}

function getCacheKey(zapiAccount: ZapiAccountConfig, phone: string): string {
  return `${zapiAccount.slug}:${phone}`
}

function buildPhoneCandidates(phone: string): string[] {
  const trimmed = phone.trim()
  const digits = trimmed.replace(/\D/g, '')
  const candidates = new Set<string>()

  if (trimmed) {
    candidates.add(trimmed)
  }

  if (digits) {
    candidates.add(digits)
    candidates.add(`${digits}@c.us`)
    candidates.add(`${digits}@s.whatsapp.net`)
    candidates.add(`+${digits}`)
  }

  return Array.from(candidates)
}

async function fetchProfilePicture(
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<string | null> {
  const base = getZapiBaseUrl(zapiAccount)
  const now = Date.now()
  const cacheKey = getCacheKey(zapiAccount, phone)
  const cached = profilePictureCache.get(cacheKey)

  if (cached && now - cached.ts < (cached.value ? CACHE_TTL_MS : NULL_CACHE_TTL_MS)) {
    return cached.value
  }

  for (const candidate of buildPhoneCandidates(phone)) {
    try {
      const res = await fetchZapiWithClientTokenFallback(`${base}/profile-picture?phone=${encodeURIComponent(candidate)}`, {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      })
      if (!res.ok) continue
      const json = await res.json() as ProfilePictureResponse
      // Z-API returns the string "null" when no picture is available.
      const link = getSafeAvatarUrl(json.link)
      if (link) {
        profilePictureCache.set(cacheKey, { value: link, ts: now })
        return link
      }
    } catch {
      continue
    }
  }

  profilePictureCache.set(cacheKey, { value: null, ts: now })
  return null
}

async function fetchContactChatData(
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<{ name: string | null; thumbnailUrl: string | null }> {
  const base = getZapiBaseUrl(zapiAccount)
  const now = Date.now()
  const cacheKey = getCacheKey(zapiAccount, phone)
  const cached = contactChatCache.get(cacheKey)

  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return cached.value
  }

  for (const candidate of buildPhoneCandidates(phone)) {
    try {
      const res = await fetchZapiWithClientTokenFallback(`${base}/chats/${encodeURIComponent(candidate)}`, {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      })
      if (!res.ok) continue
      const json = await res.json() as ChatResponse
      const value = {
        name: json.name?.trim() ?? null,
        thumbnailUrl: getSafeAvatarUrl(json.profileThumbnail),
      }
      contactChatCache.set(cacheKey, { value, ts: now })
      return value
    } catch {
      continue
    }
  }

  const value = {
    name: null,
    thumbnailUrl: null,
  }
  contactChatCache.set(cacheKey, { value, ts: now })
  return value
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
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null) as { phones?: unknown; contacts?: unknown } | null
  const requestedContacts = getRequestContacts(body)
  const admin = createAdminClient()
  const { data: supportAccounts } = await admin
    .from('support_accounts')
    .select('id, slug')

  const syncRequests = Array.from(
    requestedContacts.reduce((byKey, contact) => {
      const phone = contact.phone?.trim() ?? ''
      if (!phone || isGroupPhone(phone)) {
        return byKey
      }

      const supportAccountId = getSupportAccountIdForRequest(contact, supportAccounts ?? [])
      byKey.set(getContactKey(phone, supportAccountId), { phone, supportAccountId })
      return byKey
    }, new Map<string, { phone: string; supportAccountId: string }>())
      .values()
  )
    .slice(0, 100)

  if (syncRequests.length === 0) return NextResponse.json({ updatedCount: 0 })

  const synced: string[] = []
  const updatedContacts: SyncedContact[] = []

  for (let index = 0; index < syncRequests.length; index += SYNC_BATCH_SIZE) {
    const contactBatch = syncRequests.slice(index, index + SYNC_BATCH_SIZE)

    const syncedBatch = await Promise.all(contactBatch.map(async ({ phone, supportAccountId }) => {
      const zapiAccount = getZapiAccountForSupportAccount(supportAccountId, supportAccounts ?? [])
      if (!zapiAccount) return null

      const { data: existingContact } = await admin
        .from('contacts')
        .select('name')
        .eq('phone', phone)
        .eq('support_account_id', supportAccountId)
        .maybeSingle()

      const [profilePictureUrl, chatData] = await Promise.all([
        fetchProfilePicture(zapiAccount, phone),
        fetchContactChatData(zapiAccount, phone),
      ])
      const avatarUrl = profilePictureUrl ?? chatData.thumbnailUrl ?? null

      const resolvedName =
        (chatData.name && !isOpaqueGroupIdentifier(chatData.name, phone) ? chatData.name : null)
        ?? existingContact?.name
        ?? phone

      if (!avatarUrl && !resolvedName) return null

      const contactPayload = {
        phone,
        name: resolvedName,
        avatar_url: avatarUrl ?? null,
        support_account_id: supportAccountId,
      }

      const { error } = await admin
        .from('contacts')
        .upsert(
          {
            phone,
            name: resolvedName,
            support_account_id: supportAccountId,
            ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
          },
          { onConflict: 'support_account_id,phone', ignoreDuplicates: false }
        )

      if (error) {
        return null
      }

      updatedContacts.push(contactPayload)
      return phone
    }))

    synced.push(...syncedBatch.filter((phone): phone is string => Boolean(phone)))
  }

  return NextResponse.json({ updatedCount: synced.length, synced, contacts: updatedContacts })
}
