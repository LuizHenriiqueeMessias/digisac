'use server'

import { revalidatePath } from 'next/cache'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { canManageGroups, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

type MondayDemandRouteInput = {
  id?: string | null
  squadId: string
  personName: string
  aliases: string[]
  mondayBoardId: string
  enabled: boolean
}

function normalizeAliasList(aliases: string[], personName: string): string[] {
  const values = [personName, ...aliases]
    .map((value) => value.trim())
    .filter(Boolean)
  const seen = new Set<string>()

  return values.filter((value) => {
    const key = value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()

    if (!key || seen.has(key)) {
      return false
    }

    seen.add(key)
    return true
  })
}

async function resolveActor() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { user: null, role: null, actorName: null, admin: null }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  return {
    user,
    role,
    actorName: profile?.full_name ?? null,
    admin: createAdminClient(),
  }
}

export async function upsertMondayDemandResponsibleBoard(input: MondayDemandRouteInput) {
  const { user, role, actorName, admin } = await resolveActor()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar o /monday.' }
  }

  const squadId = input.squadId.trim()
  const personName = input.personName.trim()
  const mondayBoardId = input.mondayBoardId.trim()

  if (!squadId || !personName || !mondayBoardId) {
    return { success: false, message: 'Informe squad, pessoa e board Monday.' }
  }

  if (!/^\d{6,}$/.test(mondayBoardId)) {
    return { success: false, message: 'ID do quadro Monday invalido.' }
  }

  const aliases = normalizeAliasList(input.aliases, personName)

  try {
    const payload: Record<string, unknown> = {
      squad_id: squadId,
      person_name: personName,
      aliases,
      monday_board_id: mondayBoardId,
      enabled: input.enabled,
      updated_by: user.id,
    }
    if (input.id) {
      payload.id = input.id
    } else {
      payload.created_by = user.id
    }

    const query = admin
      .from('monday_demand_responsible_boards')
      .upsert(
        payload as never,
        { onConflict: input.id ? 'id' : 'squad_id,monday_board_id' }
      )
      .select('id')
      .single()

    const { data, error } = await query

    if (error) {
      return { success: false, message: error.message }
    }

    await writeAuditEvent(admin, {
      actor: {
        userId: user.id,
        email: user.email,
        name: actorName,
        role,
      },
      action: 'monday.demand_route.updated',
      entityType: 'monday_demand_responsible_board',
      entityId: data?.id ?? input.id ?? mondayBoardId,
      squadId,
      metadata: {
        personName,
        aliases,
        mondayBoardId,
        enabled: input.enabled,
      },
    })

    revalidatePath('/settings')
    return { success: true, id: data?.id ?? input.id ?? null }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao salvar rota do /monday.',
    }
  }
}

export async function setMondayDemandResponsibleBoardEnabled(id: string, enabled: boolean) {
  const { user, role, actorName, admin } = await resolveActor()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar o /monday.' }
  }

  try {
    const { data, error } = await admin
      .from('monday_demand_responsible_boards')
      .update({ enabled, updated_by: user.id })
      .eq('id', id)
      .select('id, squad_id, person_name, monday_board_id')
      .single()

    if (error) {
      return { success: false, message: error.message }
    }

    await writeAuditEvent(admin, {
      actor: {
        userId: user.id,
        email: user.email,
        name: actorName,
        role,
      },
      action: 'monday.demand_route.updated',
      entityType: 'monday_demand_responsible_board',
      entityId: data.id,
      squadId: data.squad_id,
      metadata: {
        personName: data.person_name,
        mondayBoardId: data.monday_board_id,
        enabled,
      },
    })

    revalidatePath('/settings')
    return { success: true }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao alterar rota do /monday.',
    }
  }
}
