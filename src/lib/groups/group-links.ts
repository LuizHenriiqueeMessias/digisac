export type GroupLinkedSquad = {
  id: string
  name: string
}

export type GroupSquadLinkRow = {
  contact_id: string
  squad_id: string
  squads?: GroupLinkedSquad | GroupLinkedSquad[] | null
}

function extractRelatedSquad(
  value: GroupLinkedSquad | GroupLinkedSquad[] | null | undefined
): GroupLinkedSquad | null {
  if (!value) {
    return null
  }

  return Array.isArray(value) ? (value[0] ?? null) : value
}

export function buildGroupLinkedSquadMap(
  rows: GroupSquadLinkRow[],
  allSquads: GroupLinkedSquad[] = []
): Map<string, GroupLinkedSquad[]> {
  const squadsById = new Map(allSquads.map((squad) => [squad.id, squad]))
  const linksByContact = new Map<string, GroupLinkedSquad[]>()

  for (const row of rows) {
    const relatedSquad = extractRelatedSquad(row.squads) ?? squadsById.get(row.squad_id) ?? null
    if (!relatedSquad) {
      continue
    }

    const current = linksByContact.get(row.contact_id) ?? []
    if (!current.some((squad) => squad.id === relatedSquad.id)) {
      current.push(relatedSquad)
      linksByContact.set(row.contact_id, current)
    }
  }

  return linksByContact
}

export function mergePrimaryAndLinkedSquads(
  primarySquadId: string | null | undefined,
  linkedSquads: GroupLinkedSquad[] | null | undefined,
  allSquads: GroupLinkedSquad[] = []
): GroupLinkedSquad[] {
  const squadsById = new Map(allSquads.map((squad) => [squad.id, squad]))
  const merged = new Map<string, GroupLinkedSquad>()

  if (primarySquadId) {
    const primarySquad = squadsById.get(primarySquadId)
    if (primarySquad) {
      merged.set(primarySquad.id, primarySquad)
    }
  }

  for (const squad of linkedSquads ?? []) {
    merged.set(squad.id, squad)
  }

  return Array.from(merged.values())
}

export function getGroupLinkedSquadIds(
  primarySquadId: string | null | undefined,
  linkedSquads: GroupLinkedSquad[] | null | undefined
): string[] {
  return Array.from(
    new Set(
      [
        primarySquadId?.trim() ?? null,
        ...(linkedSquads ?? []).map((squad) => squad.id),
      ].filter((squadId): squadId is string => Boolean(squadId))
    )
  )
}
