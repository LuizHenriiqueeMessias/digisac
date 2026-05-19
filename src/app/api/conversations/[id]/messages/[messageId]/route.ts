import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { isGroupPhone, toZapiPhone } from '@/lib/group-utils'
import { getGroupPhoneVariants } from '@/lib/group-squad-sync'
import {
  buildEditedOutboundBodies,
  getEditableMessageText,
  getMessageEditBlockReason,
  validateEditedMessageText,
} from '@/lib/inbox/message-edit'
import { sendRealtimeBroadcast } from '@/lib/supabase/realtime-broadcast'
import {
  fetchZapiWithClientTokenFallback,
  getSupportAccountSlugFromRelation,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type SupportAccountRelation,
} from '@/lib/zapi/accounts'
import type { MessageDeletedPayload, MessageRow, MessageUpdatedPayload } from '@/types/inbox'

type ContactRelation =
  | {
      phone?: string | null
    }
  | Array<{
      phone?: string | null
    }>
  | null

type ConversationRecord = {
  id: string
  squad_id: string | null
  contact_id: string | null
  assigned_user_id?: string | null
  created_at: string | null
  support_account_id?: string | null
  contact?: ContactRelation
  support_account?: SupportAccountRelation
}

type MessageRecord = {
  id: string
  conversation_id: string
  body: string
  direction: string
  created_at: string
  external_id: string | null
  media_type: string | null
  media_url: string | null
  sender_name: string | null
  status: string
  support_account_id: string | null
  edited_at: string | null
  edited_by: string | null
  original_body: string | null
  edit_count: number | null
  deleted_at: string | null
  deleted_by: string | null
  deleted_scope: string | null
}

type MessageTimestampRecord = {
  created_at: string
}

const MESSAGE_EDIT_SELECT =
  'id, conversation_id, body, direction, status, sender_name, external_id, created_at, media_type, media_url, support_account_id, edited_at, edited_by, original_body, edit_count, deleted_at, deleted_by, deleted_scope'

function extractContactPhone(contact: ContactRelation): string | null {
  if (!contact) {
    return null
  }

  return Array.isArray(contact) ? contact[0]?.phone ?? null : contact.phone ?? null
}

async function readPatchPayload(request: Request): Promise<{ text: string }> {
  const contentType = request.headers.get('content-type') ?? ''

  if (contentType.includes('application/json')) {
    const payload = await request.json().catch(() => null) as { text?: unknown } | null
    return { text: typeof payload?.text === 'string' ? payload.text : '' }
  }

  const formData = await request.formData().catch(() => null)
  const text = formData?.get('text')
  return { text: typeof text === 'string' ? text : '' }
}

async function readZapiResponseBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '')
  if (!text) {
    return null
  }

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function normalizeMediaType(
  value: string | null
): MessageUpdatedPayload['media_type'] {
  return value === 'image' ||
    value === 'audio' ||
    value === 'video' ||
    value === 'document' ||
    value === 'sticker'
    ? value
    : null
}

function buildMessageUpdatedPayload(message: MessageRecord): MessageUpdatedPayload {
  return {
    conversation_id: message.conversation_id,
    message_id: message.id,
    external_id: message.external_id,
    support_account_id: message.support_account_id,
    body: message.body,
    direction: 'outbound',
    created_at: message.created_at,
    sender_name: message.sender_name,
    status: message.status,
    media_type: normalizeMediaType(message.media_type),
    media_url: message.media_url,
    edited_at: message.edited_at,
    edited_by: message.edited_by,
    original_body: message.original_body,
    edit_count: message.edit_count ?? 0,
    deleted_at: message.deleted_at,
    deleted_by: message.deleted_by,
    deleted_scope: message.deleted_scope,
  }
}

async function fetchBroadcastSquadIdsForMessage(
  admin: ReturnType<typeof createAdminClient>,
  conversation: ConversationRecord,
  contactPhone: string | null
): Promise<string[]> {
  const squadIds = new Set<string>()
  if (conversation.squad_id) {
    squadIds.add(conversation.squad_id)
  }

  if (
    !conversation.contact_id ||
    !conversation.support_account_id ||
    !contactPhone ||
    !isGroupPhone(contactPhone)
  ) {
    return Array.from(squadIds)
  }

  const phoneVariants = getGroupPhoneVariants(contactPhone)
  if (phoneVariants.length === 0) {
    return Array.from(squadIds)
  }

  const { data: contacts, error: contactsError } = await admin
    .from('contacts')
    .select('id')
    .in('phone', phoneVariants)
    .eq('support_account_id', conversation.support_account_id)

  if (contactsError) {
    return Array.from(squadIds)
  }

  const contactIds = Array.from(
    new Set([
      conversation.contact_id,
      ...((contacts ?? []).map((contact) => contact.id).filter(Boolean)),
    ])
  )

  const { data: relatedConversations, error: relatedError } = await admin
    .from('conversations')
    .select('squad_id')
    .in('contact_id', contactIds)
    .eq('support_account_id', conversation.support_account_id)
    .eq('status', 'open')
    .limit(200)

  if (relatedError) {
    return Array.from(squadIds)
  }

  for (const relatedConversation of relatedConversations ?? []) {
    if (relatedConversation.squad_id) {
      squadIds.add(relatedConversation.squad_id)
    }
  }

  return Array.from(squadIds)
}

