import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { AppRole } from './roles'
import {
  getHeadTransferTargetsForEmail,
  normalizeHeadTransferSquadName,
} from '@/lib/inbox/head-transfer'

type AppSupabaseClient = SupabaseClient<Database>
type MembershipRow = { squad_id: string | null }
type MembershipResponse = { data?: MembershipRow[] | null; error?: { message?: string } | null }
type MembershipMaybeSingleResponse = { data?: MembershipRow | null; error?: { message?: string } | null }
type MembershipAccessResponse = {
  data?: MembershipRow | Record<string, unknown> | null
  error?: { message?: string } | null
}
type SquadIdentity = { id: string; name: string }
type MembershipSquadRow = {
  squads: SquadIdentity | SquadIdentity[] | null
}
type MembershipSquadResponse = {
  data?: MembershipSquadRow[] | null
  error?: { message?: string } | null
}
type FetchAccessibleSquadIdsOptions = {
  userEmail?: string | null
  supervisorScope?: 'ALL' | 'OWN'
}

function normalizeMembershipRows(data: MembershipRow[] | MembershipRow | null | undefined): string[] {
  const rows = Array.isArray(data) ? data : data ? [data] : []

  return Array.from(
    new Set(
      rows
        .map((membership) => membership.squad_id)
        .filter((squadId): squadId is string => typeof squadId === 'string' && squadId.length > 0)
    )
  )
}

function normalizeSquadRows(rows: MembershipSquadRow[] | null | undefined): SquadIdentity[] {
  return Array.from(
    new Map(
      (rows ?? [])
        .map((membership) => {
          const relatedSquads = membership.squads
          return Array.isArray(relatedSquads) ? relatedSquads[0] ?? null : relatedSquads ?? null
        })
        .filter((squad): squad is SquadIdentity => Boolean(squad))
        .map((squad) => [squad.id, squad])
    ).values()
  )
}

export async function fetchManagedSquads(
  supabase: AppSupabaseClient,
  userId: string,
  userEmail?: string | null
): Promise<SquadIdentity[]> {
  const membershipResponse = await supabase
    .from('squad_members')
    .select('squads!squad_members_squad_id_fkey(id, name)')
    .eq('user_id', userId) as MembershipSquadResponse

  if (membershipResponse?.error) {
    throw membershipResponse.error
  }

  const membershipSquads = normalizeSquadRows(membershipResponse?.data)
  const headTransferTargets = getHeadTransferTargetsForEmail(userEmail)

  if (headTransferTargets.length === 0) {
    return membershipSquads
  }

  const targetSquadNames = new Set(
    headTransferTargets.map((target) => normalizeHeadTransferSquadName(target.squadName))
  )

  const { data: allSquads, error } = await supabase
    .from('squads')
    .select('id, name')
    .order('name')

  if (error) {
    throw error
  }

  const mappedHeadSquads = (allSquads ?? []).filter((squad) =>
    targetSquadNames.has(normalizeHeadTransferSquadName(squad.name))
  )

  return Array.from(
    new Map(
      [...membershipSquads, ...mappedHeadSquads].map((squad) => [squad.id, squad])
    ).values()
  )
}

export async function fetchAccessibleSquadIds(
  supabase: AppSupabaseClient,
  userId: string,
  role: AppRole,
  options: FetchAccessibleSquadIdsOptions = {}
): Promise<string[] | null> {
  if (role === 'admin') {
    return null
  }

  if (role === 'supervisor') {
    if (options.supervisorScope === 'OWN') {
      return (await fetchManagedSquads(supabase, userId, options.userEmail)).map((squad) => squad.id)
    }

    return null
  }

  const query = supabase
    .from('squad_members')
    .select('squad_id')
    .eq('user_id', userId)

  const response = await query as MembershipResponse

  if (response?.error) {
    throw response.error
  }

  if (Array.isArray(response?.data)) {
    return normalizeMembershipRows(response.data)
  }

  const queryWithMaybeSingle = query as unknown as {
    maybeSingle?: () => Promise<MembershipMaybeSingleResponse>
  }

  if (typeof queryWithMaybeSingle.maybeSingle === 'function') {
    const singleResponse = await queryWithMaybeSingle.maybeSingle()

    if (singleResponse?.error) {
      throw singleResponse.error
    }

    return normalizeMembershipRows(singleResponse?.data)
  }

  return []
}

export function canAccessSquad(
  accessibleSquadIds: string[] | null,
  squadId: string | null | undefined
): boolean {
  if (accessibleSquadIds === null) {
    return true
  }

  if (!squadId) {
    return false
  }

  return accessibleSquadIds.includes(squadId)
}

export async function userHasSquadAccess(
  supabase: AppSupabaseClient,
  userId: string,
  role: AppRole,
  squadId: string | null | undefined,
  options: FetchAccessibleSquadIdsOptions = {}
): Promise<boolean> {
  if (role === 'admin') {
    return true
  }

  if (role === 'supervisor') {
    if (options.supervisorScope !== 'OWN') {
      return true
    }

    if (!squadId) {
      return false
    }

    const managedSquadIds = (await fetchManagedSquads(supabase, userId, options.userEmail)).map(
      (squad) => squad.id
    )
    return managedSquadIds.includes(squadId)
  }

  if (!squadId) {
    return false
  }

  const { data, error } = await supabase
    .from('squad_members')
    .select('squad_id')
    .eq('squad_id', squadId)
    .eq('user_id', userId)
    .maybeSingle() as MembershipAccessResponse

  if (error) {
    throw error
  }

  if (!data) {
    return false
  }

  if ('squad_id' in data && typeof data.squad_id === 'string') {
    return data.squad_id === squadId
  }

  return true
}

export async function userHasConversationAccess(
  supabase: AppSupabaseClient,
  userId: string,
  role: AppRole,
  conversation: {
    squad_id: string | null | undefined
    contact_id: string | null | undefined
    assigned_user_id?: string | null | undefined
  },
  options: FetchAccessibleSquadIdsOptions = {}
): Promise<boolean> {
  const hasSquadAccess = await userHasSquadAccess(
    supabase,
    userId,
    role,
    conversation.squad_id,
    options
  )

  if (!hasSquadAccess) {
    return false
  }

  return true
}
