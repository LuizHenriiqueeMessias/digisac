import type { ConversationWithContact } from '@/types/inbox'
import type { AppRole } from '@/lib/auth/roles'

export const ASSIGNEE_FILTER_ALL = 'ALL'
export const ASSIGNEE_FILTER_UNASSIGNED = 'UNASSIGNED'

export function normalizeAssigneeFilter(value: string | null | undefined): string {
  const trimmed = value?.trim()

  if (!trimmed || trimmed === ASSIGNEE_FILTER_ALL) {
    return ASSIGNEE_FILTER_ALL
  }

  if (trimmed === ASSIGNEE_FILTER_UNASSIGNED) {
    return ASSIGNEE_FILTER_UNASSIGNED
  }

  return trimmed
}

export function isAssigneeFilterActive(value: string | null | undefined): boolean {
  return normalizeAssigneeFilter(value) !== ASSIGNEE_FILTER_ALL
}

export function resolveEffectiveAssigneeFilter(
  value: string | null | undefined,
  options: {
    role: AppRole
    userId: string
  }
): string {
  void options
  return normalizeAssigneeFilter(value)
}

export function filterConversationsByAssignee(
  conversations: ConversationWithContact[],
  assigneeFilter: string | null | undefined
): ConversationWithContact[] {
  const normalizedFilter = normalizeAssigneeFilter(assigneeFilter)

  if (normalizedFilter === ASSIGNEE_FILTER_ALL) {
    return conversations
  }

  if (normalizedFilter === ASSIGNEE_FILTER_UNASSIGNED) {
    return conversations.filter((conversation) => {
      const assignedUserIds = conversation.assigned_user_ids ?? []
      return assignedUserIds.length === 0 && !conversation.assigned_user_id
    })
  }

  return conversations.filter((conversation) => {
    const assignedUserIds = conversation.assigned_user_ids ?? []
    return assignedUserIds.includes(normalizedFilter) || conversation.assigned_user_id === normalizedFilter
  })
}
