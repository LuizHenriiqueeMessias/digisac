import { NextRequest, NextResponse } from 'next/server'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { fetchManagedSquads } from '@/lib/auth/squad-access'
import { isAppRole, resolveAppRole, type AppRole } from '@/lib/auth/roles'
import {
  getHeadTransferTargetsForEmail,
  normalizeHeadTransferSquadName,
} from '@/lib/inbox/head-transfer'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

type UserSquadSummary = {
  id: string | null
  name: string
  member_role: string | null
  is_head: boolean
  is_service_responsible: boolean
}

type SquadMembershipRow = {
  user_id: string
  squad_id: string | null
  role: string | null
  squad: { id: string; name: string } | { id: string; name: string }[] | null
}

type ServiceResponsibleRow = {
  user_id: string
  squad_id: string
}

function mergeUserSquads(
  memberships: Array<{ id: string | null; name: string; memberRole: string | null }>,
  email: string | null | undefined,
  allSquads: Array<{ id: string; name: string }>,
  serviceResponsibleSquadIds: Set<string>
): UserSquadSummary[] {
  const merged = new Map<string, UserSquadSummary>()
  const squadsByNormalizedName = new Map(
    allSquads.map((squad) => [normalizeHeadTransferSquadName(squad.name), squad])
  )

  for (const membership of memberships) {
    const normalizedName = normalizeHeadTransferSquadName(membership.name)

    if (!normalizedName) {
      continue
    }

    merged.set(normalizedName, {
      id: membership.id,
      name: membership.name,
      member_role: membership.memberRole,
      is_head: false,
      is_service_responsible: Boolean(membership.id && serviceResponsibleSquadIds.has(membership.id)),
    })
  }

  for (const target of getHeadTransferTargetsForEmail(email)) {
    const normalizedName = normalizeHeadTransferSquadName(target.squadName)

    if (!normalizedName) {
      continue
    }

    const existing = merged.get(normalizedName)

    if (existing) {
      existing.is_head = true
      continue
    }

    const relatedSquad = squadsByNormalizedName.get(normalizedName)
    merged.set(normalizedName, {
      id: relatedSquad?.id ?? null,
      name: target.squadName,
      member_role: null,
      is_head: true,
      is_service_responsible: Boolean(relatedSquad?.id && serviceResponsibleSquadIds.has(relatedSquad.id)),
    })
  }

  return Array.from(merged.values()).sort((left, right) => {
    if (left.is_head !== right.is_head) {
      return left.is_head ? -1 : 1
    }

    return left.name.localeCompare(right.name, 'pt-BR')
  })
}

function canAccessUsersAdminPanel(role: AppRole): boolean {
  return role === 'admin' || role === 'supervisor'
}

function canCreateUsers(role: AppRole): boolean {
  return role === 'admin' || role === 'supervisor'
}

function normalizeStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) {
    return []
  }

  return Array.from(
    new Set(
      values
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )
  )
}

function getMembershipRoleForAppRole(role: AppRole): 'leader' | 'agent' {
  return role === 'leader' || role === 'supervisor' ? 'leader' : 'agent'
}

function canEditTargetUser(actorRole: AppRole, targetRole: AppRole): boolean {
  if (actorRole === 'admin') {
    return true
  }

  return targetRole !== 'admin' && targetRole !== 'supervisor'
}

