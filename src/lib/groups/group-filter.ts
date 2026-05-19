import { getGroupDisplayName } from '@/lib/group-utils'

export type GroupListFilter = 'attention' | 'unlinked' | 'linked' | 'all'
export type GroupRoutingIssueKind = 'missing_squad' | 'missing_monday'

type SearchableGroup = {
  name: string | null
  phone: string
  default_squad_id: string | null
  linked_squads?: Array<{ id: string; name: string }>
  monday_interaction_links?: Array<{ squad_id: string }>
  is_shared_support_group?: boolean
}

function normalizeSearchValue(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function compactSearchValue(value: string | null | undefined): string {
  return normalizeSearchValue(value).replace(/[^\p{L}\p{N}]+/gu, '')
}

function tokenizeSearchValue(value: string | null | undefined): string[] {
  return normalizeSearchValue(value)
    .split(/[^\p{L}\p{N}]+/gu)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !['de', 'da', 'do', 'das', 'dos', 'e'].includes(token))
}

const GENERIC_MARKETPLACE_TOKENS = new Set([
  'elevate',
  'mercado',
  'livre',
  'mercadolivre',
  'shopee',
  'tiktok',
  'adscale',
  'shop',
])

function getSearchTokenWeight(token: string): number {
  return GENERIC_MARKETPLACE_TOKENS.has(token) ? 0.35 : 1
}

function getSearchMatchRank(displayName: string, phone: string, search: string): number | null {
  const normalizedDisplayName = normalizeSearchValue(displayName)
  const normalizedPhone = normalizeSearchValue(phone)
  const compactDisplayName = compactSearchValue(displayName)
  const compactPhone = compactSearchValue(phone)
  const normalizedSearch = normalizeSearchValue(search)
  const compactSearch = compactSearchValue(search)

  if (!normalizedSearch || !compactSearch) {
    return null
  }

  if (
    normalizedDisplayName.startsWith(normalizedSearch) ||
    compactDisplayName.startsWith(compactSearch)
  ) {
    return 0
  }

  const displayTokens = tokenizeSearchValue(displayName)
  if (displayTokens.some((token) => token.startsWith(normalizedSearch))) {
    return 1
  }

  if (
    normalizedDisplayName.includes(normalizedSearch) ||
    compactDisplayName.includes(compactSearch)
  ) {
    return 2
  }

  if (
    normalizedPhone.startsWith(normalizedSearch) ||
    compactPhone.startsWith(compactSearch)
  ) {
    return 3
  }

  if (
    normalizedPhone.includes(normalizedSearch) ||
    compactPhone.includes(compactSearch)
  ) {
    return 4
  }

  const searchTokens = tokenizeSearchValue(search)
  if (searchTokens.length === 0) {
    return null
  }

  const phoneTokens = tokenizeSearchValue(phone)
  const candidateTokens = [...displayTokens, ...phoneTokens]

  const matchedTokens = searchTokens.filter((searchToken) =>
    candidateTokens.some(
      (candidateToken) =>
        candidateToken.includes(searchToken) || searchToken.includes(candidateToken)
    )
  )

  if (searchTokens.length <= 2) {
    return matchedTokens.length === searchTokens.length ? 5 : null
  }

  const weightedScore = matchedTokens.reduce(
    (total, token) => total + getSearchTokenWeight(token),
    0
  )

  return weightedScore >= 1.6 ? 6 : null
}

function getLinkedSquadIds(group: SearchableGroup): string[] {
  return Array.from(new Set([
    ...(group.default_squad_id ? [group.default_squad_id] : []),
    ...(group.linked_squads ?? []).map((squad) => squad.id),
  ].filter(Boolean)))
}

export function getGroupRoutingIssueKind(group: SearchableGroup): GroupRoutingIssueKind | null {
  if (group.is_shared_support_group) {
    return null
  }

  const linkedSquadIds = getLinkedSquadIds(group)
  if (linkedSquadIds.length === 0) {
    return 'missing_squad'
  }

  const mondaySquadIds = new Set((group.monday_interaction_links ?? []).map((link) => link.squad_id))
  return linkedSquadIds.some((squadId) => !mondaySquadIds.has(squadId))
    ? 'missing_monday'
    : null
}

export function groupHasMondayRoutingIssue(group: SearchableGroup): boolean {
  return getGroupRoutingIssueKind(group) !== null
}

export function filterVisibleGroups<T extends SearchableGroup>(
  groups: T[],
  search: string,
  filter: GroupListFilter
): T[] {
  const normalizedSearch = normalizeSearchValue(search)

  if (normalizedSearch) {
    return groups
      .map((group) => {
      const displayName = getGroupDisplayName(group.name, group.phone)
      const phone = group.phone

        return {
          group,
          displayName,
          rank: getSearchMatchRank(displayName, phone, normalizedSearch),
        }
      })
      .filter((result): result is { group: T; displayName: string; rank: number } => result.rank !== null)
      .sort((left, right) =>
        left.rank - right.rank ||
        left.displayName.localeCompare(right.displayName, 'pt-BR', { sensitivity: 'base' })
      )
      .map((result) => result.group)
  }

  if (filter === 'attention') {
    return groups.filter(groupHasMondayRoutingIssue)
  }

  if (filter === 'unlinked') {
    return groups.filter((group) => (group.linked_squads?.length ?? 0) === 0 && !group.default_squad_id)
  }

  if (filter === 'linked') {
    return groups.filter((group) => (group.linked_squads?.length ?? 0) > 0 || Boolean(group.default_squad_id))
  }

  return groups
}
