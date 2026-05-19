import { describe, expect, it } from 'vitest'
import {
  ASSIGNEE_FILTER_ALL,
  ASSIGNEE_FILTER_UNASSIGNED,
  filterConversationsByAssignee,
  normalizeAssigneeFilter,
  resolveEffectiveAssigneeFilter,
} from './assignee-filter'
import type { ConversationWithContact } from '@/types/inbox'

function makeConversation(
  id: string,
  assignedUserId: string | null,
  assignedUserIds?: string[]
): ConversationWithContact {
  return {
    id,
    status: 'open',
    squad_id: 'squad-1',
    assigned_user_id: assignedUserId,
    assigned_user_ids: assignedUserIds,
    last_inbound_at: null,
    last_outbound_at: null,
    unread_count: 0,
    contact: {
      id: `contact-${id}`,
      name: `Cliente ${id}`,
      phone: '5511999999999',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'Black Panther',
    },
    last_message: [],
  }
}

describe('assignee filter', () => {
  const conversations = [
    makeConversation('conv-bianca', 'user-bianca', ['user-bianca', 'user-yuri']),
    makeConversation('conv-yuri', 'user-yuri'),
    makeConversation('conv-open', null),
  ]

  it('normalizes empty values to all assignees', () => {
    expect(normalizeAssigneeFilter(null)).toBe(ASSIGNEE_FILTER_ALL)
    expect(normalizeAssigneeFilter('   ')).toBe(ASSIGNEE_FILTER_ALL)
  })

  it('keeps every conversation when the filter is all', () => {
    expect(filterConversationsByAssignee(conversations, ASSIGNEE_FILTER_ALL)).toHaveLength(3)
  })

  it('keeps only conversations without a responsible user', () => {
    expect(
      filterConversationsByAssignee(conversations, ASSIGNEE_FILTER_UNASSIGNED).map(
        (conversation) => conversation.id
      )
    ).toEqual(['conv-open'])
  })

  it('keeps conversations that include the selected attendant in multi-tags', () => {
    expect(
      filterConversationsByAssignee(conversations, 'user-yuri').map(
        (conversation) => conversation.id
      )
    ).toEqual(['conv-bianca', 'conv-yuri'])
  })

  it('lets common attendants open the full squad view when no responsible filter is active', () => {
    expect(
      resolveEffectiveAssigneeFilter(ASSIGNEE_FILTER_ALL, {
        role: 'agent',
        userId: 'user-bianca',
      })
    ).toBe(ASSIGNEE_FILTER_ALL)
  })

  it('keeps supervisor filters flexible', () => {
    expect(
      resolveEffectiveAssigneeFilter(ASSIGNEE_FILTER_ALL, {
        role: 'supervisor',
        userId: 'user-bianca',
      })
    ).toBe(ASSIGNEE_FILTER_ALL)
  })
})
