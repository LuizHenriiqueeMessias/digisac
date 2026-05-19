import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAccessibleSquadIds } from '@/lib/auth/squad-access'
import { resolveAppRole } from '@/lib/auth/roles'
import { isOpaqueGroupIdentifier } from '@/lib/group-utils'
import {
  applyContactAliasesToConversation,
  readContactAliasMap,
  writeContactAliasForUser,
} from '@/lib/inbox/contact-aliases'
import {
  areEquivalentDirectContactPhones,
  buildDirectContactPhoneVariants,
  getPrivateContactDisplayName,
  normalizeDirectContactPhone,
} from '@/lib/inbox/private-contact'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
} from '@/lib/zapi/accounts'
import { getSupportAccountById, normalizeSupportAccountId } from '@/lib/support-accounts'
import type { ConversationWithContact } from '@/types/inbox'

type CreatePrivateConversationPayload = {
  contactName?: string
  phone?: string
  squadId?: string
  supportAccountId?: string
}

type ContactRow = {
  id: string
  name: string
  phone: string
  avatar_url: string | null
  default_squad_id: string | null
  support_account_id?: string | null
}

type SquadRow = {
  id: string
  name: string
}

type ExistingConversationRow = {
  id: string
  status: string
  squad_id: string
  created_at: string | null
  updated_at: string | null
  last_inbound_at: string | null
  last_outbound_at: string | null
  unread_count: number
  support_account_id?: string | null
}

type PrivateConversationLookupResponse = {
  found: boolean
  contact?: {
    id: string
    name: string
    phone: string
    avatar_url: string | null
  }
  previewContact?: {
    id: string
    name: string
    phone: string
    avatar_url: string | null
  }
  conversation?: ConversationWithContact | null
}

type ProfilePictureResponse = { link?: string | null }
type ChatResponse = { name?: string | null; profileThumbnail?: string | null }
type SupportAccountOption = { id: string; slug: string }

const DEFAULT_SUPPORT_ACCOUNT: SupportAccountOption = {
  id: DEFAULT_SUPPORT_ACCOUNT_ID,
  slug: DEFAULT_SUPPORT_ACCOUNT_SLUG,
}

function buildPhoneCandidates(phone: string): string[] {
  const digits = phone.replace(/\D/g, '')

  return Array.from(
    new Set([
      digits,
      `+${digits}`,
      `${digits}@c.us`,
      `${digits}@s.whatsapp.net`,
    ].filter(Boolean))
  )
}

async function fetchPreviewContact(
  phone: string,
  supportAccountSlug: string
): Promise<PrivateConversationLookupResponse['previewContact'] | null> {
  const zapiAccount = getZapiAccountConfig(supportAccountSlug)
  if (!zapiAccount) {
    return null
  }

  const baseUrl = getZapiBaseUrl(zapiAccount)
  const zapiHeaders = {
    ...getZapiHeaders(zapiAccount),
    ...(zapiAccount.token ? { 'z-api-token': zapiAccount.token } : {}),
  }

  const candidates = buildPhoneCandidates(phone)
  let resolvedAvatarUrl: string | null = null
  let resolvedName: string | null = null

  for (const candidate of candidates) {
    if (!resolvedAvatarUrl) {
      try {
        const profileResponse = await fetchZapiWithClientTokenFallback(
          `${baseUrl}/profile-picture?phone=${encodeURIComponent(candidate)}`,
          {
            headers: zapiHeaders,
            cache: 'no-store',
          }
        )

        if (profileResponse.ok) {
          const profileData = await profileResponse.json() as ProfilePictureResponse
          const link = profileData.link?.trim()
          if (link && link !== 'null') {
            resolvedAvatarUrl = link
          }
        }
      } catch {
        // Ignore preview lookup failures and keep fallback values.
      }
    }

    if (!resolvedName || !resolvedAvatarUrl) {
      try {
        const chatResponse = await fetchZapiWithClientTokenFallback(`${baseUrl}/chats/${encodeURIComponent(candidate)}`, {
          headers: zapiHeaders,
          cache: 'no-store',
        })

        if (chatResponse.ok) {
          const chatData = await chatResponse.json() as ChatResponse

          if (!resolvedName) {
            const candidateName = chatData.name?.trim()
            if (candidateName && !isOpaqueGroupIdentifier(candidateName, phone)) {
              resolvedName = candidateName
            }
          }

          if (!resolvedAvatarUrl) {
            const thumbnail = chatData.profileThumbnail?.trim()
            if (thumbnail && thumbnail !== 'null') {
              resolvedAvatarUrl = thumbnail
            }
          }
        }
      } catch {
        // Ignore preview lookup failures and keep fallback values.
      }
    }

    if (resolvedName && resolvedAvatarUrl) {
      break
    }
  }

  return {
    id: `preview:${phone}`,
    name: resolvedName || 'Novo contato',
    phone,
    avatar_url: resolvedAvatarUrl,
  }
}