async function broadcastMessageUpdated(
  admin: ReturnType<typeof createAdminClient>,
  squadIds: string[],
  payload: MessageUpdatedPayload
) {
  await Promise.all(
    Array.from(new Set(squadIds)).map(async (squadId) => {
      const channel = admin.channel(`squad:${squadId}`)
      await sendRealtimeBroadcast(channel, 'message_updated', payload).catch(() => undefined)
      await admin.removeChannel(channel)
    })
  )
}

async function readLatestMessageTimestamp(
  admin: ReturnType<typeof createAdminClient>,
  conversationId: string,
  direction?: 'inbound' | 'outbound'
): Promise<string | null> {
  let query = admin
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(1)

  if (direction) {
    query = query.eq('direction', direction)
  }

  const { data, error } = await query.maybeSingle<MessageTimestampRecord>()

  if (error) {
    throw error
  }

  return data?.created_at ?? null
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; messageId: string }> }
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
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  const userRole = resolveAppRole(profile?.role, user.email)
  const { id: conversationId, messageId } = await params
  const admin = createAdminClient()

  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, created_at, support_account_id, contact:contacts(phone), support_account:support_accounts(slug, name)')
    .eq('id', conversationId)
    .maybeSingle<ConversationRecord>()

  if (conversationError) {
    return NextResponse.json({ error: conversationError.message }, { status: 500 })
  }

  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const hasAccess = await userHasConversationAccess(admin, user.id, userRole, conversation, {
    userEmail: user.email,
  })

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { text } = await readPatchPayload(request)
  const textValidationError = validateEditedMessageText(text)
  if (textValidationError) {
    return NextResponse.json({ error: textValidationError }, { status: 400 })
  }

  const trimmedText = text.trim()
  const { data: message, error: messageError } = await admin
    .from('messages')
    .select(MESSAGE_EDIT_SELECT)
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .maybeSingle<MessageRecord>()

  if (messageError) {
    return NextResponse.json({ error: messageError.message }, { status: 500 })
  }

  if (!message) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  }

  const editBlockReason = getMessageEditBlockReason(message as MessageRow)
  if (editBlockReason) {
    return NextResponse.json({ error: editBlockReason }, { status: 400 })
  }

  const currentText = getEditableMessageText(message as MessageRow)
  if (currentText === trimmedText) {
    return NextResponse.json({ error: 'A mensagem ja esta com esse texto.' }, { status: 400 })
  }

  const contactPhone = extractContactPhone(conversation.contact ?? null)
  const zapiPhone = toZapiPhone(contactPhone)
  if (!zapiPhone) {
    return NextResponse.json(
      { error: 'Contato sem telefone valido para editar no WhatsApp.' },
      { status: 400 }
    )
  }

  const zapiSlug = getSupportAccountSlugFromRelation(conversation.support_account)
  const zapiAccount = getZapiAccountConfig(zapiSlug)
  if (!zapiAccount) {
    return NextResponse.json(
      { error: `Credenciais da Z-API nao configuradas para ${zapiSlug}.` },
      { status: 500 }
    )
  }

  const editedBodies = buildEditedOutboundBodies(message.body, trimmedText)
  const zapiResponse = await fetchZapiWithClientTokenFallback(`${getZapiBaseUrl(zapiAccount)}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getZapiHeaders(zapiAccount),
    },
    body: JSON.stringify({
      phone: zapiPhone,
      message: editedBodies.transportBody,
      editMessageId: message.external_id,
    }),
  })
  const zapiBody = await readZapiResponseBody(zapiResponse)

  if (!zapiResponse.ok) {
    console.error('[messages] zapi edit failed', {
      conversationId,
      messageId,
      zapiPhone,
      zapiStatus: zapiResponse.status,
      zapiBody,
    })

    return NextResponse.json(
      { error: 'A Z-API nao aceitou editar essa mensagem no WhatsApp.', details: zapiBody },
      { status: 502 }
    )
  }

  const editedAt = new Date().toISOString()
  const editCount = (message.edit_count ?? 0) + 1
  const originalBody = message.original_body ?? message.body
  const { data: updatedMessage, error: updateError } = await admin
    .from('messages')
    .update({
      body: editedBodies.persistedBody,
      edited_at: editedAt,
      edited_by: user.id,
      original_body: originalBody,
      edit_count: editCount,
    })
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .select(MESSAGE_EDIT_SELECT)
    .maybeSingle<MessageRecord>()

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  if (!updatedMessage) {
    return NextResponse.json({ error: 'Message not found after update' }, { status: 404 })
  }

  await writeAuditEvent(admin, {
    actor: {
      userId: user.id,
      email: user.email,
      name: profile?.full_name,
      role: userRole,
    },
    action: 'message.edited',
    entityType: 'message',
    entityId: messageId,
    conversationId,
    squadId: conversation.squad_id,
    metadata: {
      externalId: message.external_id,
      previousText: currentText,
      nextText: trimmedText,
      editCount,
    },
    request: getAuditRequestContext(request),
  })

  const broadcastSquadIds = await fetchBroadcastSquadIdsForMessage(
    admin,
    conversation,
    contactPhone
  )
  await broadcastMessageUpdated(admin, broadcastSquadIds, buildMessageUpdatedPayload(updatedMessage))

  return NextResponse.json(updatedMessage)
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; messageId: string }> }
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
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  const userRole = resolveAppRole(profile?.role, user.email)
  const { id: conversationId, messageId } = await params
  const admin = createAdminClient()

  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, created_at, support_account_id, contact:contacts(phone), support_account:support_accounts(slug, name)')
    .eq('id', conversationId)
    .maybeSingle<ConversationRecord>()

  if (conversationError) {
    return NextResponse.json({ error: conversationError.message }, { status: 500 })
  }

  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  const hasAccess = await userHasConversationAccess(admin, user.id, userRole, conversation, {
    userEmail: user.email,
  })

  if (!hasAccess) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { data: message, error: messageError } = await admin
    .from('messages')
    .select('id, conversation_id, direction, created_at, media_type, sender_name')
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .maybeSingle<MessageRecord>()

  if (messageError) {
    return NextResponse.json({ error: messageError.message }, { status: 500 })
  }

  if (!message) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  }

  if (message.direction !== 'outbound') {
    return NextResponse.json(
      { error: 'Somente mensagens enviadas podem ser apagadas.' },
      { status: 400 }
    )
  }

  const contactPhone = extractContactPhone(conversation.contact ?? null)
  const zapiPhone = toZapiPhone(contactPhone)
  const shouldDeleteInWhatsapp = Boolean(message.external_id)

  if (shouldDeleteInWhatsapp) {
    if (!zapiPhone) {
      return NextResponse.json(
        { error: 'Contato sem telefone valido para apagar essa mensagem no WhatsApp.' },
        { status: 400 }
      )
    }

    const zapiSlug = getSupportAccountSlugFromRelation(conversation.support_account)
    const zapiAccount = getZapiAccountConfig(zapiSlug)
    if (!zapiAccount) {
      return NextResponse.json(
        { error: `Credenciais da Z-API nao configuradas para ${zapiSlug}.` },
        { status: 500 }
      )
    }

    const zapiQuery = new URLSearchParams({
      messageId: message.external_id!,
      phone: zapiPhone,
      owner: 'true',
    })
    const zapiResponse = await fetchZapiWithClientTokenFallback(
      `${getZapiBaseUrl(zapiAccount)}/messages?${zapiQuery.toString()}`,
      {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...getZapiHeaders(zapiAccount),
        },
      }
    )
    const zapiBody = await readZapiResponseBody(zapiResponse)

    if (!zapiResponse.ok) {
      console.error('[messages] zapi delete failed', {
        conversationId,
        messageId,
        externalId: message.external_id,
        zapiPhone,
        zapiStatus: zapiResponse.status,
        zapiBody,
      })

      return NextResponse.json(
        { error: 'A Z-API nao aceitou apagar essa mensagem no WhatsApp.', details: zapiBody },
        { status: 502 }
      )
    }
  }

  const { error: deleteError } = await admin
    .from('messages')
    .delete()
    .eq('id', messageId)
    .eq('conversation_id', conversationId)

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 })
  }

  await writeAuditEvent(admin, {
    actor: {
      userId: user.id,
      email: user.email,
      name: profile?.full_name,
      role: userRole,
    },
    action: 'message.deleted',
    entityType: 'message',
    entityId: messageId,
    conversationId,
    squadId: conversation.squad_id,
    metadata: {
      direction: message.direction,
      mediaType: message.media_type,
      senderName: message.sender_name,
      externalId: message.external_id,
      deletedInWhatsapp: shouldDeleteInWhatsapp,
    },
    request: getAuditRequestContext(request),
  })

  const [latestMessageAt, latestInboundAt, latestOutboundAt] = await Promise.all([
    readLatestMessageTimestamp(admin, conversationId),
    readLatestMessageTimestamp(admin, conversationId, 'inbound'),
    readLatestMessageTimestamp(admin, conversationId, 'outbound'),
  ])

  const { error: updateConversationError } = await admin
    .from('conversations')
    .update({
      updated_at: latestMessageAt ?? conversation.created_at ?? new Date().toISOString(),
      last_inbound_at: latestInboundAt,
      last_outbound_at: latestOutboundAt,
    })
    .eq('id', conversationId)

  if (updateConversationError) {
    return NextResponse.json({ error: updateConversationError.message }, { status: 500 })
  }

  if (conversation.squad_id) {
    const channel = admin.channel(`squad:${conversation.squad_id}`)
    const payload: MessageDeletedPayload = {
      conversation_id: conversationId,
      message_id: messageId,
    }

    await sendRealtimeBroadcast(channel, 'message_deleted', payload).catch(() => undefined)
    await admin.removeChannel(channel)
  }

  return NextResponse.json({ success: true })
}
