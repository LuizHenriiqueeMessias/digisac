export type MondayInteractionResponsibleBoardSeed = {
  squadName: string
  responsibleName: string
  mondayBoardId: string
}

export type MondayInteractionResponsibleBoardOption = {
  id: string
  squad_id: string
  responsible_name: string
  monday_board_id: string
  enabled?: boolean
}

export const MONDAY_INTERACTION_RESPONSIBLE_BOARD_SEEDS: MondayInteractionResponsibleBoardSeed[] = [
  { squadName: 'Black Panther', responsibleName: 'Jessica', mondayBoardId: '18411032791' },
  { squadName: 'Black Panther', responsibleName: 'Maciel', mondayBoardId: '18411040891' },
  { squadName: 'Sphynx', responsibleName: 'Vinicius', mondayBoardId: '18411055202' },
  { squadName: 'Monkey', responsibleName: 'Bianca', mondayBoardId: '18411057214' },
  { squadName: 'Crow', responsibleName: 'Erick', mondayBoardId: '18411063064' },
  { squadName: 'Crow', responsibleName: 'Alexandre', mondayBoardId: '18411634305' },
  { squadName: 'Jaguar', responsibleName: 'Rafael', mondayBoardId: '18411064407' },
  { squadName: 'Jaguar', responsibleName: 'Gustavo', mondayBoardId: '18411087493' },
  { squadName: 'Fox', responsibleName: 'Yuri', mondayBoardId: '18411652701' },
]

export function makeFallbackMondayResponsibleBoardId(squadId: string, mondayBoardId: string) {
  return `fallback:${squadId}:${mondayBoardId}`
}

export function parseFallbackMondayResponsibleBoardId(value: string) {
  const match = /^fallback:([^:]+):([^:]+)$/.exec(value)

  if (!match) {
    return null
  }

  return {
    squadId: match[1],
    mondayBoardId: match[2],
  }
}

export function buildFallbackMondayResponsibleBoards(
  squads: Array<{ id: string; name: string }>
): MondayInteractionResponsibleBoardOption[] {
  const squadByName = new Map(
    squads.map((squad) => [squad.name.trim().toLowerCase(), squad])
  )

  return MONDAY_INTERACTION_RESPONSIBLE_BOARD_SEEDS.flatMap((seed) => {
    const squad = squadByName.get(seed.squadName.trim().toLowerCase())
    if (!squad) {
      return []
    }

    return [{
      id: makeFallbackMondayResponsibleBoardId(squad.id, seed.mondayBoardId),
      squad_id: squad.id,
      responsible_name: seed.responsibleName,
      monday_board_id: seed.mondayBoardId,
      enabled: true,
    }]
  })
}

export function findFallbackMondayResponsibleBoard(
  responsibleBoardId: string,
  squadId: string
): MondayInteractionResponsibleBoardOption | null {
  const parsed = parseFallbackMondayResponsibleBoardId(responsibleBoardId)

  if (!parsed || parsed.squadId !== squadId) {
    return null
  }

  const seed = MONDAY_INTERACTION_RESPONSIBLE_BOARD_SEEDS.find(
    (candidate) => candidate.mondayBoardId === parsed.mondayBoardId
  )

  if (!seed) {
    return null
  }

  return {
    id: responsibleBoardId,
    squad_id: squadId,
    responsible_name: seed.responsibleName,
    monday_board_id: seed.mondayBoardId,
    enabled: true,
  }
}