function scoreExistingContact(contact: ContactRow, normalizedPhone: string, squadId: string): number {
  let score = 0

  if (areEquivalentDirectContactPhones(contact.phone, normalizedPhone)) score += 5
  if (contact.default_squad_id === squadId) score += 4
  if (contact.avatar_url) score += 1
  if (contact.name?.trim()) score += 1

  return score
}

function buildConversationPayload(
  conversation: ExistingConversationRow,
  contact: ContactRow,
  squad: SquadRow
): ConversationWithContact {
  return {
    id: conversation.id,
    status: conversation.status,
    squad_id: conversation.squad_id,
    created_at: conversation.created_at,
    updated_at: conversation.updated_at,
    last_inbound_at: conversation.last_inbound_at,
    last_outbound_at: conversation.last_outbound_at,
    unread_count: conversation.unread_count,
    contact: {
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      avatar_url: contact.avatar_url,
    },
    squad,
    last_message: [],
  }
}

async function getRequestContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { supabase, user: null, role: null, admin: null, accessibleSquadIds: null as string[] | null }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)
  const admin = createAdminClient()
  const accessibleSquadIds = await fetchAccessibleSquadIds(admin, user.id, role, {
    userEmail: user.email,
    supervisorScope: role === 'supervisor' ? 'OWN' : undefined,
  })

  return { supabase, user, role, admin, accessibleSquadIds }
}

async function resolveSupportAccountForSquad(
  admin: ReturnType<typeof createAdminClient>,
  squadId: string | null,
  requestedSupportAccountId?: string | null
): Promise<SupportAccountOption> {
  if (requestedSupportAccountId) {
    const supportAccount = getSupportAccountById(normalizeSupportAccountId(requestedSupportAccountId))
    return { id: supportAccount.id, slug: supportAccount.slug }
  }

  if (!squadId) {
    return DEFAULT_SUPPORT_ACCOUNT
  }

  try {
    const { data } = await admin
      .from('support_accounts')
      .select('id, slug')
      .eq('default_squad_id', squadId)
      .maybeSingle()

    return data?.id && data?.slug
      ? { id: data.id, slug: data.slug }
      : DEFAULT_SUPPORT_ACCOUNT
  } catch {
    return DEFAULT_SUPPORT_ACCOUNT
  }
}

