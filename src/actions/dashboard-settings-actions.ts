'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { canViewDashboard, resolveAppRole, type AppRole } from '@/lib/auth/roles'
import { userHasSquadAccess } from '@/lib/auth/squad-access'
import {
  normalizeSquadServiceResponsibleIds,
} from '@/lib/dashboard/service-responsibles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { dashboardSettingsSchema } from '@/lib/validations/dashboard-settings'

export type DashboardSettingsActionState = {
  errors?: Partial<Record<string, string[]>>
  message?: string
  success?: boolean
}

export type SquadServiceResponsiblesActionState = {
  errors?: Partial<Record<'squadId' | 'responsibleUserIds', string[]>>
  message?: string
  success?: boolean
}

const squadServiceResponsiblesSchema = z.object({
  squadId: z.string().uuid('Team invalido.'),
  responsibleUserIds: z.array(z.string().uuid('Atendente invalido.')),
})

type DashboardSettingsActorContext = {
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

function formHasCheckedValue(formData: FormData, key: string): boolean {
  return formData.has(key)
}

async function requireDashboardSettingsActor(): Promise<DashboardSettingsActorContext | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return null
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)

  if (!canViewDashboard(role)) {
    return null
  }

  return {
    admin: createAdminClient(),
    user,
    profile,
    role,
  }
}

function getAuditActor(context: DashboardSettingsActorContext) {
  return {
    userId: context.user.id,
    email: context.user.email,
    name: context.profile?.full_name,
    role: context.role,
  }
}

function getUntypedAdminClient(context: DashboardSettingsActorContext): SupabaseClient {
  return context.admin as unknown as SupabaseClient
}

export async function updateSquadDashboardSettings(
  prevState: DashboardSettingsActionState,
  formData: FormData
): Promise<DashboardSettingsActionState> {
  const context = await requireDashboardSettingsActor()

  if (!context) {
    return { message: 'Sem permissao para configurar a dashboard.' }
  }

  const raw = {
    squadId: formData.get('squadId'),
    targetFirstResponseMinutes: formData.get('targetFirstResponseMinutes'),
    warningOpenPerMember: formData.get('warningOpenPerMember'),
    criticalOpenPerMember: formData.get('criticalOpenPerMember'),
    warningFailedMessages: formData.get('warningFailedMessages'),
    criticalFailedMessages: formData.get('criticalFailedMessages'),
    showResponseTimeCard: formHasCheckedValue(formData, 'showResponseTimeCard'),
    showOpenConversationsCard: formHasCheckedValue(formData, 'showOpenConversationsCard'),
    showSlaTriggeredCard: formHasCheckedValue(formData, 'showSlaTriggeredCard'),
    showSlaActiveCard: formHasCheckedValue(formData, 'showSlaActiveCard'),
    showCharts: formHasCheckedValue(formData, 'showCharts'),
    showAgentRanking: formHasCheckedValue(formData, 'showAgentRanking'),
  }

  const validated = dashboardSettingsSchema.safeParse(raw)

  if (!validated.success) {
    return {
      errors: validated.error.flatten().fieldErrors,
      message: 'Revise as metas antes de salvar.',
    }
  }

  const hasAccess = await userHasSquadAccess(
    context.admin,
    context.user.id,
    context.role,
    validated.data.squadId,
    { userEmail: context.user.email }
  )

  if (!hasAccess) {
    return { message: 'Sem permissao para configurar este squad.' }
  }

  const { data: squad } = await context.admin
    .from('squads')
    .select('id, name')
    .eq('id', validated.data.squadId)
    .maybeSingle()

  if (!squad) {
    return { message: 'Squad nao encontrado.' }
  }

  const payload = {
    squad_id: validated.data.squadId,
    target_first_response_minutes: validated.data.targetFirstResponseMinutes,
    warning_open_per_member: validated.data.warningOpenPerMember,
    critical_open_per_member: validated.data.criticalOpenPerMember,
    warning_failed_messages: validated.data.warningFailedMessages,
    critical_failed_messages: validated.data.criticalFailedMessages,
    show_response_time_card: validated.data.showResponseTimeCard,
    show_open_conversations_card: validated.data.showOpenConversationsCard,
    show_sla_triggered_card: validated.data.showSlaTriggeredCard,
    show_sla_active_card: validated.data.showSlaActiveCard,
    show_charts: validated.data.showCharts,
    show_agent_ranking: validated.data.showAgentRanking,
    updated_at: new Date().toISOString(),
  }

  const { error } = await context.admin
    .from('squad_dashboard_settings')
    .upsert(payload, { onConflict: 'squad_id' })

  if (error) {
    await writeAuditEvent(context.admin, {
      actor: getAuditActor(context),
      action: 'dashboard.settings.updated',
      entityType: 'squad_dashboard_settings',
      entityId: validated.data.squadId,
      squadId: validated.data.squadId,
      status: 'failure',
      metadata: {
        squadName: squad.name,
        error: error.message,
      },
    })

    return { message: 'Nao foi possivel salvar a configuracao do team.' }
  }

  await writeAuditEvent(context.admin, {
    actor: getAuditActor(context),
    action: 'dashboard.settings.updated',
    entityType: 'squad_dashboard_settings',
    entityId: validated.data.squadId,
    squadId: validated.data.squadId,
    metadata: {
      squadName: squad.name,
      targetFirstResponseMinutes: validated.data.targetFirstResponseMinutes,
      warningOpenPerMember: validated.data.warningOpenPerMember,
      criticalOpenPerMember: validated.data.criticalOpenPerMember,
      warningFailedMessages: validated.data.warningFailedMessages,
      criticalFailedMessages: validated.data.criticalFailedMessages,
    },
  })

  revalidatePath('/dashboard')
  revalidatePath('/settings/teams')

  return { success: true, message: 'Configuracao do team atualizada.' }
}