export async function GET() {
  // Defense-in-depth: middleware already enforces admin role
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

  const actorRole = resolveAppRole(profile?.role, user.email)

  if (!canAccessUsersAdminPanel(actorRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminClient = createAdminClient()
  const [authResponse, profilesResponse, allSquads] = await Promise.all([
    adminClient.auth.admin.listUsers(),
    adminClient
      .from('profiles')
      .select('user_id, full_name, role, created_at')
      .order('created_at', { ascending: false }),
    adminClient
      .from('squads')
      .select('id, name')
      .order('name'),
  ])

  const { data: authData, error: authError } = authResponse
  if (authError) {
    return NextResponse.json({ error: authError.message }, { status: 500 })
  }

  const { data: profiles, error: profilesError } = profilesResponse
  if (profilesError) {
    return NextResponse.json({ error: profilesError.message }, { status: 500 })
  }

  if (allSquads.error) {
    return NextResponse.json({ error: allSquads.error.message }, { status: 500 })
  }

  const profileRows = profiles ?? []
  const profileIds = profileRows.map((profile) => profile.user_id)
  let squadMemberships: SquadMembershipRow[] = []
  let serviceResponsibleRows: ServiceResponsibleRow[] = []

  if (profileIds.length > 0) {
    const [membershipsResponse, serviceResponsibleResponse] = await Promise.all([
      adminClient
        .from('squad_members')
        .select('user_id, squad_id, role, squad:squads(id, name)')
        .in('user_id', profileIds),
      adminClient
        .from('squad_service_responsibles')
        .select('user_id, squad_id')
        .in('user_id', profileIds),
    ])

    if (membershipsResponse.error) {
      return NextResponse.json({ error: membershipsResponse.error.message }, { status: 500 })
    }

    if (serviceResponsibleResponse.error) {
      return NextResponse.json({ error: serviceResponsibleResponse.error.message }, { status: 500 })
    }

    squadMemberships = (membershipsResponse.data ?? []) as SquadMembershipRow[]
    serviceResponsibleRows = (serviceResponsibleResponse.data ?? []) as ServiceResponsibleRow[]
  }

  const membershipsByUserId = new Map<
    string,
    Array<{ id: string | null; name: string; memberRole: string | null }>
  >()

  for (const membership of squadMemberships) {
    const squadRecord = Array.isArray(membership.squad) ? membership.squad[0] : membership.squad
    const squadName = squadRecord?.name?.trim()

    if (!membership.user_id || !squadName) {
      continue
    }

    const existing = membershipsByUserId.get(membership.user_id) ?? []
    existing.push({
      id: membership.squad_id,
      name: squadName,
      memberRole: membership.role,
    })
    membershipsByUserId.set(membership.user_id, existing)
  }

  const serviceResponsibleSquadsByUserId = new Map<string, Set<string>>()

  for (const serviceResponsible of serviceResponsibleRows) {
    if (!serviceResponsible.user_id || !serviceResponsible.squad_id) {
      continue
    }

    const existing = serviceResponsibleSquadsByUserId.get(serviceResponsible.user_id) ?? new Set<string>()
    existing.add(serviceResponsible.squad_id)
    serviceResponsibleSquadsByUserId.set(serviceResponsible.user_id, existing)
  }

  // Merge auth users with profiles by user_id
  const authMap = new Map(authData.users.map(u => [u.id, u.email]))
  const manageableSquads =
    actorRole === 'admin'
      ? allSquads.data ?? []
      : await fetchManagedSquads(adminClient, user.id, user.email)
  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  const users = profileRows
    .map((p) => {
      const email = authMap.get(p.user_id) ?? ''
      const serviceResponsibleSquadIds =
        serviceResponsibleSquadsByUserId.get(p.user_id) ?? new Set<string>()
      const squads = mergeUserSquads(
        membershipsByUserId.get(p.user_id) ?? [],
        email,
        allSquads.data ?? [],
        serviceResponsibleSquadIds
      )

      return {
        user_id: p.user_id,
        full_name: p.full_name,
        role: p.role,
        created_at: p.created_at,
        email,
        squads,
        service_responsible_squad_ids: Array.from(serviceResponsibleSquadIds),
      }
    })
    .filter((row) => {
      if (actorRole === 'admin') {
        return true
      }

      const targetRole = resolveAppRole(row.role, row.email)

      if (targetRole === 'admin' || targetRole === 'supervisor') {
        return false
      }

      return row.squads.some((squad) => Boolean(squad.id && manageableSquadIds.has(squad.id)))
    })

  return NextResponse.json({
    users,
    manageableSquads,
    actorRole,
    canCreateUser: canCreateUsers(actorRole),
  })
}

export async function POST(request: NextRequest) {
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

  const actorRole = resolveAppRole(profile?.role, user.email)

  if (!canCreateUsers(actorRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null) as {
    email?: string
    password?: string
    fullName?: string
    role?: AppRole
    squadIds?: string[]
  } | null
  const email = body?.email?.trim().toLowerCase() ?? ''
  const password = body?.password ?? ''
  const fullName = body?.fullName?.trim() ?? ''
  const role = body?.role
  const requestedSquadIds = normalizeStringArray(body?.squadIds)

  if (!email || !password || !fullName || !role) {
    return NextResponse.json({ error: 'Campos obrigatorios nao preenchidos' }, { status: 400 })
  }

  if (!isAppRole(role)) {
    return NextResponse.json({ error: 'Funcao invalida' }, { status: 400 })
  }

  if (actorRole === 'supervisor' && role !== 'agent') {
    return NextResponse.json(
      { error: 'Supervisores podem criar apenas atendentes.' },
      { status: 403 }
    )
  }

  if (actorRole === 'supervisor' && requestedSquadIds.length === 0) {
    return NextResponse.json(
      { error: 'Selecione ao menos um squad para o atendente.' },
      { status: 400 }
    )
  }

  const adminClient = createAdminClient()
  const [allSquadsResponse, manageableSquads] = await Promise.all([
    adminClient
      .from('squads')
      .select('id, name')
      .order('name'),
    actorRole === 'admin'
      ? Promise.resolve([])
      : fetchManagedSquads(adminClient, user.id, user.email),
  ])

  if (allSquadsResponse.error) {
    return NextResponse.json({ error: allSquadsResponse.error.message }, { status: 500 })
  }

  const allSquadIds = new Set((allSquadsResponse.data ?? []).map((squad) => squad.id))
  if (requestedSquadIds.some((squadId) => !allSquadIds.has(squadId))) {
    return NextResponse.json({ error: 'Squad invalido informado' }, { status: 400 })
  }

  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  if (actorRole !== 'admin' && requestedSquadIds.some((squadId) => !manageableSquadIds.has(squadId))) {
    return NextResponse.json({ error: 'Sem permissao para vincular um ou mais squads' }, { status: 403 })
  }

  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  })

  if (error) {
    const message = error.message.toLowerCase()
    const status = message.includes('already') || message.includes('registered') ? 409 : 400
    return NextResponse.json({ error: error.message }, { status })
  }

  const createdUserId = data.user.id
  const { error: profileError } = await adminClient
    .from('profiles')
    .insert({ user_id: createdUserId, full_name: fullName, role })

  if (profileError) {
    await adminClient.auth.admin.deleteUser(createdUserId)
    return NextResponse.json({ error: profileError.message }, { status: 500 })
  }

  if (requestedSquadIds.length > 0) {
    const { error: membershipError } = await adminClient
      .from('squad_members')
      .insert(
        requestedSquadIds.map((squadId) => ({
          user_id: createdUserId,
          squad_id: squadId,
          role: getMembershipRoleForAppRole(role),
        }))
      )

    if (membershipError) {
      await adminClient.from('profiles').delete().eq('user_id', createdUserId)
      await adminClient.auth.admin.deleteUser(createdUserId)
      return NextResponse.json({ error: membershipError.message }, { status: 500 })
    }
  }

  await writeAuditEvent(adminClient, {
    actor: {
      userId: user.id,
      email: user.email,
      name: profile?.full_name,
      role: actorRole,
    },
    action: 'user.created',
    entityType: 'user',
    entityId: createdUserId,
    targetUserId: createdUserId,
    squadId: requestedSquadIds.length === 1 ? requestedSquadIds[0] : undefined,
    metadata: {
      targetEmail: email,
      targetName: fullName,
      targetRole: role,
      assignedSquadIds: requestedSquadIds,
      createdBySupervisor: actorRole === 'supervisor',
    },
    request: getAuditRequestContext(request),
  })

  return NextResponse.json({ user: data.user }, { status: 201 })
}
export async function PATCH(request: NextRequest) {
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

  const actorRole = resolveAppRole(profile?.role, user.email)

  if (!canAccessUsersAdminPanel(actorRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = await request.json().catch(() => null) as {
    userId?: string
    fullName?: string
    squadIds?: string[]
    serviceResponsibleSquadIds?: string[]
  } | null

  const userId = body?.userId?.trim()
  const fullName = body?.fullName?.trim()
  const requestedSquadIds = Array.from(
    new Set(
      (body?.squadIds ?? [])
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )
  )
  const requestedServiceResponsibleSquadIds = Array.from(
    new Set(
      (body?.serviceResponsibleSquadIds ?? [])
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )
  )

  if (!userId || !fullName) {
    return NextResponse.json({ error: 'Campos obrigatorios nao preenchidos' }, { status: 400 })
  }

  const adminClient = createAdminClient()
  const [
    profileResponse,
    authResponse,
    allSquadsResponse,
    currentMembershipsResponse,
    currentServiceResponsiblesResponse,
  ] = await Promise.all([
    adminClient
      .from('profiles')
      .select('user_id, role')
      .eq('user_id', userId)
      .maybeSingle(),
    adminClient.auth.admin.listUsers(),
    adminClient
      .from('squads')
      .select('id, name')
      .order('name'),
    adminClient
      .from('squad_members')
      .select('squad_id, role')
      .eq('user_id', userId),
    adminClient
      .from('squad_service_responsibles')
      .select('squad_id')
      .eq('user_id', userId),
  ])

  if (profileResponse.error) {
    return NextResponse.json({ error: profileResponse.error.message }, { status: 500 })
  }

  if (!profileResponse.data) {
    return NextResponse.json({ error: 'Usuario nao encontrado' }, { status: 404 })
  }

  if (authResponse.error) {
    return NextResponse.json({ error: authResponse.error.message }, { status: 500 })
  }

  if (allSquadsResponse.error) {
    return NextResponse.json({ error: allSquadsResponse.error.message }, { status: 500 })
  }

  if (currentMembershipsResponse.error) {
    return NextResponse.json({ error: currentMembershipsResponse.error.message }, { status: 500 })
  }

  if (currentServiceResponsiblesResponse.error) {
    return NextResponse.json({ error: currentServiceResponsiblesResponse.error.message }, { status: 500 })
  }

  const targetEmail =
    authResponse.data.users.find((authUser) => authUser.id === userId)?.email ?? null
  const targetRole = resolveAppRole(profileResponse.data.role, targetEmail)

  if (!canEditTargetUser(actorRole, targetRole)) {
    return NextResponse.json({ error: 'Sem permissao para editar este usuario' }, { status: 403 })
  }

  const manageableSquads =
    actorRole === 'admin'
      ? allSquadsResponse.data ?? []
      : await fetchManagedSquads(adminClient, user.id, user.email)

  const manageableSquadIds = new Set(manageableSquads.map((squad) => squad.id))
  const allSquadIds = new Set((allSquadsResponse.data ?? []).map((squad) => squad.id))

  if (requestedSquadIds.some((squadId) => !allSquadIds.has(squadId))) {
    return NextResponse.json({ error: 'Squad invalido informado' }, { status: 400 })
  }

  if (requestedServiceResponsibleSquadIds.some((squadId) => !allSquadIds.has(squadId))) {
    return NextResponse.json({ error: 'Squad responsavel invalido informado' }, { status: 400 })
  }

  if (
    actorRole !== 'admin' &&
    requestedSquadIds.some((squadId) => !manageableSquadIds.has(squadId))
  ) {
    return NextResponse.json({ error: 'Sem permissao para vincular um ou mais squads' }, { status: 403 })
  }

  if (
    actorRole !== 'admin' &&
    requestedServiceResponsibleSquadIds.some((squadId) => !manageableSquadIds.has(squadId))
  ) {
    return NextResponse.json({ error: 'Sem permissao para definir responsavel neste squad' }, { status: 403 })
  }

  const currentMemberships = currentMembershipsResponse.data ?? []
  const currentMembershipsBySquadId = new Map(
    currentMemberships
      .filter((membership) => typeof membership.squad_id === 'string' && membership.squad_id.length > 0)
      .map((membership) => [membership.squad_id as string, membership.role ?? null])
  )

  const preservedSquadIds =
    actorRole === 'admin'
      ? []
      : Array.from(currentMembershipsBySquadId.keys()).filter(
          (squadId) => !manageableSquadIds.has(squadId)
        )

  const finalSquadIds = Array.from(new Set([...preservedSquadIds, ...requestedSquadIds]))
  const desiredSquadIds = new Set(finalSquadIds)
  const requestedSquadIdSet = new Set(requestedSquadIds)
  const currentSquadIds = Array.from(currentMembershipsBySquadId.keys())
  const defaultMembershipRole =
    targetRole === 'leader' || targetRole === 'supervisor' ? 'leader' : 'agent'

  if (requestedServiceResponsibleSquadIds.some((squadId) => !requestedSquadIdSet.has(squadId))) {
    return NextResponse.json(
      { error: 'O responsavel precisa estar vinculado ao squad selecionado.' },
      { status: 400 }
    )
  }

  const currentServiceResponsibleSquadIds = (currentServiceResponsiblesResponse.data ?? [])
    .map((row) => row.squad_id)
    .filter((squadId): squadId is string => typeof squadId === 'string' && squadId.length > 0)
  const currentServiceResponsibleSquadIdSet = new Set(currentServiceResponsibleSquadIds)
  const scopedCurrentServiceResponsibleSquadIds =
    actorRole === 'admin'
      ? currentServiceResponsibleSquadIds
      : currentServiceResponsibleSquadIds.filter((squadId) => manageableSquadIds.has(squadId))
  const serviceResponsibleSquadIdsToDelete = scopedCurrentServiceResponsibleSquadIds.filter(
    (squadId) => !requestedServiceResponsibleSquadIds.includes(squadId)
  )
  const serviceResponsibleSquadIdsToInsert = requestedServiceResponsibleSquadIds.filter(
    (squadId) => !currentServiceResponsibleSquadIdSet.has(squadId)
  )

  const squadIdsToDelete = currentSquadIds.filter((squadId) => !desiredSquadIds.has(squadId))
  const squadIdsToInsert = finalSquadIds.filter((squadId) => !currentMembershipsBySquadId.has(squadId))

  const { error: updateProfileError } = await adminClient
    .from('profiles')
    .update({ full_name: fullName })
    .eq('user_id', userId)

  if (updateProfileError) {
    return NextResponse.json({ error: updateProfileError.message }, { status: 500 })
  }

  if (squadIdsToDelete.length > 0) {
    const { error: deleteMembershipError } = await adminClient
      .from('squad_members')
      .delete()
      .eq('user_id', userId)
      .in('squad_id', squadIdsToDelete)

    if (deleteMembershipError) {
      return NextResponse.json({ error: deleteMembershipError.message }, { status: 500 })
    }
  }

  if (squadIdsToInsert.length > 0) {
    const { error: insertMembershipError } = await adminClient
      .from('squad_members')
      .insert(
        squadIdsToInsert.map((squadId) => ({
          user_id: userId,
          squad_id: squadId,
          role: defaultMembershipRole,
        }))
      )

    if (insertMembershipError) {
      return NextResponse.json({ error: insertMembershipError.message }, { status: 500 })
    }
  }

  if (serviceResponsibleSquadIdsToDelete.length > 0) {
    const { error: deleteServiceResponsibleError } = await adminClient
      .from('squad_service_responsibles')
      .delete()
      .eq('user_id', userId)
      .in('squad_id', serviceResponsibleSquadIdsToDelete)

    if (deleteServiceResponsibleError) {
      return NextResponse.json({ error: deleteServiceResponsibleError.message }, { status: 500 })
    }
  }

  if (serviceResponsibleSquadIdsToInsert.length > 0) {
    const { error: insertServiceResponsibleError } = await adminClient
      .from('squad_service_responsibles')
      .insert(
        serviceResponsibleSquadIdsToInsert.map((squadId) => ({
          user_id: userId,
          squad_id: squadId,
          selected_by: user.id,
        }))
      )

    if (insertServiceResponsibleError) {
      return NextResponse.json({ error: insertServiceResponsibleError.message }, { status: 400 })
    }
  }

  await writeAuditEvent(adminClient, {
    actor: {
      userId: user.id,
      email: user.email,
      name: profile?.full_name,
      role: actorRole,
    },
    action: 'user.updated',
    entityType: 'user',
    entityId: userId,
    targetUserId: userId,
    metadata: {
      targetEmail,
      targetName: fullName,
      targetRole,
      addedSquadIds: squadIdsToInsert,
      removedSquadIds: squadIdsToDelete,
      finalSquadIds,
      addedServiceResponsibleSquadIds: serviceResponsibleSquadIdsToInsert,
      removedServiceResponsibleSquadIds: serviceResponsibleSquadIdsToDelete,
      requestedServiceResponsibleSquadIds,
    },
    request: getAuditRequestContext(request),
  })

  return NextResponse.json({ success: true })
}