async function findExistingPrivateContact(
  admin: ReturnType<typeof createAdminClient>,
  normalizedPhone: string,
  squadId: string | null,
  supportAccountId: string,
  accessibleSquadIds: string[] | null
): Promise<{ contact: ContactRow; conversation: ExistingConversationRow | null } | null> {
  const phoneVariants = buildDirectContactPhoneVariants(normalizedPhone)

  const existingContactsBaseQuery = admin
    .from('contacts')
    .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
    .in('phone', phoneVariants)

  const existingContactsScopedQuery =
    existingContactsBaseQuery &&
    typeof existingContactsBaseQuery === 'object' &&
    'eq' in existingContactsBaseQuery &&
    typeof existingContactsBaseQuery.eq === 'function'
      ? existingContactsBaseQuery.eq('support_account_id', supportAccountId)
      : existingContactsBaseQuery

  const existingContactsLimitedQuery =
    existingContactsScopedQuery &&
    typeof existingContactsScopedQuery === 'object' &&
    'limit' in existingContactsScopedQuery &&
    typeof existingContactsScopedQuery.limit === 'function'
      ? existingContactsScopedQuery.limit(10)
      : existingContactsScopedQuery

  const { data: existingContacts, error: existingContactsError } = await existingContactsLimitedQuery

  if (existingContactsError) {
    throw existingContactsError
  }

  const contacts = ((existingContacts ?? []) as ContactRow[])
    .sort(
      (left, right) =>
        scoreExistingContact(right, normalizedPhone, squadId ?? right.default_squad_id ?? '') -
        scoreExistingContact(left, normalizedPhone, squadId ?? left.default_squad_id ?? '')
    )

  const contact = contacts[0] ?? null

  if (!contact) {
    return null
  }

  let conversationQuery = admin
    .from('conversations')
    .select('id, status, squad_id, support_account_id, created_at, updated_at, last_inbound_at, last_outbound_at, unread_count')
    .eq('contact_id', contact.id)
    .eq('support_account_id', supportAccountId)
    .eq('status', 'open')

  if (accessibleSquadIds !== null) {
    if (accessibleSquadIds.length === 0) {
      return { contact, conversation: null }
    }

    conversationQuery = conversationQuery.in('squad_id', accessibleSquadIds)
  }

  const { data: existingConversations, error: existingConversationError } = await conversationQuery
    .order('updated_at', { ascending: false })
    .limit(10)

  if (existingConversationError) {
    throw existingConversationError
  }

  const conversations = (existingConversations ?? []) as ExistingConversationRow[]
  const conversation =
    (squadId
      ? conversations.find((item) => item.squad_id === squadId)
      : null) ??
    conversations[0] ??
    null

  return { contact, conversation }
}

