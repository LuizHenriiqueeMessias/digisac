import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import {
  buildGroupSenderProfileKey,
  getSafeAvatarUrl,
  isOpaqueGroupIdentifier,
  normalizeGroupPhone,
} from '@/lib/group-utils'
import {
  attachObservedSenderAliases,
  buildAvatarCoverageKeys,
  buildSyntheticSenderCoverage,
  buildSyntheticSenderProfiles,
  getAvatarNameMatchScore,
  mergeSenderProfiles,
  normalizeAvatarNameKey,
  type GroupAvatarSenderProfile,
  type SavedGroupSenderContact,
} from '@/lib/inbox/group-avatar-resolution'
import {
  fetchZapiWithClientTokenFallback,
  getSupportAccountSlugFromRelation,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type SupportAccountRelation,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'

type ZApiParticipant = { phone: string; isAdmin: boolean; name?: string; short?: string; lid?: string | null }
type ZApiContact = { phone: string; name?: string | null; vname?: string | null; short?: string | null }
type ZApiChat = { name?: string | null; profileThumbnail?: string | null }
type ContactRelation = { phone: string } | { phone: string }[] | null
type SavedContact = SavedGroupSenderContact
type CachedProfilePicture = { value: string | null; ts: number }
type CachedChatProfile = { value: { name: string | null; avatarUrl: string | null } | null; ts: number }
type SenderProfile = GroupAvatarSenderProfile

function isSenderProfile(value: SenderProfile | null): value is SenderProfile {
  return Boolean(value)
}

const zapiContactsCache = new Map<string, { map: Map<string, string>; ts: number }>()
const profilePictureCache = new Map<string, CachedProfilePicture>()
const chatProfileCache = new Map<string, CachedChatProfile>()
const CACHE_TTL = 5 * 60 * 1000
const NULL_CACHE_TTL = 15 * 1000
const OBSERVED_SENDER_MESSAGE_SCAN_LIMIT = 80
const OBSERVED_SENDER_NAME_LIMIT = 40
const OBSERVED_SENDER_PROFILE_LOOKUP_LIMIT = 12

function normalizeContactLookupKey(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@c\.us$/i, '')
    .replace(/@lid$/i, '')
}

function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.startsWith('55') && digits.length >= 12) {
    const ddd = digits.slice(2, 4)
    const rest = digits.slice(4)
    const mid = rest.length > 8 ? rest.slice(0, rest.length - 4) : rest.slice(0, -4)
    const end = rest.slice(-4)
    return `+55 (${ddd}) ${mid}-${end}`
  }
  return `+${digits}`
}

async function fetchZapiContactNames(
  zapiBase: string,
  zapiAccount: ZapiAccountConfig
): Promise<Map<string, string>> {
  const now = Date.now()
  const cached = zapiContactsCache.get(zapiBase)
  if (cached && now - cached.ts < CACHE_TTL) {
    return cached.map
  }

  const headers: Record<string, string> = {
    ...getZapiHeaders(zapiAccount),
  }

  const nameMap = new Map<string, string>()
  let page = 0

  while (true) {
    try {
      const res = await fetchZapiWithClientTokenFallback(
        `${zapiBase}/contacts?page=${page}&pageSize=100`,
        { headers }
      )
      if (!res.ok) break

      const contacts = await res.json() as ZApiContact[]
      if (!Array.isArray(contacts) || contacts.length === 0) break

      for (const contact of contacts) {
        if (!contact.phone) continue
        const name = (contact.name || contact.vname || contact.short || '').trim()
        if (name) nameMap.set(contact.phone, name)
      }

      if (contacts.length < 100) break
      page++
    } catch {
      break
    }
  }

  zapiContactsCache.set(zapiBase, { map: nameMap, ts: now })
  return nameMap
}

function getHeaders(zapiAccount: ZapiAccountConfig): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...getZapiHeaders(zapiAccount),
    ...(zapiAccount.token ? { 'z-api-token': zapiAccount.token } : {}),
  }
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

function buildLidCandidates(lid: string | null | undefined): string[] {
  const trimmed = lid?.trim()
  if (!trimmed) return []

  const normalized = trimmed.toLowerCase().endsWith('@lid') ? trimmed : `${trimmed}@lid`
  return [normalized, normalized.replace(/@lid$/i, '')]
}

