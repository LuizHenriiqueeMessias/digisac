import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { getPrivateContactDisplayName } from '@/lib/inbox/private-contact'
import { writeContactAliasForUser } from '@/lib/inbox/contact-aliases'
import { isGroupPhone } from '@/lib/group-utils'

type ContactRelation =
  | { id: string; name: string; phone: string; avatar_url: string | null }
  | { id: string; name: string; phone: string; avatar_url: string | null }[]
  | null

function extractContact(contact: ContactRelation) {
  if (!contact) {
    return null
  }

  return Array.isArray(contact) ? (contact[0] ?? null) : contact
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)
  const { id: conversationId } = await params
  const payload = (await request.json().catch(() => null)) as { aliasName?: string } | null
  const aliasName = payload?.aliasName?.trim() ?? ''

  if (aliasName.length > 80) {
    return NextResponse.json({ error: 'O nome personalizado pode ter no maximo 80 caracteres.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: conversation, error } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, contact:contacts(id, name, phone, avatar_url)')
    .eq('id', conversationId)
    .single()

  if (error || !conversation) {
    return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 })
  }

  const hasAccess = await userHasConversationAccess(admin, user.id, role, conversation, {
    userEmail: user.email,
  })

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const contact = extractContact(conversation.contact as ContactRelation)
  if (!contact) {
    return NextResponse.json({ error: 'Contato nao encontrado.' }, { status: 404 })
  }

  if (isGroupPhone(contact.phone)) {
    return NextResponse.json({ error: 'So e possivel personalizar nomes em conversas privadas.' }, { status: 400 })
  }

  const savedAlias = await writeContactAliasForUser(admin, user.id, contact.id, aliasName)
  const displayName = getPrivateContactDisplayName(savedAlias ?? contact.name, contact.phone)

  return NextResponse.json({
    aliasName: savedAlias,
    displayName,
    contactId: contact.id,
    conversationId,
  })
}