export async function GET(request: Request) {
  const { user, admin, accessibleSquadIds } = await getRequestContext()

  if (!user || !admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const normalizedPhone = normalizeDirectContactPhone(searchParams.get('phone'))
  const squadId = searchParams.get('squadId')?.trim() || null
  const supportAccountId = searchParams.has('supportAccountId')
    ? normalizeSupportAccountId(searchParams.get('supportAccountId'))
    : null

  if (!normalizedPhone) {
    return NextResponse.json({ found: false } satisfies PrivateConversationLookupResponse)
  }

  if (squadId && accessibleSquadIds !== null && !accessibleSquadIds.includes(squadId)) {
    return NextResponse.json({ error: 'Voce nao pode acessar esse squad.' }, { status: 403 })
  }

  const supportAccount = await resolveSupportAccountForSquad(admin, squadId, supportAccountId)
  const existing = await findExistingPrivateContact(
    admin,
    normalizedPhone,
    squadId,
    supportAccount.id,
    accessibleSquadIds
  )

  if (!existing) {
    const previewContact = await fetchPreviewContact(normalizedPhone, supportAccount.slug)
    return NextResponse.json({
      found: false,
      ...(previewContact ? { previewContact } : {}),
    } satisfies PrivateConversationLookupResponse)
  }

  const aliases = await readContactAliasMap(admin, user.id)
  const response: PrivateConversationLookupResponse = {
    found: true,
    contact: {
      id: existing.contact.id,
      name: aliases[existing.contact.id] ?? existing.contact.name,
      phone: existing.contact.phone,
      avatar_url: existing.contact.avatar_url,
    },
    conversation: null,
  }

  if (!existing.conversation) {
    return NextResponse.json(response)
  }

  const { data: squad, error: squadError } = await admin
    .from('squads')
    .select('id, name')
    .eq('id', existing.conversation.squad_id)
    .maybeSingle()

  if (squadError || !squad) {
    return NextResponse.json(response)
  }

  response.conversation = applyContactAliasesToConversation(
    buildConversationPayload(existing.conversation, existing.contact, squad as SquadRow),
    aliases
  )

  return NextResponse.json(response)
}

export async function POST(request: Request) {
  const { supabase, user, role, admin, accessibleSquadIds } = await getRequestContext()

  if (!user || !supabase || !admin || !role) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const payload = (await request.json().catch(() => null)) as CreatePrivateConversationPayload | null
  const normalizedPhone = normalizeDirectContactPhone(payload?.phone)
  const squadId = payload?.squadId?.trim() ?? ''
  const supportAccountId = payload?.supportAccountId
    ? normalizeSupportAccountId(payload.supportAccountId)
    : null
  const requestedAliasName = payload?.contactName?.trim() ?? ''

  if (!normalizedPhone) {
    return NextResponse.json({ error: 'Informe um numero valido.' }, { status: 400 })
  }

  if (!squadId) {
    return NextResponse.json({ error: 'Selecione um squad.' }, { status: 400 })
  }

  if (accessibleSquadIds !== null && !accessibleSquadIds.includes(squadId)) {
    return NextResponse.json({ error: 'Voce nao pode abrir conversas nesse squad.' }, { status: 403 })
  }

  const { data: squad, error: squadError } = await admin
    .from('squads')
    .select('id, name')
    .eq('id', squadId)
    .maybeSingle()

  if (squadError) {
    return NextResponse.json({ error: squadError.message }, { status: 500 })
  }

  if (!squad) {
    return NextResponse.json({ error: 'Squad nao encontrado.' }, { status: 404 })
  }

  const globalContactName = getPrivateContactDisplayName('', normalizedPhone)
  const supportAccount = await resolveSupportAccountForSquad(admin, squadId, supportAccountId)

  let createdContact = false
  let contact = (await findExistingPrivateContact(
    admin,
    normalizedPhone,
    squadId,
    supportAccount.id,
    accessibleSquadIds
  ))?.contact ?? null

  if (!contact) {
    const { data: created, error: createContactError } = await admin
      .from('contacts')
      .insert({
        phone: normalizedPhone,
        name: globalContactName,
        avatar_url: null,
        default_squad_id: squadId,
        support_account_id: supportAccount.id,
      })
      .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
      .single()

    if (createContactError || !created) {
      return NextResponse.json(
        { error: createContactError?.message ?? 'Nao foi possivel criar o contato.' },
        { status: 500 }
      )
    }

    contact = created as ContactRow
    createdContact = true
  } else {
    const updates: Partial<ContactRow> = {}

    if (!contact.name?.trim() && globalContactName) {
      updates.name = globalContactName
    }

    if (!contact.default_squad_id) {
      updates.default_squad_id = squadId
    }

    if (Object.keys(updates).length > 0) {
      const { data: updated, error: updateContactError } = await admin
        .from('contacts')
        .update(updates)
        .eq('id', contact.id)
        .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
        .single()

      if (updateContactError || !updated) {
        return NextResponse.json(
          { error: updateContactError?.message ?? 'Nao foi possivel atualizar o contato.' },
          { status: 500 }
        )
      }

      contact = updated as ContactRow
    }
  }

  if (requestedAliasName) {
    await writeContactAliasForUser(admin, user.id, contact.id, requestedAliasName)
  }

  const { data: existingConversations, error: existingConversationError } = await admin
    .from('conversations')
    .select('id, status, squad_id, support_account_id, created_at, updated_at, last_inbound_at, last_outbound_at, unread_count')
    .eq('contact_id', contact.id)
    .eq('squad_id', squadId)
    .eq('support_account_id', supportAccount.id)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(1)

  if (existingConversationError) {
    return NextResponse.json({ error: existingConversationError.message }, { status: 500 })
  }

  const existingConversation = (existingConversations?.[0] ?? null) as ExistingConversationRow | null
  if (existingConversation) {
    const aliases = await readContactAliasMap(admin, user.id)
    return NextResponse.json(
      {
        created: false,
        createdContact,
        conversation: applyContactAliasesToConversation(
          buildConversationPayload(existingConversation, contact, squad as SquadRow),
          aliases
        ),
      },
      { status: 200 }
    )
  }

  const { data: createdConversation, error: createConversationError } = await admin
    .from('conversations')
    .insert({
      contact_id: contact.id,
      squad_id: squadId,
      support_account_id: supportAccount.id,
      status: 'open',
    })
    .select('id, status, squad_id, support_account_id, created_at, updated_at, last_inbound_at, last_outbound_at, unread_count')
    .single()

  if (createConversationError || !createdConversation) {
    return NextResponse.json(
      { error: createConversationError?.message ?? 'Nao foi possivel abrir a conversa privada.' },
      { status: 500 }
    )
  }

  const aliases = await readContactAliasMap(admin, user.id)
  return NextResponse.json(
    {
      created: true,
      createdContact,
      conversation: applyContactAliasesToConversation(
        buildConversationPayload(
          createdConversation as ExistingConversationRow,
          contact,
          squad as SquadRow
        ),
        aliases
      ),
    },
    { status: 201 }
  )
}