async function fetchProfilePicture(
  zapiBase: string,
  zapiAccount: ZapiAccountConfig,
  phone: string,
  lid?: string | null
): Promise<string | null> {
  const now = Date.now()
  const cacheKey = lid?.trim()
    ? `${zapiAccount.slug}:${phone}::${lid.trim()}`
    : `${zapiAccount.slug}:${phone}`
  const cached = profilePictureCache.get(cacheKey)

  if (cached && now - cached.ts < (cached.value ? CACHE_TTL : NULL_CACHE_TTL)) {
    return cached.value
  }

  for (const candidate of [...buildPhoneCandidates(phone), ...buildLidCandidates(lid)]) {
    try {
      const res = await fetchZapiWithClientTokenFallback(
        `${zapiBase}/profile-picture?phone=${encodeURIComponent(candidate)}`,
        {
          headers: getHeaders(zapiAccount),
          cache: 'no-store',
        }
      )
      if (!res.ok) {
        continue
      }

      const json = await res.json() as { link?: string | null }
      const avatarUrl = getSafeAvatarUrl(json.link)
      if (avatarUrl) {
        profilePictureCache.set(cacheKey, { value: avatarUrl, ts: now })
        return avatarUrl
      }
    } catch {
      continue
    }
  }

  profilePictureCache.set(cacheKey, { value: null, ts: now })
  return null
}

async function fetchChatProfile(
  zapiBase: string,
  zapiAccount: ZapiAccountConfig,
  phone: string
): Promise<{ name: string | null; avatarUrl: string | null } | null> {
  const now = Date.now()
  const cacheKey = `${zapiAccount.slug}:${phone}`
  const cached = chatProfileCache.get(cacheKey)

  if (cached && now - cached.ts < (cached.value ? CACHE_TTL : NULL_CACHE_TTL)) {
    return cached.value
  }

  for (const candidate of buildPhoneCandidates(phone)) {
    try {
      const res = await fetchZapiWithClientTokenFallback(
        `${zapiBase}/chats/${encodeURIComponent(candidate)}`,
        {
          headers: getHeaders(zapiAccount),
          cache: 'no-store',
        }
      )
      if (!res.ok) continue

      const json = await res.json() as ZApiChat
      const value = {
        name: json.name?.trim() ?? null,
        avatarUrl: getSafeAvatarUrl(json.profileThumbnail),
      }
      chatProfileCache.set(cacheKey, { value, ts: now })
      return value
    } catch {
      continue
    }
  }

  chatProfileCache.set(cacheKey, { value: null, ts: now })
  return null
}

async function buildParticipantsFromObservedSenders(
  zapiBase: string,
  zapiAccount: ZapiAccountConfig,
  observedSenderNames: string[],
  zapiNames: Map<string, string>
): Promise<Array<{
  phone: string
  name: string
  avatarUrl: string | null
  aliases: string[]
}>> {
  const participants = await Promise.all(
    observedSenderNames.map(async (senderName) => {
      let bestMatch: { phone: string; name: string } | null = null
      let bestScore = 0

      for (const [phone, contactName] of zapiNames.entries()) {
        const score = getAvatarNameMatchScore(senderName, contactName)
        if (score > bestScore) {
          bestScore = score
          bestMatch = { phone, name: contactName }
        }
      }

      if (!bestMatch || bestScore < 40) {
        return {
          phone: senderName,
          name: senderName,
          avatarUrl: null,
          aliases: [senderName],
        }
      }

      const [profilePicture, chatProfile] = await Promise.all([
        fetchProfilePicture(zapiBase, zapiAccount, bestMatch.phone),
        fetchChatProfile(zapiBase, zapiAccount, bestMatch.phone),
      ])

      const resolvedName =
        chatProfile?.name && !isOpaqueGroupIdentifier(chatProfile.name, bestMatch.phone)
          ? chatProfile.name
          : bestMatch.name

      return {
        phone: bestMatch.phone,
        name: resolvedName,
        avatarUrl: profilePicture ?? chatProfile?.avatarUrl ?? null,
        aliases: Array.from(
          new Set(
            [
              senderName,
              bestMatch.name,
              resolvedName,
              bestMatch.phone,
              `${bestMatch.phone}@s.whatsapp.net`,
              `${bestMatch.phone}@c.us`,
            ].filter((value): value is string => Boolean(value?.trim()))
          )
        ),
      }
    })
  )

  return participants
}

