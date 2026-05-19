import { describe, expect, it } from 'vitest'
import { filterSupervisorOwnConversations, isSupervisorOwnConversation } from './supervisor-own-scope'
import type { ConversationWithContact } from '@/types/inbox'

function createConversation(
  id: string,
  phone: string | null
): ConversationWithContact {
  return {
    id,
    status: 'open',
    squad_id: 'jaguar-id',
    last_inbound_at: null,
    last_outbound_at: null,
    unread_count: 0,
    contact: phone
      ? {
          id: `contact-${id}`,
          name: id,
          phone,
          avatar_url: null,
        }
      : null,
    squad: {
      id: 'jaguar-id',
      name: 'Jaguar',
    },
    last_message: [],
  }
}

describe('supervisor-own-scope', () => {
  it('allows any conversation that belongs to the supervisor accessible squads', () => {
    expect(isSupervisorOwnConversation('5511999999999')).toBe(true)
    expect(isSupervisorOwnConversation('5511999999999@s.whatsapp.net')).toBe(true)
    expect(isSupervisorOwnConversation('120363422835024985-group')).toBe(true)
    expect(isSupervisorOwnConversation('120363422835024985@g.us')).toBe(true)
    expect(isSupervisorOwnConversation(null)).toBe(false)
  })

  it('keeps linked group conversations visible in the supervisor own inbox', () => {
    const conversations = [
      createConversation('private-1', '5511999999999'),
      createConversation('group-1', '120363422835024985-group'),
      createConversation('private-2', '5511888888888@s.whatsapp.net'),
      createConversation('missing-contact', null),
    ]

    expect(filterSupervisorOwnConversations(conversations).map((conversation) => conversation.id)).toEqual([
      'private-1',
      'group-1',
      'private-2',
    ])
  })
})
