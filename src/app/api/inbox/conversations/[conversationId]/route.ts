import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseAgentInboxApi, resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { applyContactAliasesToConversation, readContactAliasMap } from '@/lib/inbox/contact-aliases'
import { hydrateConversationSettings } from '@/lib/inbox/conversation-settings'
import { isSupervisorOwnConversation } from '@/lib/inbox/supervisor-own-scope'
import {
  isAllowedForSelectedSupportAccount,
  isSharedSupportGroupName,
  normalizeSupportAccountId,
} from '@/lib/support-accounts'
import type { ConversationWithContact } from '@/types/inbox'

const CONVERSATION_SELECT = `
  id,
  status,
  squad_id,
  assigned_user_id,
  support_account_id,
  contact_id,
  last_inbound_at,
  last_outbound_at,
  unread_count,
  contact:contacts(id, name, phone, avatar_url),
  squad:squads(id, name),
  last_message:messages(body, created_at, direction, media_type, media_url, edited_at, edited_by, edit_count, deleted_at, deleted_by, deleted_scope)
`

type ContactRelation =
  | { id: string; name: string; phone: string; avatar_url: string | null }
  | { id: string; name: string; phone: string; avatar_url: string | null }[]
  | null

type SquadRelation =
  | { id: string; name: string }
  | { id: string; name: string }[]
  | null

type LastMessageRelation =
  | Array<{ body: string; created_at: string; direction: string }>
  | { body: string; created_at: string; direction: string }
  | null

function extractRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) {
    return null
  }

  return Array.isArray(value) ? (value[0] ?? null) : value
}

function normalizeConversation(
  conversation: {
    id: string
    status: string
    squad_id: string
    assigned_user_id?: string | null
    support_account_id?: string | null
    contact_id: string
    last_inbound_at: string | null
    last_outbound_at: string | null
    unread_count: number
    contact: ContactRelation
    squad: SquadRelation
    last_message: LastMessageRelation
  }
): ConversationWithContact {
  const lastMessage = conversation.last_message

  return {
    id: conversation.id,
    status: conversation.status,
    squad_id: conversation.squad_id,
    assigned_user_id: conversation.assigned_user_id ?? null,
    support_account_id: conversation.support_account_id ?? null,
    last_inbound_at: conversation.last_inbound_at,
    last_outbound_at: conversation.last_outbound_at,
    unread_count: conversation.unread_count,
    contact: extractRelation(conversation.contact),
    squad: extractRelation(conversation.squad),
    last_message: Array.isArray(lastMessage) ? lastMessage : lastMessage ? [lastMessage] : [],
  }
}

function extractConversationContactPhone(
  contact:
    | { id: string; name: string; phone: string; avatar_url: string | null }
    | { id: string; name: string; phone: string; avatar_url: string | null }[]
    | null
    | undefined
): string | null {
  if (!contact) {
    return null
  }

  if (Array.isArray(contact)) {
    return contact[0]?.phone ?? null
  }

  return contact.phone ?? null
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  if (!canUseAgentInboxApi(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { conversationId } = await params
  const { searchParams } = new URL(request.url)
  const scope = searchParams.get('scope') === 'OWN' ? 'OWN' : 'ALL'
  const supportAccountId = normalizeSupportAccountId(searchParams.get('supportAccountId'))
  const admin = createAdminClient()

  const { data: conversation, error } = await admin
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .eq('id', conversationId)
    .eq('status', 'open')
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const normalizedConversation = normalizeConversation(conversation)
  const isSharedSupportGroup = isSharedSupportGroupName(
    normalizedConversation.contact?.name
  )

  if (
    !isAllowedForSelectedSupportAccount(
      normalizedConversation.support_account_id,
      normalizedConversation.contact?.name,
      supportAccountId
    )
  ) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const hasAccess = isSharedSupportGroup || await userHasConversationAccess(
    admin,
    user.id,
    role,
    conversation,
    {
      userEmail: user.email,
      supervisorScope: scope,
    }
  )
  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (
    role === 'supervisor' &&
    scope === 'OWN' &&
    !isSharedSupportGroup &&
    !isSupervisorOwnConversation(extractConversationContactPhone(conversation.contact))
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const aliases = await readContactAliasMap(admin, user.id)
  return NextResponse.json(
    (
      await hydrateConversationSettings(admin, user.id, [
        applyContactAliasesToConversation(normalizedConversation, aliases),
      ])
    )[0]
  )
}
