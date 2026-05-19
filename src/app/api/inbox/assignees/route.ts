import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUseAgentInboxApi, resolveAppRole } from '@/lib/auth/roles'
import { fetchAccessibleSquadIds } from '@/lib/auth/squad-access'
import { getSupportAccountQueryIds, normalizeSupportAccountId } from '@/lib/support-accounts'
import {
  fetchServiceResponsibleRoster,
  getRosterSquadIds,
  getUserServiceResponsibleSquadIds,
  type ServiceResponsibleRoster,
} from '@/lib/inbox/service-responsibles'
import type { InboxAssigneeMember } from '@/lib/inbox/queries'

type AdminClient = ReturnType<typeof createAdminClient>

type SquadIdRow = {
  id?: string | null
  squad_id?: string | null
}

type SupportAccountFilterableQuery<T> = {
  eq: (column: string, value: string) => T
  in: (column: string, values: string[]) => T
}

function applySupportAccountFilter<T extends SupportAccountFilterableQuery<T>>(
  query: T,
  selectedSupportAccountId: string
): T {
  const supportAccountIds = getSupportAccountQueryIds(selectedSupportAccountId)

  return supportAccountIds.length === 1
    ? query.eq('support_account_id', supportAccountIds[0])
    : query.in('support_account_id', supportAccountIds)
}

