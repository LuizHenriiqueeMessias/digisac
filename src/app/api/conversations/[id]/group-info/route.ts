import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import {
  getGroupDisplayName,
  getSafeAvatarUrl,
  isGroupPhone,
  isOpaqueGroupIdentifier,
  normalizeGroupPhone,
} from '@/lib/group-utils'
import {
  fetchZapiWithClientTokenFallback,
  getSupportAccountSlugFromRelation,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type SupportAccountRelation,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'

type ContactRelation =
  | {
      phone: string
      name: string | null
      avatar_url: string | null
    }
  | Array<{
      phone: string
      name: string | null
      avatar_url: string | null
    }>

type GroupParticipant = {
  phone?: string | null
  lid?: string | null
  isAdmin?: boolean
  isSuperAdmin?: boolean
}

type GroupMetadataResponse = {
  phone?: string | null
  description?: string | null
  owner?: string | null
  subjectOwner?: string | null
  subject?: string | null
  name?: string | null
  creation?: number | null
  invitationLink?: string | null
  adminOnlyMessage?: boolean
  adminOnlySettings?: boolean
  requireAdminApproval?: boolean
  isGroupAnnouncement?: boolean
  adminOnlyAddMember?: boolean
  participants?: GroupParticipant[]
}

type GroupChatResponse = {
  isGroup?: boolean
  name?: string | null
  profileThumbnail?: string | null
}

function getHeaders(zapiAccount: ZapiAccountConfig): Record<string, string> {
  return {
    ...getZapiHeaders(zapiAccount),
    ...(zapiAccount.token ? { 'z-api-token': zapiAccount.token } : {}),
  }
}

function resolveDisplayGroupName(
  phone: string,
  storedName: string | null | undefined,
  metadataName: string | null | undefined,
  chatName: string | null | undefined
): string {
  const preferredName = [chatName, metadataName, storedName].find((value) => {
    const trimmed = value?.trim()
    return trimmed && !isOpaqueGroupIdentifier(trimmed, phone)
  })

  return getGroupDisplayName(preferredName, phone)
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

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
    .select('squad_id, contact_id, assigned_user_id, support_account_id, support_account:support_accounts(slug, name), contact:contacts(phone, name, avatar_url)')
    .eq('id', conversationId)
    .single()

  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  if (!(await userHasConversationAccess(admin, user.id, role, conversation))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const contact = conversation.contact as ContactRelation
  const contactRecord = Array.isArray(contact) ? contact[0] : contact
  const rawPhone = contactRecord?.phone?.trim() ?? ''

  if (!isGroupPhone(rawPhone)) {
    return NextResponse.json({ error: 'Conversation is not a group' }, { status: 400 })
  }

  const groupPhone = normalizeGroupPhone(rawPhone)
  const supportAccountSlug = getSupportAccountSlugFromRelation(
    conversation.support_account as SupportAccountRelation
  )
  const zapiAccount = getZapiAccountConfig(supportAccountSlug)
  const zapiBaseUrl = zapiAccount ? getZapiBaseUrl(zapiAccount) : null

  let metadata: GroupMetadataResponse | null = null
  let groupChat: GroupChatResponse | null = null

  if (zapiBaseUrl && zapiAccount) {
    const [metadataResponse, chatResponse] = await Promise.all([
      fetchZapiWithClientTokenFallback(`${zapiBaseUrl}/group-metadata/${encodeURIComponent(groupPhone)}`, {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      }).catch(() => null),
      fetchZapiWithClientTokenFallback(`${zapiBaseUrl}/chats/${encodeURIComponent(groupPhone)}`, {
        headers: getHeaders(zapiAccount),
        cache: 'no-store',
      }).catch(() => null),
    ])

    metadata = metadataResponse?.ok
      ? (await metadataResponse.json().catch(() => null) as GroupMetadataResponse | null)
      : null
    groupChat = chatResponse?.ok
      ? (await chatResponse.json().catch(() => null) as GroupChatResponse | null)
      : null
  }

  const ownerPhone = metadata?.subjectOwner?.trim() || metadata?.owner?.trim() || null
  let ownerName: string | null = null

  if (ownerPhone) {
    const { data: ownerContact } = await admin
      .from('contacts')
      .select('name')
      .in('phone', [ownerPhone, `${ownerPhone}@s.whatsapp.net`, `${ownerPhone}@c.us`])
      .eq('support_account_id', conversation.support_account_id)
      .limit(1)
      .maybeSingle()

    ownerName = ownerContact?.name?.trim() || null
  }

  const participants = metadata?.participants ?? []
  const adminCount = participants.filter(
    (participant) => participant.isAdmin || participant.isSuperAdmin
  ).length

  return NextResponse.json({
    phone: groupPhone,
    name: resolveDisplayGroupName(
      groupPhone,
      contactRecord?.name,
      metadata?.subject ?? metadata?.name ?? null,
      groupChat?.name ?? null
    ),
    avatarUrl: getSafeAvatarUrl(groupChat?.profileThumbnail ?? contactRecord?.avatar_url ?? null),
    description: metadata?.description?.trim() || null,
    invitationLink: metadata?.invitationLink?.trim() || null,
    createdAt:
      typeof metadata?.creation === 'number' && Number.isFinite(metadata.creation)
        ? new Date(metadata.creation).toISOString()
        : null,
    owner: ownerPhone
      ? {
          phone: ownerPhone,
          name: ownerName,
        }
      : null,
    participantCount: participants.length || null,
    adminCount: adminCount || null,
    settings: {
      announcementsOnly: Boolean(metadata?.isGroupAnnouncement || metadata?.adminOnlyMessage),
      adminOnlySettings: Boolean(metadata?.adminOnlySettings),
      requireAdminApproval: Boolean(metadata?.requireAdminApproval),
      adminOnlyAddMember: Boolean(metadata?.adminOnlyAddMember),
    },
  })
}
