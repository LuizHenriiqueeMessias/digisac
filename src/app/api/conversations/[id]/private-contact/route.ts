import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasSquadAccess } from '@/lib/auth/squad-access'
import { getSafeAvatarUrl, isGroupPhone } from '@/lib/group-utils'
import {
  areEquivalentDirectContactPhones,
  buildDirectContactPhoneVariants,
  normalizeDirectContactPhone,
} from '@/lib/inbox/private-contact'

type ContactRelation = { phone: string } | { phone: string }[] | null

type ContactRow = {
  id: string
  name: string
  phone: string
  avatar_url: string | null
  default_squad_id: string | null
  support_account_id?: string | null
}

type ConversationRow = {
  id: string
  squad_id: string
  support_account_id: string
  contact: ContactRelation
}

type PrivateContactPayload = {
  participantPhone?: string
  participantName?: string
  participantAvatarUrl?: string | null
}

function extractContactPhone(contact: ContactRelation): string | null {
  if (!contact) return null
  if (Array.isArray(contact)) return contact[0]?.phone ?? null
  return contact.phone ?? null
}

function formatPhone(value: string): string {
  const digits = value.replace(/\D/g, '')

  if (digits.length === 13) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`
  }

  if (digits.length === 12) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`
  }

  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  }

  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  }

  return value
}

function scoreExistingContact(contact: ContactRow, normalizedPhone: string, squadId: string): number {
  let score = 0

  if (areEquivalentDirectContactPhones(contact.phone, normalizedPhone)) score += 5
  if (contact.default_squad_id === squadId) score += 4
  if (contact.avatar_url) score += 1
  if (contact.name?.trim()) score += 1

  return score
}

export async function POST(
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

  const { id: conversationId } = await params
  const payload = (await request.json().catch(() => null)) as PrivateContactPayload | null
  const normalizedParticipantPhone = normalizeDirectContactPhone(payload?.participantPhone)
  const participantName = payload?.participantName?.trim() ?? ''
  const participantAvatarUrl = getSafeAvatarUrl(payload?.participantAvatarUrl ?? null)

  if (!normalizedParticipantPhone) {
    return NextResponse.json({ error: 'Participante invalido.' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)

  const { data: sourceConversation, error: sourceConversationError } = await admin
    .from('conversations')
    .select('id, squad_id, support_account_id, contact:contacts(phone)')
    .eq('id', conversationId)
    .maybeSingle() as { data: ConversationRow | null; error: { message?: string } | null }

  if (sourceConversationError) {
    return NextResponse.json({ error: sourceConversationError.message ?? 'Erro ao buscar conversa.' }, { status: 500 })
  }

  if (!sourceConversation) {
    return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 })
  }

  const hasAccess = await userHasSquadAccess(admin, user.id, role, sourceConversation.squad_id, {
    userEmail: user.email,
  })

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const sourcePhone = extractContactPhone(sourceConversation.contact)
  if (!isGroupPhone(sourcePhone)) {
    return NextResponse.json({ error: 'A conversa atual nao e um grupo.' }, { status: 400 })
  }

  const phoneVariants = buildDirectContactPhoneVariants(normalizedParticipantPhone)
  const { data: existingContacts, error: existingContactsError } = await admin
    .from('contacts')
    .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
    .in('phone', phoneVariants)
    .eq('support_account_id', sourceConversation.support_account_id)
    .limit(10)

  if (existingContactsError) {
    return NextResponse.json({ error: existingContactsError.message }, { status: 500 })
  }

  let contact = ((existingContacts ?? []) as ContactRow[])
    .sort(
      (left, right) =>
        scoreExistingContact(right, normalizedParticipantPhone, sourceConversation.squad_id) -
        scoreExistingContact(left, normalizedParticipantPhone, sourceConversation.squad_id)
    )[0] ?? null
  const resolvedContactName = participantName || formatPhone(normalizedParticipantPhone)

  if (!contact) {
    const { data: createdContact, error: createContactError } = await admin
      .from('contacts')
      .insert({
        phone: normalizedParticipantPhone,
        name: resolvedContactName,
        avatar_url: participantAvatarUrl,
        default_squad_id: sourceConversation.squad_id,
        support_account_id: sourceConversation.support_account_id,
      })
      .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
      .single()

    if (createContactError || !createdContact) {
      return NextResponse.json(
        { error: createContactError?.message ?? 'Nao foi possivel criar o contato privado.' },
        { status: 500 }
      )
    }

    contact = createdContact as ContactRow
  } else {
    const updates: Partial<ContactRow> = {}

    if (!contact.name?.trim() && resolvedContactName) {
      updates.name = resolvedContactName
    }

    if (!contact.avatar_url && participantAvatarUrl) {
      updates.avatar_url = participantAvatarUrl
    }

    if (!contact.default_squad_id) {
      updates.default_squad_id = sourceConversation.squad_id
    }

    if (Object.keys(updates).length > 0) {
      const { data: updatedContact, error: updateContactError } = await admin
        .from('contacts')
        .update(updates)
        .eq('id', contact.id)
        .select('id, name, phone, avatar_url, default_squad_id, support_account_id')
        .single()

      if (updateContactError || !updatedContact) {
        return NextResponse.json(
          { error: updateContactError?.message ?? 'Nao foi possivel atualizar o contato privado.' },
          { status: 500 }
        )
      }

      contact = updatedContact as ContactRow
    }
  }

  const { data: existingConversationRows, error: existingConversationError } = await admin
    .from('conversations')
    .select('id')
    .eq('contact_id', contact.id)
    .eq('squad_id', sourceConversation.squad_id)
    .eq('support_account_id', sourceConversation.support_account_id)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(1)

  if (existingConversationError) {
    return NextResponse.json({ error: existingConversationError.message }, { status: 500 })
  }

  const existingConversationId = existingConversationRows?.[0]?.id
  if (existingConversationId) {
    return NextResponse.json({ conversationId: existingConversationId, created: false })
  }

  const { data: createdConversation, error: createConversationError } = await admin
    .from('conversations')
    .insert({
      contact_id: contact.id,
      squad_id: sourceConversation.squad_id,
      support_account_id: sourceConversation.support_account_id,
      status: 'open',
    })
    .select('id')
    .single()

  if (createConversationError || !createdConversation) {
    return NextResponse.json(
      { error: createConversationError?.message ?? 'Nao foi possivel abrir a conversa privada.' },
      { status: 500 }
    )
  }

  return NextResponse.json({ conversationId: createdConversation.id, created: true })
}
