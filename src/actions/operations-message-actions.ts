'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { resolveSlaAlertAction } from '@/actions/sla'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { canViewOperations, resolveAppRole, type AppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { toZapiPhone } from '@/lib/group-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendRealtimeBroadcast } from '@/lib/supabase/realtime-broadcast'
import { createClient } from '@/lib/supabase/server'
import {
  fetchZapiWithClientTokenFallback,
  getSupportAccountSlugFromRelation,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type SupportAccountRelation,
} from '@/lib/zapi/accounts'
import { buildZapiRetryRequest, extractZapiMessageId } from '@/lib/zapi/outbound-retry'

type OperationsActorContext = {
  admin: ReturnType<typeof createAdminClient>
  user: {
    id: string
    email?: string | null
  }
  profile: {
    full_name?: string | null
    role?: string | null
  } | null
  role: AppRole
}

type FailedOutboundMessageRow = {
  id: string
  conversation_id: string
  body: string
  direction: string
  status: string
  sender_name: string | null
  external_id: string | null
  media_type: string | null
  media_url: string | null
}

type ConversationRetryRow = {
  id: string
  status: string
  squad_id: string | null
  contact_id: string | null
  contact: { name?: string | null; phone?: string | null } | { name?: string | null; phone?: string | null }[] | null
  support_account?: SupportAccountRelation
}

function getFormString(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function redirectToOperations(params: Record<string, string | number>): never {
  const searchParams = new URLSearchParams()

  for (const [key, value] of Object.entries(params)) {
    searchParams.set(key, String(value))
  }

  redirect(`/operations?${searchParams.toString()}`)
}

function extractContactPhone(contact: ConversationRetryRow['contact']): string | null {
  if (!contact) {
    return null
  }

  const row = Array.isArray(contact) ? contact[0] : contact
  return row?.phone?.trim() || null
}

async function readZapiResponseBody(response: Response): Promise<unknown> {
  const rawBody = await response.text()

  try {
    return rawBody ? JSON.parse(rawBody) : null
  } catch {
    return rawBody
  }
}

async function requireOperationsActor(): Promise<OperationsActorContext> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)

  if (!canViewOperations(role)) {
    redirect('/unauthorized')
  }

  return {
    admin: createAdminClient(),
    user,
    profile,
    role,
  }
}

function getAuditActor(context: OperationsActorContext) {
  return {
    userId: context.user.id,
    email: context.user.email,
    name: context.profile?.full_name,
    role: context.role,
  }
}

