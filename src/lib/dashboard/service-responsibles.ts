import type { TeamMemberPerformance } from './team-performance'

export const MAX_SQUAD_SERVICE_RESPONSIBLES = 999

export function normalizeSquadServiceResponsibleIds(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const ids: string[] = []

  for (const value of values) {
    const id = value?.trim()
    if (!id || seen.has(id)) {
      continue
    }

    seen.add(id)
    ids.push(id)
  }

  return ids
}

export function markSquadServiceResponsibleMembers<T extends { userId: string }>(
  members: T[],
  responsibleUserIds: string[]
): Array<T & { isServiceResponsible: boolean }> {
  const responsibleIds = new Set(responsibleUserIds)

  return members.map((member) => ({
    ...member,
    isServiceResponsible: responsibleIds.has(member.userId),
  }))
}

export function summarizeSquadServiceResponsiblePerformance(
  members: TeamMemberPerformance[]
): {
  selectedCount: number
  pendingConversations: number
  latePendingConversations: number
  sentMessages: number
  failedMessages: number
  customerResponses: number
} {
  return members
    .filter((member) => member.isServiceResponsible)
    .reduce(
      (summary, member) => ({
        selectedCount: summary.selectedCount + 1,
        pendingConversations: summary.pendingConversations + member.pendingConversations,
        latePendingConversations: summary.latePendingConversations + member.latePendingConversations,
        sentMessages: summary.sentMessages + member.sentMessages,
        failedMessages: summary.failedMessages + member.failedMessages,
        customerResponses: summary.customerResponses + member.customerResponses,
      }),
      {
        selectedCount: 0,
        pendingConversations: 0,
        latePendingConversations: 0,
        sentMessages: 0,
        failedMessages: 0,
        customerResponses: 0,
      }
    )
}