async function buildObservedSenderProfiles(
  zapiBase: string,
  zapiAccount: ZapiAccountConfig,
  groupPhone: string,
  observedSenderNames: string[],
  zapiNames: Map<string, string>,
  syntheticContactsByKey: Map<string, SavedContact>
): Promise<SenderProfile[]> {
  if (observedSenderNames.length === 0) {
    return []
  }

  const fallbackParticipants = await buildParticipantsFromObservedSenders(
    zapiBase,
    zapiAccount,
    observedSenderNames,
    zapiNames
  )

  const senderProfiles = observedSenderNames.map((senderName, index): SenderProfile | null => {
    const syntheticKey = buildGroupSenderProfileKey(groupPhone, senderName)
    const syntheticContact = syntheticKey ? syntheticContactsByKey.get(syntheticKey) ?? null : null
    const fallbackParticipant = fallbackParticipants[index]

    const avatarUrl =
      syntheticContact?.avatar_url?.trim()
      ?? fallbackParticipant?.avatarUrl
      ?? null

    if (!avatarUrl) {
      return null
    }

    return {
      name: senderName,
      avatarUrl,
      aliases: Array.from(
        new Set(
          [
            senderName,
            syntheticContact?.name ?? null,
            fallbackParticipant?.name ?? null,
            ...(fallbackParticipant?.aliases ?? []),
          ].filter((value): value is string => Boolean(value?.trim()))
        )
      ),
    }
  })

  return senderProfiles.filter(isSenderProfile)
}

