'use server'

import { revalidatePath } from 'next/cache'
import { writeAuditEvent } from '@/lib/audit/audit-log'
import { canManageGroups, resolveAppRole } from '@/lib/auth/roles'
import { normalizeElevaterMarketplaceKey } from '@/lib/integrations/elevater'
import { normalizeGroupPhone } from '@/lib/group-utils'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

type ElevaterTeamLinkInput = {
  id?: string | null
  teamId: string
  teamName: string
  marketplace?: string | null
  contactId?: string | null
  groupPhone?: string | null
  squadId?: string | null
  supportAccountId?: string | null
  enabled: boolean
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

export async function upsertElevaterTeamLink(input: ElevaterTeamLinkInput) {
  const { user, role, actorName, admin } = await resolveActor()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar a integracao Elevater.' }
  }

  const teamId = input.teamId.trim()
  const teamName = input.teamName.trim()

  if (!teamId || !teamName) {
    return { success: false, message: 'Informe teamId e teamName.' }
  }

  const marketplace = input.marketplace?.trim() || null
  const marketplaceKey = normalizeElevaterMarketplaceKey(marketplace)
  const groupPhone = normalizeGroupPhone(input.groupPhone) || null

  const payload: Record<string, unknown> = {
    team_id: teamId,
    team_name: teamName,
    marketplace,
    marketplace_key: marketplaceKey,
    contact_id: input.contactId?.trim() || null,
    group_phone: groupPhone,
    squad_id: input.squadId?.trim() || null,
    support_account_id: input.supportAccountId?.trim() || null,
    enabled: input.enabled,
    updated_by: user.id,
  }
  if (input.id) {
    payload.id = input.id
  } else {
    payload.created_by = user.id
  }

  try {
    const { data, error } = await admin
      .from('elevater_team_links')
      .upsert(
        payload as never,
        { onConflict: input.id ? 'id' : 'team_id,marketplace_key' }
      )
      .select('id')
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
      action: 'integration.elevater.team_link.updated',
      entityType: 'elevater_team_link',
      entityId: data?.id ?? input.id ?? teamId,
      squadId: input.squadId ?? null,
      metadata: {
        teamId,
        teamName,
        marketplace,
        marketplaceKey,
        contactId: input.contactId ?? null,
        groupPhone,
        enabled: input.enabled,
      },
    })

    revalidatePath('/settings')
    return { success: true, id: data?.id ?? input.id ?? null }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao salvar mapeamento.',
    }
  }
}

export async function setElevaterTeamLinkEnabled(id: string, enabled: boolean) {
  const { user, role, actorName, admin } = await resolveActor()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar a integracao Elevater.' }
  }

  try {
    const { data, error } = await admin
      .from('elevater_team_links')
      .update({ enabled, updated_by: user.id } as never)
      .eq('id', id)
      .select('id, team_id, team_name, marketplace, squad_id')
      .single()

    if (error) {
      return { success: false, message: error.message }
    }

    const row = data as {
      id: string
      team_id: string
      team_name: string
      marketplace: string | null
      squad_id: string | null
    }

    await writeAuditEvent(admin, {
      actor: {
        userId: user.id,
        email: user.email,
        name: actorName,
        role,
      },
      action: 'integration.elevater.team_link.updated',
      entityType: 'elevater_team_link',
      entityId: row.id,
      squadId: row.squad_id,
      metadata: {
        teamId: row.team_id,
        teamName: row.team_name,
        marketplace: row.marketplace,
        enabled,
      },
    })

    revalidatePath('/settings')
    return { success: true }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao alterar mapeamento.',
    }
  }
}

export async function deleteElevaterTeamLink(id: string) {
  const { user, role, actorName, admin } = await resolveActor()

  if (!user || !role || !admin) {
    return { success: false, message: 'Nao autorizado.' }
  }

  if (!canManageGroups(role)) {
    return { success: false, message: 'Sem permissao para configurar a integracao Elevater.' }
  }

  try {
    const { data: existing } = await admin
      .from('elevater_team_links')
      .select('id, team_id, team_name, marketplace, squad_id')
      .eq('id', id)
      .single()

    const { error } = await admin
      .from('elevater_team_links')
      .delete()
      .eq('id', id)

    if (error) {
      return { success: false, message: error.message }
    }

    if (existing) {
      const row = existing as {
        id: string
        team_id: string
        team_name: string
        marketplace: string | null
        squad_id: string | null
      }
      await writeAuditEvent(admin, {
        actor: {
          userId: user.id,
          email: user.email,
          name: actorName,
          role,
        },
        action: 'integration.elevater.team_link.deleted',
        entityType: 'elevater_team_link',
        entityId: id,
        squadId: row.squad_id,
        metadata: {
          teamId: row.team_id,
          teamName: row.team_name,
          marketplace: row.marketplace,
        },
      })
    }

    revalidatePath('/settings')
    return { success: true }
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Erro ao remover mapeamento.',
    }
  }
}