export async function updateSquadServiceResponsibles(
  prevState: SquadServiceResponsiblesActionState,
  formData: FormData
): Promise<SquadServiceResponsiblesActionState> {
  const context = await requireDashboardSettingsActor()

  if (!context) {
    return { message: 'Sem permissao para definir responsaveis.' }
  }

  const normalizedResponsibleIds = normalizeSquadServiceResponsibleIds(
    formData.getAll('responsibleUserIds').map((value) => String(value))
  )

  const validated = squadServiceResponsiblesSchema.safeParse({
    squadId: formData.get('squadId'),
    responsibleUserIds: normalizedResponsibleIds,
  })

  if (!validated.success) {
    return {
      errors: validated.error.flatten().fieldErrors,
      message: 'Revise os responsaveis antes de salvar.',
    }
  }

  const hasAccess = await userHasSquadAccess(
    context.admin,
    context.user.id,
    context.role,
    validated.data.squadId,
    { userEmail: context.user.email }
  )

  if (!hasAccess) {
    return { message: 'Sem permissao para configurar este squad.' }
  }

  const admin = getUntypedAdminClient(context)
  const { data: squad } = await admin
    .from('squads')
    .select('id, name')
    .eq('id', validated.data.squadId)
    .maybeSingle()

  if (!squad) {
    return { message: 'Squad nao encontrado.' }
  }

  if (validated.data.responsibleUserIds.length > 0) {
    const { data: members, error: membersError } = await admin
      .from('squad_members')
      .select('user_id')
      .eq('squad_id', validated.data.squadId)
      .in('user_id', validated.data.responsibleUserIds)

    if (membersError) {
      return { message: 'Nao foi possivel validar os atendentes deste squad.' }
    }

    const memberIds = new Set((members ?? []).map((member) => member.user_id))
    const invalidSelection = validated.data.responsibleUserIds.some((userId) => !memberIds.has(userId))
    if (invalidSelection) {
      return { message: 'Escolha apenas atendentes vinculados ao squad selecionado.' }
    }
  }

  const { error: deleteError } = await admin
    .from('squad_service_responsibles')
    .delete()
    .eq('squad_id', validated.data.squadId)

  if (deleteError) {
    await writeAuditEvent(context.admin, {
      actor: getAuditActor(context),
      action: 'dashboard.service_responsibles.updated',
      entityType: 'squad_service_responsibles',
      entityId: validated.data.squadId,
      squadId: validated.data.squadId,
      status: 'failure',
      metadata: {
        squadName: squad.name,
        error: deleteError.message,
      },
    })

    return { message: 'Nao foi possivel atualizar os responsaveis do squad.' }
  }

  if (validated.data.responsibleUserIds.length > 0) {
    const rows = validated.data.responsibleUserIds.map((userId) => ({
      squad_id: validated.data.squadId,
      user_id: userId,
      selected_by: context.user.id,
    }))

    const { error: insertError } = await admin
      .from('squad_service_responsibles')
      .insert(rows)

    if (insertError) {
      await writeAuditEvent(context.admin, {
        actor: getAuditActor(context),
        action: 'dashboard.service_responsibles.updated',
        entityType: 'squad_service_responsibles',
        entityId: validated.data.squadId,
        squadId: validated.data.squadId,
        status: 'failure',
        metadata: {
          squadName: squad.name,
          error: insertError.message,
        },
      })

      return { message: 'Nao foi possivel salvar os responsaveis do squad.' }
    }
  }

  await writeAuditEvent(context.admin, {
    actor: getAuditActor(context),
    action: 'dashboard.service_responsibles.updated',
    entityType: 'squad_service_responsibles',
    entityId: validated.data.squadId,
    squadId: validated.data.squadId,
    metadata: {
      squadName: squad.name,
      responsibleUserIds: validated.data.responsibleUserIds,
    },
  })

  revalidatePath('/dashboard')
  revalidatePath('/settings/teams')

  return { success: true, message: 'Responsaveis do atendimento atualizados.' }
}