function persistSyntheticSenderProfiles(
  admin: ReturnType<typeof createAdminClient>,
  groupPhone: string,
  senderProfiles: SenderProfile[],
  supportAccountId: string | null | undefined
): void {
  if (!supportAccountId || senderProfiles.length === 0) {
    return
  }

  const payload = senderProfiles.flatMap((profile) => {
    const syntheticKey = buildGroupSenderProfileKey(groupPhone, profile.name)
    const avatarUrl = getSafeAvatarUrl(profile.avatarUrl)
    const normalizedName = profile.name.trim()

    if (!syntheticKey || !normalizedName || !avatarUrl) {
      return []
    }

    return [{
      phone: syntheticKey,
      name: normalizedName,
      avatar_url: avatarUrl,
      support_account_id: supportAccountId,
    }]
  })

  if (payload.length === 0) {
    return
  }

  void admin
    .from('contacts')
    .upsert(payload, { onConflict: 'support_account_id,phone', ignoreDuplicates: false })
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id: conversationId } = await params
  const admin = createAdminClient()

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)

  const { data: conversation } = await admin
    .from('conversations')
    .select('squad_id, contact_id, assigned_user_id, support_account_id, support_account:support_accounts(slug, name), contact:contacts(phone)')
    .eq('id', conversationId)
    .single()

  if (!conversation) return NextResponse.json({ participants: [] })
  if (!(await userHasConversationAccess(admin, user.id, role, conversation))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const contact = conversation.contact as ContactRelation
  const rawPhone = Array.isArray(contact) ? contact[0]?.phone : contact?.phone
  if (!rawPhone) return NextResponse.json({ participants: [] })

  const groupPhone = normalizeGroupPhone(rawPhone)
  if (!groupPhone.endsWith('-group')) return NextResponse.json({ participants: [] })

  const supportAccountSlug = getSupportAccountSlugFromRelation(
    conversation.support_account as SupportAccountRelation
  )
  const zapiAccount = getZapiAccountConfig(supportAccountSlug)

  if (!zapiAccount) {
    return NextResponse.json({ participants: [] })
  }

  const zapiBase = getZapiBaseUrl(zapiAccount)

  try {
    const [metaRes, senderNamesResult] = await Promise.all([
      fetchZapiWithClientTokenFallback(`${zapiBase}/group-metadata/${encodeURIComponent(groupPhone)}`, {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      }),
      admin
        .from('messages')
        .select('sender_name')
        .eq('conversation_id', conversationId)
        .eq('direction', 'inbound')
        .not('sender_name', 'is', null)
        .order('created_at', { ascending: false })
        .limit(OBSERVED_SENDER_MESSAGE_SCAN_LIMIT),
    ])

    const observedSenderNames = Array.from(new Set(
      (senderNamesResult.data ?? [])
        .map((row) => (row.sender_name as string | null)?.trim())
        .filter((name): name is string => Boolean(name))
    )).slice(0, OBSERVED_SENDER_NAME_LIMIT)
    const syntheticSenderKeys = observedSenderNames
      .map((senderName) => buildGroupSenderProfileKey(groupPhone, senderName))
      .filter((value): value is string => Boolean(value))

    const syntheticSenderContactsResult = syntheticSenderKeys.length > 0
      ? await admin
          .from('contacts')
          .select('phone, name, avatar_url')
          .in('phone', syntheticSenderKeys)
          .eq('support_account_id', conversation.support_account_id)
      : { data: [] as SavedContact[] }

    const syntheticContactsByKey = new Map<string, SavedContact>(
      ((syntheticSenderContactsResult.data ?? []) as SavedContact[]).map((savedContact) => [
        savedContact.phone,
        savedContact,
      ])
    )
    const sendersWithSyntheticProfiles = buildSyntheticSenderCoverage(
      groupPhone,
      observedSenderNames,
      syntheticContactsByKey
    )

    if (!metaRes.ok) {
      const zapiNames = await fetchZapiContactNames(zapiBase, zapiAccount)
      const fallbackParticipants = await buildParticipantsFromObservedSenders(
        zapiBase,
        zapiAccount,
        observedSenderNames,
        zapiNames
      )
      const exactSenderProfiles = buildSyntheticSenderProfiles(
        groupPhone,
        observedSenderNames,
        syntheticContactsByKey
      )
      const exactSenderCoverage = new Set(
        exactSenderProfiles.map((profile) => normalizeAvatarNameKey(profile.name))
      )
      const senderProfiles = mergeSenderProfiles(
        exactSenderProfiles,
        await buildObservedSenderProfiles(
          zapiBase,
          zapiAccount,
          groupPhone,
          observedSenderNames.filter((senderName) => {
            const normalizedSender = normalizeAvatarNameKey(senderName)
            return (
              normalizedSender &&
              !exactSenderCoverage.has(normalizedSender) &&
              !sendersWithSyntheticProfiles.has(normalizedSender)
            )
          }).slice(0, OBSERVED_SENDER_PROFILE_LOOKUP_LIMIT),
          zapiNames,
          syntheticContactsByKey
        )
      )
      persistSyntheticSenderProfiles(
        admin,
        groupPhone,
        senderProfiles,
        conversation.support_account_id
      )

      return NextResponse.json({ participants: fallbackParticipants, senderProfiles })
    }

    const data = await metaRes.json() as {
      participants?: ZApiParticipant[]
      name?: string | null
    }
    const zapiParticipants = data.participants ?? []

    if (zapiParticipants.length === 0) {
      const zapiNames = await fetchZapiContactNames(zapiBase, zapiAccount)
      const fallbackParticipants = await buildParticipantsFromObservedSenders(
        zapiBase,
        zapiAccount,
        observedSenderNames,
        zapiNames
      )
      const exactSenderProfiles = buildSyntheticSenderProfiles(
        groupPhone,
        observedSenderNames,
        syntheticContactsByKey
      )
      const exactSenderCoverage = new Set(
        exactSenderProfiles.map((profile) => normalizeAvatarNameKey(profile.name))
      )
      const senderProfiles = mergeSenderProfiles(
        exactSenderProfiles,
        await buildObservedSenderProfiles(
          zapiBase,
          zapiAccount,
          groupPhone,
          observedSenderNames.filter((senderName) => {
            const normalizedSender = normalizeAvatarNameKey(senderName)
            return (
              normalizedSender &&
              !exactSenderCoverage.has(normalizedSender) &&
              !sendersWithSyntheticProfiles.has(normalizedSender)
            )
          }).slice(0, OBSERVED_SENDER_PROFILE_LOOKUP_LIMIT),
          zapiNames,
          syntheticContactsByKey
        )
      )
      persistSyntheticSenderProfiles(
        admin,
        groupPhone,
        senderProfiles,
        conversation.support_account_id
      )

      return NextResponse.json({ participants: fallbackParticipants, senderProfiles })
    }

    const phones = zapiParticipants.map((participant) => participant.phone)
    const lids = zapiParticipants
      .map((participant) => participant.lid?.trim())
      .filter((value): value is string => Boolean(value))
    const phonesWithSuffix = phones.map((phone) => `${phone}@s.whatsapp.net`)
    const phonesWithCUs = phones.map((phone) => `${phone}@c.us`)
    const bareLids = lids.map((lid) => lid.replace(/@lid$/i, ''))
    const { data: savedContacts } = await admin
      .from('contacts')
      .select('phone, name, avatar_url')
      .in('phone', [...phones, ...phonesWithSuffix, ...phonesWithCUs, ...lids, ...bareLids])
      .eq('support_account_id', conversation.support_account_id)

    const dbContactByPhone = new Map<string, SavedContact>()
    for (const savedContact of (savedContacts ?? []) as SavedContact[]) {
      const strippedPhone = normalizeContactLookupKey(savedContact.phone)
      const existing = dbContactByPhone.get(strippedPhone)

      dbContactByPhone.set(strippedPhone, {
        phone: strippedPhone,
        name: savedContact.name?.trim() || existing?.name || null,
        avatar_url: savedContact.avatar_url?.trim() || existing?.avatar_url || null,
      })
    }

    const unresolvedParticipants = zapiParticipants.filter((participant) => {
      const dbContact =
        dbContactByPhone.get(normalizeContactLookupKey(participant.phone))
        ?? dbContactByPhone.get(normalizeContactLookupKey(participant.lid))
        ?? null
      const resolvedDbName = dbContact?.name ?? null
      const metadataName =
        participant.name && participant.name !== participant.phone ? participant.name : null
      const shortName =
        participant.short && participant.short !== participant.phone ? participant.short : null

      return (
        !resolvedDbName ||
        isOpaqueGroupIdentifier(resolvedDbName, participant.phone)
      ) && !metadataName && !shortName
    })

    const zapiNames = unresolvedParticipants.length > 0
      ? await fetchZapiContactNames(zapiBase, zapiAccount)
      : new Map<string, string>()

    const participants = zapiParticipants.map((participant) => {
      const dbContact =
        dbContactByPhone.get(normalizeContactLookupKey(participant.phone))
        ?? dbContactByPhone.get(normalizeContactLookupKey(participant.lid))
        ?? null
      const resolvedDbName = dbContact?.name ?? null
      const resolvedZapiName = zapiNames.get(participant.phone) ?? null
      const metadataName =
        participant.name && participant.name !== participant.phone ? participant.name : null
      const shortName =
        participant.short && participant.short !== participant.phone ? participant.short : null
      const existingAvatarUrl = dbContact?.avatar_url?.trim() || null
      const formattedPhone = formatPhone(participant.phone)
      const resolvedName =
        resolvedDbName
        ?? resolvedZapiName
        ?? metadataName
        ?? shortName
        ?? formattedPhone

      if (
        (!resolvedDbName || isOpaqueGroupIdentifier(resolvedDbName, participant.phone)) &&
        resolvedName &&
        resolvedName !== formattedPhone
      ) {
        void admin
          .from('contacts')
          .upsert(
            {
              phone: participant.phone,
              name: resolvedName,
              support_account_id: conversation.support_account_id,
              ...(existingAvatarUrl ? { avatar_url: existingAvatarUrl } : {}),
            },
            { onConflict: 'support_account_id,phone', ignoreDuplicates: false }
          )
      }

      const aliases = Array.from(new Set([
        resolvedDbName,
        resolvedZapiName,
        metadataName,
        shortName,
        formattedPhone,
        participant.phone,
        `${participant.phone}@s.whatsapp.net`,
        `${participant.phone}@c.us`,
        participant.lid?.trim() ?? null,
        participant.lid?.replace(/@lid$/i, '').trim() ?? null,
      ].filter((value): value is string => Boolean(value?.trim()))))

      return {
        phone: participant.phone,
        lid: participant.lid?.trim() ?? null,
        name: resolvedName,
        avatarUrl: existingAvatarUrl,
        aliases,
      }
    })

    const participantsWithSenderAliases = attachObservedSenderAliases(participants, observedSenderNames)
    const senderNamesWithAvatarCoverage = buildAvatarCoverageKeys(participantsWithSenderAliases)
    const exactSenderProfiles = buildSyntheticSenderProfiles(
      groupPhone,
      observedSenderNames,
      syntheticContactsByKey
    )
    const exactSenderCoverage = new Set(
      exactSenderProfiles.map((profile) => normalizeAvatarNameKey(profile.name))
    )
    const senderNamesNeedingProfiles = observedSenderNames.filter((senderName) => {
      const normalizedSender = normalizeAvatarNameKey(senderName)
      return (
        normalizedSender &&
        !senderNamesWithAvatarCoverage.has(normalizedSender) &&
        !exactSenderCoverage.has(normalizedSender) &&
        !sendersWithSyntheticProfiles.has(normalizedSender)
      )
    }).slice(0, OBSERVED_SENDER_PROFILE_LOOKUP_LIMIT)
    const zapiNamesForSenderProfiles =
      senderNamesNeedingProfiles.length > 0 && zapiNames.size === 0
        ? await fetchZapiContactNames(zapiBase, zapiAccount)
        : zapiNames
    const senderProfiles = mergeSenderProfiles(
      exactSenderProfiles,
      await buildObservedSenderProfiles(
        zapiBase,
        zapiAccount,
        groupPhone,
        senderNamesNeedingProfiles,
        zapiNamesForSenderProfiles,
        syntheticContactsByKey
      )
    )
    persistSyntheticSenderProfiles(
      admin,
      groupPhone,
      senderProfiles,
      conversation.support_account_id
    )

    return NextResponse.json({ participants: participantsWithSenderAliases, senderProfiles })
  } catch {
    return NextResponse.json({ participants: [] })
  }
}
