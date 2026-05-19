'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { canViewOperations, resolveAppRole, type AppRole } from '@/lib/auth/roles'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { buildDuplicateConversationCleanupPlan } from '@/lib/monitoring/data-quality-core'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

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

type DuplicateConversationRow = {
  id: string
  status: string
  updated_at: string
  created_at: string
}

type EmptyConversationRow = {
  id: string
  contact_id: string | null
  squad_id: string | null
  status: string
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

export async function closeDuplicateConversationGroup(formData: FormData): Promise<void> {
  const contactId = getFormString(formData, 'contactId')
  const squadId = getFormString(formData, 'squadId')
  const requestedKeepConversationId = getFormString(formData, 'keepConversationId')

  if (!contactId || !squadId) {
    redirectToOperations({ cleanup: 'error', reason: 'invalid' })
  }

  const context = await requireOperationsActor()
  const { admin } = context
  const { data, error } = await admin
    .from('conversations')
    .select('id, status, updated_at, created_at')
    .eq('contact_id', contactId)
    .eq('squad_id', squadId)
    .in('status', ['open', 'closed'])

  if (error) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_duplicate',
      entityType: 'conversation',
      entityId: requestedKeepConversationId,
      conversationId: requestedKeepConversationId,
      squadId,
      status: 'failure',
      metadata: {
        contactId,
        reason: error.message,
      },
    })
    redirectToOperations({ cleanup: 'error', reason: 'duplicate-query' })
  }

  const plan = buildDuplicateConversationCleanupPlan(
    (data ?? []) as DuplicateConversationRow[],
    requestedKeepConversationId
  )

  if (plan.reason !== 'ready' || plan.closeConversationIds.length === 0 || !plan.keepConversationId) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_duplicate',
      entityType: 'conversation',
      entityId: plan.keepConversationId ?? requestedKeepConversationId,
      conversationId: plan.keepConversationId ?? requestedKeepConversationId,
      squadId,
      metadata: {
        contactId,
        reason: plan.reason,
        requestedKeepConversationId,
      },
    })
    revalidatePath('/operations')
    redirectToOperations({ cleanup: 'noop', reason: plan.reason })
  }

  const { data: closedRows, error: closeError } = await admin
    .from('conversations')
    .update({ status: 'closed' })
    .in('id', plan.closeConversationIds)
    .eq('status', 'open')
    .select('id')

  if (closeError) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_duplicate',
      entityType: 'conversation',
      entityId: plan.keepConversationId,
      conversationId: plan.keepConversationId,
      squadId,
      status: 'failure',
      metadata: {
        contactId,
        requestedKeepConversationId,
        plannedCloseConversationIds: plan.closeConversationIds,
        reason: closeError.message,
      },
    })
    redirectToOperations({ cleanup: 'error', reason: 'duplicate-close' })
  }

  const closedConversationIds = (closedRows ?? []).map((row) => row.id)

  await writeAuditEvent(admin, {
    actor: getAuditActor(context),
    action: 'conversation.cleanup_duplicate',
    entityType: 'conversation',
    entityId: plan.keepConversationId,
    conversationId: plan.keepConversationId,
    squadId,
    metadata: {
      contactId,
      requestedKeepConversationId,
      keepConversationId: plan.keepConversationId,
      closedConversationIds,
    },
  })

  revalidatePath('/operations')
  revalidatePath('/inbox')
  redirectToOperations({ cleanup: 'duplicates', closed: closedConversationIds.length })
}

export async function closeEmptyConversation(formData: FormData): Promise<void> {
  const conversationId = getFormString(formData, 'conversationId')

  if (!conversationId) {
    redirectToOperations({ cleanup: 'error', reason: 'invalid' })
  }

  const context = await requireOperationsActor()
  const { admin } = context
  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, contact_id, squad_id, status')
    .eq('id', conversationId)
    .maybeSingle<EmptyConversationRow>()

  if (conversationError || !conversation) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_empty',
      entityType: 'conversation',
      entityId: conversationId,
      conversationId,
      status: 'failure',
      metadata: {
        reason: conversationError?.message ?? 'conversation_not_found',
      },
    })
    redirectToOperations({ cleanup: 'error', reason: 'empty-query' })
  }

  if (conversation.status !== 'open') {
    revalidatePath('/operations')
    redirectToOperations({ cleanup: 'noop', reason: 'already-closed' })
  }

  const { count, error: messageCountError } = await admin
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)

  if (messageCountError) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_empty',
      entityType: 'conversation',
      entityId: conversationId,
      conversationId,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        contactId: conversation.contact_id,
        reason: messageCountError.message,
      },
    })
    redirectToOperations({ cleanup: 'error', reason: 'message-count' })
  }

  if ((count ?? 0) > 0) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_empty',
      entityType: 'conversation',
      entityId: conversationId,
      conversationId,
      squadId: conversation.squad_id,
      metadata: {
        contactId: conversation.contact_id,
        reason: 'has_messages',
        messageCount: count ?? 0,
      },
    })
    revalidatePath('/operations')
    redirectToOperations({ cleanup: 'noop', reason: 'has-messages' })
  }

  const { data: closedRows, error: closeError } = await admin
    .from('conversations')
    .update({ status: 'closed' })
    .eq('id', conversationId)
    .eq('status', 'open')
    .select('id')

  if (closeError) {
    await writeAuditEvent(admin, {
      actor: getAuditActor(context),
      action: 'conversation.cleanup_empty',
      entityType: 'conversation',
      entityId: conversationId,
      conversationId,
      squadId: conversation.squad_id,
      status: 'failure',
      metadata: {
        contactId: conversation.contact_id,
        reason: closeError.message,
      },
    })
    redirectToOperations({ cleanup: 'error', reason: 'empty-close' })
  }

  await writeAuditEvent(admin, {
    actor: getAuditActor(context),
    action: 'conversation.cleanup_empty',
    entityType: 'conversation',
    entityId: conversationId,
    conversationId,
    squadId: conversation.squad_id,
    metadata: {
      contactId: conversation.contact_id,
      closedConversationIds: (closedRows ?? []).map((row) => row.id),
    },
  })

  revalidatePath('/operations')
  revalidatePath('/inbox')
  redirectToOperations({ cleanup: 'empty', closed: (closedRows ?? []).length })
}
