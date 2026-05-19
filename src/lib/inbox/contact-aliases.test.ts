import { describe, expect, it } from 'vitest'
import {
  applyContactAliasesToConversation,
  applyContactAliasesToConversations,
} from './contact-aliases'
import type { ConversationWithContact } from '@/types/inbox'

function buildConversation(id: string, contactId: string, contactName: string): ConversationWithContact {
  return {
    id,
    status: 'open',
    squad_id: 'squad-1',
    last_inbound_at: null,
    last_outbound_at: null,
    unread_count: 0,
    contact: {
      id: contactId,
      name: contactName,
      phone: '5511999999999',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'Financeiro',
    },
    last_message: [],
  }
}

describe('contact-aliases', () => {
  it('overrides only the matching conversation contact name', () => {
    const conversation = buildConversation('conv-1', 'contact-1', 'Nome Global')

    expect(
      applyContactAliasesToConversation(conversation, {
        'contact-1': 'Nome Privado',
      }).contact?.name
    ).toBe('Nome Privado')
  })

  it('keeps conversations unchanged when there is no alias for that contact', () => {
    const conversation = buildConversation('conv-2', 'contact-2', 'Nome Global')

    expect(applyContactAliasesToConversation(conversation, {}).contact?.name).toBe('Nome Global')
  })

  it('applies aliases independently across a conversation list', () => {
    const conversations = [
      buildConversation('conv-1', 'contact-1', 'Ana'),
      buildConversation('conv-2', 'contact-2', 'Bruno'),
    ]

    const result = applyContactAliasesToConversations(conversations, {
      'contact-2': 'Bruno Financeiro',
    })

    expect(result[0].contact?.name).toBe('Ana')
    expect(result[1].contact?.name).toBe('Bruno Financeiro')
  })
})
