export type DataQualityConversationRow = {
  id: string
  contact_id: string
  squad_id: string
  support_account_id?: string | null
  status: string
  updated_at: string
  created_at: string
  last_inbound_at: string | null
  last_outbound_at: string | null
  contact: { id: string; name: string; phone: string | null } | null
  squad: { id: string; name: string } | null
}

export type DuplicateCleanupConversationRow = {
  id: string
  status: string
  updated_at: string
  created_at: string
}

export type DuplicateConversationGroup = {
  contactId: string
  squadId: string
  contactName: string
  contactPhone: string | null
  squadName: string
  count: number
  keepConversationId: string
  duplicateConversationIds: string[]
}

export type ZeroMessageConversationSample = {
  conversationId: string
  contactName: string
  contactPhone: string | null
  squadName: string
  updatedAt: string
  lastInboundAt: string | null
  lastOutboundAt: string | null
}

export type UnlinkedNamedGroupSample = {
  contactId: string
  contactName: string
  contactPhone: string | null
  linkedSquadName: string | null
  linkedConversationStatus: string | null
  updatedAt: string
}

export type DataQualitySnapshot = {
  generatedAt: string
  openConversations: number
  duplicateContactSquadPairs: number
  duplicateOpenConversationRows: number
  zeroDirectMessageOpenConversations: number
  unlinkedNamedGroups: number
  duplicateSamples: DuplicateConversationGroup[]
  zeroDirectMessageSamples: ZeroMessageConversationSample[]
  unlinkedNamedGroupSamples: UnlinkedNamedGroupSample[]
  error?: string
}

export type DuplicateConversationCleanupPlan = {
  keepConversationId: string | null
  closeConversationIds: string[]
  reason: 'ready' | 'not_duplicate' | 'no_open_conversation'
}

function getConversationTime(row: DuplicateCleanupConversationRow): number {
  const updatedTime = new Date(row.updated_at ?? row.created_at).getTime()
  if (!Number.isNaN(updatedTime)) {
    return updatedTime
  }

  const createdTime = new Date(row.created_at).getTime()
  return Number.isNaN(createdTime) ? 0 : createdTime
}

function getContactName(row: DataQualityConversationRow): string {
  return row.contact?.name?.trim() || 'Contato sem nome'
}

function getSquadName(row: DataQualityConversationRow): string {
  return row.squad?.name?.trim() || 'Squad desconhecido'
}

export function findDuplicateOpenConversations(
  rows: DataQualityConversationRow[]
): DuplicateConversationGroup[] {
  const groups = new Map<string, DataQualityConversationRow[]>()

  for (const row of rows) {
    const key = `${row.support_account_id ?? 'default'}:${row.contact_id}:${row.squad_id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }

  return Array.from(groups.values())
    .filter((group) => group.length > 1)
    .map((group) => {
      const sorted = [...group].sort((left, right) => getConversationTime(right) - getConversationTime(left))
      const keep = sorted[0]

      return {
        contactId: keep.contact_id,
        squadId: keep.squad_id,
        contactName: getContactName(keep),
        contactPhone: keep.contact?.phone ?? null,
        squadName: getSquadName(keep),
        count: sorted.length,
        keepConversationId: keep.id,
        duplicateConversationIds: sorted.slice(1).map((row) => row.id),
      }
    })
    .sort((left, right) => right.count - left.count || left.contactName.localeCompare(right.contactName))
}

export function buildDuplicateConversationCleanupPlan(
  rows: DuplicateCleanupConversationRow[],
  requestedKeepConversationId?: string | null
): DuplicateConversationCleanupPlan {
  const openRows = rows.filter((row) => row.status === 'open')

  if (openRows.length === 0) {
    return {
      keepConversationId: null,
      closeConversationIds: [],
      reason: 'no_open_conversation',
    }
  }

  const sorted = [...openRows].sort((left, right) => getConversationTime(right) - getConversationTime(left))
  const requestedKeep = requestedKeepConversationId
    ? sorted.find((row) => row.id === requestedKeepConversationId)
    : null
  const keep = requestedKeep ?? sorted[0]
  const closeConversationIds = sorted
    .filter((row) => row.id !== keep.id)
    .map((row) => row.id)

  if (closeConversationIds.length === 0) {
    return {
      keepConversationId: keep.id,
      closeConversationIds: [],
      reason: 'not_duplicate',
    }
  }

  return {
    keepConversationId: keep.id,
    closeConversationIds,
    reason: 'ready',
  }
}

export function buildZeroDirectMessageSamples(
  rows: DataQualityConversationRow[],
  messageCountByConversationId: Map<string, number>,
  sampleLimit: number
): ZeroMessageConversationSample[] {
  return rows
    .filter((row) => (messageCountByConversationId.get(row.id) ?? 0) === 0)
    .slice(0, sampleLimit)
    .map((row) => ({
      conversationId: row.id,
      contactName: getContactName(row),
      contactPhone: row.contact?.phone ?? null,
      squadName: getSquadName(row),
      updatedAt: row.updated_at,
      lastInboundAt: row.last_inbound_at,
      lastOutboundAt: row.last_outbound_at,
    }))
}

export function buildUnlinkedNamedGroupSamples(
  rows: UnlinkedNamedGroupSample[],
  sampleLimit: number
): UnlinkedNamedGroupSample[] {
  return rows.slice(0, sampleLimit)
}

export function buildDataQualitySnapshot(
  rows: DataQualityConversationRow[],
  messageCountByConversationId: Map<string, number>,
  options: {
    generatedAt?: string
    sampleLimit?: number
    unlinkedNamedGroupRows?: UnlinkedNamedGroupSample[]
    error?: string
  } = {}
): DataQualitySnapshot {
  const sampleLimit = options.sampleLimit ?? 8
  const duplicateGroups = findDuplicateOpenConversations(rows)
  const zeroDirectMessageOpenConversations = rows.filter(
    (row) => (messageCountByConversationId.get(row.id) ?? 0) === 0
  )
  const unlinkedNamedGroupRows = options.unlinkedNamedGroupRows ?? []

  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    openConversations: rows.length,
    duplicateContactSquadPairs: duplicateGroups.length,
    duplicateOpenConversationRows: duplicateGroups.reduce(
      (sum, group) => sum + group.duplicateConversationIds.length,
      0
    ),
    zeroDirectMessageOpenConversations: zeroDirectMessageOpenConversations.length,
    unlinkedNamedGroups: unlinkedNamedGroupRows.length,
    duplicateSamples: duplicateGroups.slice(0, sampleLimit),
    zeroDirectMessageSamples: buildZeroDirectMessageSamples(rows, messageCountByConversationId, sampleLimit),
    unlinkedNamedGroupSamples: buildUnlinkedNamedGroupSamples(unlinkedNamedGroupRows, sampleLimit),
    ...(options.error ? { error: options.error } : {}),
  }
}

export function buildEmptyDataQualitySnapshot(error?: string): DataQualitySnapshot {
  return {
    generatedAt: new Date().toISOString(),
    openConversations: 0,
    duplicateContactSquadPairs: 0,
    duplicateOpenConversationRows: 0,
    zeroDirectMessageOpenConversations: 0,
    unlinkedNamedGroups: 0,
    duplicateSamples: [],
    zeroDirectMessageSamples: [],
    unlinkedNamedGroupSamples: [],
    ...(error ? { error } : {}),
  }
}
