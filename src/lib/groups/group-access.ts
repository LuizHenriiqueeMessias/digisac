import {
  getHeadTransferTargetsForEmail,
  normalizeHeadTransferSquadName,
} from '@/lib/inbox/head-transfer'

export type GroupAccessSquad = {
  id: string
  name: string
}

export type GroupAccessMembershipRow = {
  squads: GroupAccessSquad | GroupAccessSquad[] | null
}

export function extractMembershipSquads(
  membershipData: GroupAccessMembershipRow[]
): GroupAccessSquad[] {
  return membershipData
    .map((membership) => {
      const relatedSquads = membership.squads
      return Array.isArray(relatedSquads) ? relatedSquads[0] ?? null : relatedSquads ?? null
    })
    .filter((squad): squad is GroupAccessSquad => Boolean(squad))
}

export function mergeUniqueSquads(squads: GroupAccessSquad[]): GroupAccessSquad[] {
  return Array.from(new Map(squads.map((squad) => [squad.id, squad])).values())
}

export function resolveManageableSquads(
  email: string | null | undefined,
  membershipSquads: GroupAccessSquad[],
  allSquads: GroupAccessSquad[],
  isAdmin: boolean
): GroupAccessSquad[] {
  if (isAdmin) {
    return allSquads
  }

  const headTargetNames = new Set(
    getHeadTransferTargetsForEmail(email).map((target) =>
      normalizeHeadTransferSquadName(target.squadName)
    )
  )

  if (headTargetNames.size === 0) {
    return membershipSquads
  }

  const headMappedSquads = allSquads.filter((squad) =>
    headTargetNames.has(normalizeHeadTransferSquadName(squad.name))
  )

  return mergeUniqueSquads([...membershipSquads, ...headMappedSquads])
}

export function canEditGroupAssignment(
  currentSquadId: string | null | undefined,
  manageableSquadIds: Set<string>,
  isAdmin: boolean
): boolean {
  return isAdmin || !currentSquadId || manageableSquadIds.has(currentSquadId)
}

export function canViewGroupInCatalog(
  groupSquadIds: string | Array<string | null | undefined> | null | undefined,
  manageableSquadIds: Set<string>,
  isAdmin: boolean,
  canManage: boolean
): boolean {
  if (isAdmin || canManage) {
    return true
  }

  const linkedSquadIds = Array.isArray(groupSquadIds)
    ? groupSquadIds.filter((squadId): squadId is string => Boolean(squadId))
    : groupSquadIds
      ? [groupSquadIds]
      : []

  return linkedSquadIds.length === 0 || linkedSquadIds.some((squadId) => manageableSquadIds.has(squadId))
}