type SquadMemberRow = {
  squad_id: string
  user_id: string
  role: string | null
  profiles:
    | { user_id: string; full_name: string | null; role?: string | null }
    | Array<{ user_id: string; full_name: string | null; role?: string | null }>
    | null
  squads:
    | { id: string; name: string | null }
    | Array<{ id: string; name: string | null }>
    | null
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function normalizeRolePriority(role: string | null): number {
  if (role === 'supervisor') return 4
  if (role === 'leader') return 3
  if (role === 'agent') return 1
  return 0
}

function mergeMemberRole(currentRole: string | null, nextRole: string | null): string | null {
  return normalizeRolePriority(nextRole) > normalizeRolePriority(currentRole)
    ? nextRole
    : currentRole
}

async function fetchFallbackSquadIds(admin: AdminClient): Promise<string[]> {
  const { data, error } = await admin
    .from('squads')
    .select('id')
    .order('name')

  if (error) {
    throw error
  }

  return ((data ?? []) as SquadIdRow[])
    .map((row) => row.id)
    .filter((squadId): squadId is string => Boolean(squadId))
}

async function fetchSupportAccountSquadIds(
  admin: AdminClient,
  supportAccountId: string,
  accessibleSquadIds: string[] | null
): Promise<string[]> {
  let query = applySupportAccountFilter(
    admin
      .from('conversations')
      .select('squad_id')
      .eq('status', 'open')
      .limit(1000),
    supportAccountId
  )

  if (accessibleSquadIds !== null) {
    query = query.in('squad_id', accessibleSquadIds)
  }

  const { data, error } = await query
  if (error) {
    throw error
  }

  return Array.from(
    new Set(
      ((data ?? []) as SquadIdRow[])
        .map((row) => row.squad_id)
        .filter((squadId): squadId is string => Boolean(squadId))
    )
  )
}

async function resolveTargetSquadIds(
  admin: AdminClient,
  options: {
    requestedSquadFilter: string
    supportAccountId: string
    accessibleSquadIds: string[] | null
  }
): Promise<string[]> {
  if (options.requestedSquadFilter !== 'ALL') {
    return [options.requestedSquadFilter]
  }

  const supportAccountSquadIds = await fetchSupportAccountSquadIds(
    admin,
    options.supportAccountId,
    options.accessibleSquadIds
  )

  if (supportAccountSquadIds.length > 0) {
    return supportAccountSquadIds
  }

  if (options.accessibleSquadIds !== null) {
    return options.accessibleSquadIds
  }

  return fetchFallbackSquadIds(admin)
}

function normalizeMembers(
  rows: SquadMemberRow[],
  serviceResponsibleRoster: ServiceResponsibleRoster
): InboxAssigneeMember[] {
  const membersByUserId = new Map<string, InboxAssigneeMember>()
  const rosterSquadIds = getRosterSquadIds(serviceResponsibleRoster)

  for (const row of rows) {
    if (
      rosterSquadIds.has(row.squad_id) &&
      serviceResponsibleRoster.get(row.squad_id)?.has(row.user_id) !== true
    ) {
      continue
    }

    const profile = firstRelation(row.profiles)
    const squad = firstRelation(row.squads)
    const fullName = profile?.full_name?.trim() || 'Atendente'
    const squadName = squad?.name?.trim()
    const effectiveRole = mergeMemberRole(row.role, profile?.role ?? null)
    const current = membersByUserId.get(row.user_id)
    const serviceResponsibleSquadIds = getUserServiceResponsibleSquadIds(
      row.user_id,
      [row.squad_id],
      serviceResponsibleRoster
    )

    if (!current) {
      membersByUserId.set(row.user_id, {
        userId: row.user_id,
        fullName,
        role: effectiveRole,
        squadIds: [row.squad_id],
        squadNames: squadName ? [squadName] : [],
        isServiceResponsible: serviceResponsibleSquadIds.length > 0,
        serviceResponsibleSquadIds,
      })
      continue
    }

    if (!current.squadIds.includes(row.squad_id)) {
      current.squadIds.push(row.squad_id)
    }

    if (squadName && !current.squadNames.includes(squadName)) {
      current.squadNames.push(squadName)
    }

    current.role = mergeMemberRole(current.role, effectiveRole)

    for (const serviceResponsibleSquadId of serviceResponsibleSquadIds) {
      if (!current.serviceResponsibleSquadIds?.includes(serviceResponsibleSquadId)) {
        current.serviceResponsibleSquadIds = [
          ...(current.serviceResponsibleSquadIds ?? []),
          serviceResponsibleSquadId,
        ]
      }
    }

    current.isServiceResponsible =
      current.isServiceResponsible === true || serviceResponsibleSquadIds.length > 0
  }

  return Array.from(membersByUserId.values()).sort((left, right) =>
    left.fullName.localeCompare(right.fullName, 'pt-BR')
  )
}

export async function GET(request: Request) {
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

  if (!canUseAgentInboxApi(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const requestedSquadFilter = searchParams.get('squadFilter') ?? 'ALL'
  const scope = searchParams.get('scope') === 'OWN' ? 'OWN' : 'ALL'
  const supportAccountId = normalizeSupportAccountId(searchParams.get('supportAccountId'))
  const admin = createAdminClient()

  try {
    const accessibleSquadIds = await fetchAccessibleSquadIds(admin, user.id, role, {
      userEmail: user.email,
      supervisorScope: scope,
    })

    if (accessibleSquadIds !== null && accessibleSquadIds.length === 0) {
      return NextResponse.json([])
    }

    if (
      requestedSquadFilter !== 'ALL' &&
      accessibleSquadIds !== null &&
      !accessibleSquadIds.includes(requestedSquadFilter)
    ) {
      return NextResponse.json([])
    }

    const targetSquadIds = await resolveTargetSquadIds(admin, {
      requestedSquadFilter,
      supportAccountId,
      accessibleSquadIds,
    })

    if (targetSquadIds.length === 0) {
      return NextResponse.json([])
    }

    const [membersResponse, serviceResponsibleRoster] = await Promise.all([
      admin
        .from('squad_members')
        .select(
          'squad_id, user_id, role, profiles!squad_members_profile_fkey(user_id, full_name, role), squads!squad_members_squad_id_fkey(id, name)'
        )
        .in('squad_id', targetSquadIds),
      fetchServiceResponsibleRoster(admin, targetSquadIds),
    ])

    if (membersResponse.error) {
      return NextResponse.json({ error: membersResponse.error.message }, { status: 500 })
    }

    const members = normalizeMembers(
      (membersResponse.data ?? []) as unknown as SquadMemberRow[],
      serviceResponsibleRoster
    )

    if (role === 'agent') {
      return NextResponse.json(members.filter((member) => member.userId === user.id))
    }

    return NextResponse.json(members)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao carregar responsaveis.' },
      { status: 500 }
    )
  }
}