export async function retryFailedOutboundMessage(formData: FormData): Promise<void> {
  const messageId = getFormString(formData, 'messageId')

  if (!messageId) {
    redirectToOperations({ retry: 'error', reason: 'invalid' })
  }

  const context = await requireOperationsActor()
  const { admin } = context

  const { data: message, error: messageError } = await admin
    .from('messages')
    .select('id, conversation_id, body, direction, status, sender_name, external_id, media_type, media_url')
    .eq('id', messageId)
    .maybeSingle<FailedOutboundMessageRow>()

  if (messageError || !message) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: messageId,
      status: 'failure',
      metadata: {
        reason: messageError?.message ?? 'message_not_found',
      },
    })
    redirectToOperations({ retry: 'error', reason: 'message-query' })
  }

  if (message.direction !== 'outbound' || message.status !== 'failed') {
    revalidatePath('/operations')
    redirectToOperations({ retry: 'noop', reason: 'not-failed' })
  }

  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, status, squad_id, contact_id, support_account:support_accounts(slug, name), contact:contacts(name, phone)')
    .eq('id', message.conversation_id)
    .maybeSingle<ConversationRetryRow>()

  if (conversationError || !conversation) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      status: 'failure',
      metadata: {
        reason: conversationError?.message ?? 'conversation_not_found',
      },
    })
    redirectToOperations({ retry: 'error', reason: 'conversation-query' })
  }

  const hasAccess = await userHasConversationAccess(admin, context.user.id, context.role, conversation, {
    userEmail: context.user.email,
  })

  if (!hasAccess) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        reason: 'forbidden',
      },
    })
    redirectToOperations({ retry: 'error', reason: 'forbidden' })
  }

  if (conversation.status !== 'open') {
    revalidatePath('/operations')
    redirectToOperations({ retry: 'noop', reason: 'conversation-closed' })
  }

  const contactPhone = extractContactPhone(conversation.contact)
  if (!contactPhone) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        reason: 'contact_phone_missing',
      },
    })
    redirectToOperations({ retry: 'error', reason: 'contact-phone' })
  }

  const supportAccountSlug = getSupportAccountSlugFromRelation(conversation.support_account)
  const zapiAccount = getZapiAccountConfig(supportAccountSlug)

  if (!zapiAccount) {
    redirectToOperations({ retry: 'error', reason: 'zapi-env' })
  }

  let retryRequest
  try {
    retryRequest = buildZapiRetryRequest({
      phone: toZapiPhone(contactPhone),
      body: message.body,
      mediaType: message.media_type,
      mediaUrl: message.media_url,
    })
  } catch (error) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        reason: error instanceof Error ? error.message : 'retry_payload_invalid',
        mediaType: message.media_type,
        hasMediaUrl: Boolean(message.media_url),
      },
    })
    redirectToOperations({ retry: 'error', reason: 'payload' })
  }

  const zapiBase = getZapiBaseUrl(zapiAccount)
  const response = await fetchZapiWithClientTokenFallback(`${zapiBase}${retryRequest.endpointPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getZapiHeaders(zapiAccount),
    },
    body: JSON.stringify(retryRequest.payload),
  })
  const responseBody = await readZapiResponseBody(response)

  if (!response.ok) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        zapiStatus: response.status,
        zapiEndpoint: retryRequest.endpointPath,
        mediaType: message.media_type,
      },
    })
    redirectToOperations({ retry: 'error', reason: 'zapi', status: response.status })
  }

  const externalId = extractZapiMessageId(responseBody)
  const retryAt = new Date().toISOString()
  const updatePayload = externalId
    ? { status: 'sent', external_id: externalId }
    : { status: 'sent' }

  let updateResult = await admin
    .from('messages')
    .update(updatePayload)
    .eq('id', message.id)
    .eq('status', 'failed')
    .select('id, status, external_id')
    .maybeSingle()
  let externalIdConflict = false

  if (updateResult.error && externalId) {
    externalIdConflict = true
    updateResult = await admin
      .from('messages')
      .update({ status: 'sent' })
      .eq('id', message.id)
      .eq('status', 'failed')
      .select('id, status, external_id')
      .maybeSingle()
  }

  if (updateResult.error || !updateResult.data) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'message.retry',
      entityType: 'message',
      entityId: message.id,
      conversationId: message.conversation_id,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        reason: updateResult.error?.message ?? 'message_not_updated',
        externalId,
        externalIdConflict,
      },
    })
    redirectToOperations({ retry: 'error', reason: 'message-update' })
  }

  await admin
    .from('conversations')
    .update({
      last_outbound_at: retryAt,
      updated_at: retryAt,
    })
    .eq('id', conversation.id)

  await writeAuditEvent(admin, {
    actor: getAuditActor(context),
    action: 'message.retry',
    entityType: 'message',
    entityId: message.id,
    conversationId: message.conversation_id,
    squadId: conversation.squad_id,
    metadata: {
      contactPhone,
      externalId,
      externalIdConflict,
      zapiEndpoint: retryRequest.endpointPath,
      mediaType: message.media_type,
    },
  })

  if (conversation.squad_id) {
    const channel = admin.channel(`squad:${conversation.squad_id}`)
    await sendRealtimeBroadcast(channel, 'message_status', {
      message_id: message.id,
      status: 'sent',
    }).catch(() => undefined)
    await admin.removeChannel(channel)
    resolveSlaAlertAction([conversation.id], conversation.squad_id).catch(console.error)
  }

  revalidatePath('/operations')
  revalidatePath('/inbox')
  redirectToOperations({ retry: 'sent' })
}
