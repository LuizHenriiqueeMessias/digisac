import 'server-only'

import type { createAdminClient } from '@/lib/supabase/admin'

type AdminClient = ReturnType<typeof createAdminClient>

export type ServiceResponsibleRow = {
  squad_id: string | null
  user_id: string | null
}

export type ServiceResponsibleRoster = Map<string, Set<string>>

export function isMissingServiceResponsiblesTable(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false

  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    (error.message ?? '').includes('squad_service_responsibles')
  )
}

export async function fetchServiceResponsibleRoster(
  admin: AdminClient,
  squadIds: string[]
): Promise<ServiceResponsibleRoster> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  const roster: ServiceResponsibleRoster = new Map()

  if (uniqueSquadIds.length === 0) {
    return roster
  }

  const { data, error } = await admin
    .from('squad_service_responsibles')
    .select('squad_id, user_id')
    .in('squad_id', uniqueSquadIds)
    .order('created_at', { ascending: true })

  if (error) {
    if (isMissingServiceResponsiblesTable(error)) {
      return roster
    }

    throw error
  }

  for (const row of (data ?? []) as ServiceResponsibleRow[]) {
    if (!row.squad_id || !row.user_id) {
      continue
    }

    const squadRoster = roster.get(row.squad_id) ?? new Set<string>()
    squadRoster.add(row.user_id)
    roster.set(row.squad_id, squadRoster)
  }

  return roster
}

export function getRosterSquadIds(roster: ServiceResponsibleRoster): Set<string> {
  return new Set(
    Array.from(roster.entries())
      .filter(([, userIds]) => userIds.size > 0)
      .map(([squadId]) => squadId)
  )
}

export function getUserServiceResponsibleSquadIds(
  userId: string,
  squadIds: string[],
  roster: ServiceResponsibleRoster
): string[] {
  return squadIds.filter((squadId) => roster.get(squadId)?.has(userId) === true)
}
