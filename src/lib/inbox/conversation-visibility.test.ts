import { describe, expect, it } from 'vitest'
import {
  filterEmptyConversations,
  filterPlaceholderGroupConversations,
  filterVisibleInboxConversations,
  isPlaceholderGroupConversation,
} from './conversation-visibility'
import type { ConversationWithContact } from '@/types/inbox'

function makeConversation(
  overrides: Partial<ConversationWithContact> = {}
): ConversationWithContact {
  return {
    id: 'conv-1',
    status: 'open',
    squad_id: 'squad-1',
    support_account_id: '00000000-0000-0000-0000-000000000002',
    created_at: '2026-04-15T12:00:00Z',
    updated_at: '2026-04-15T12:00:00Z',
    last_inbound_at: null,
    last_outbound_at: null,
    unread_count: 0,
    contact: {
      id: 'contact-1',
      name: 'Grupo',
      phone: '120363425092699213-group',
      avatar_url: null,
    },
    squad: {
      id: 'squad-1',
      name: 'TikTok',
    },
    last_message: [],
    ...overrides,
  }
}

describe('conversation visibility', () => {
  it('hides generic group placeholders without messages', () => {
    expect(isPlaceholderGroupConversation(makeConversation())).toBe(true)
    expect(filterPlaceholderGroupConversations([makeConversation()])).toEqual([])
  })

  it('keeps generic groups after they have real activity', () => {
    const conversation = makeConversation({
      last_message: [
        {
          body: 'boa tarde! Eu avisei',
          created_at: '2026-04-15T13:59:00Z',
          direction: 'inbound',
          media_type: null,
          media_url: null,
        },
      ],
    })

    expect(isPlaceholderGroupConversation(conversation)).toBe(false)
    expect(filterPlaceholderGroupConversations([conversation])).toEqual([conversation])
  })

  it('keeps named groups even before the first message', () => {
    const conversation = makeConversation({
      contact: {
        id: 'contact-1',
        name: 'SG Tiktok - helovascon',
        phone: '120363425092699213-group',
        avatar_url: null,
      },
    })

    expect(isPlaceholderGroupConversation(conversation)).toBe(false)
  })

  it('hides stale empty private conversations while keeping named groups available', () => {
    const emptyConversation = makeConversation({
      contact: {
        id: 'contact-1',
        name: 'Petala Beauty - Mercado Livre + Tiktok Shop',
        phone: '5511999999999',
        avatar_url: null,
      },
    })
    const activeConversation = makeConversation({
      id: 'conv-active',
      contact: {
        id: 'contact-2',
        name: 'Petala - Mercado Livre + Tiktok Shop',
        phone: '120363421745744545-group',
        avatar_url: null,
      },
    })

    expect(filterEmptyConversations([emptyConversation, activeConversation])).toEqual([
      activeConversation,
    ])
  })

  it('can keep empty private conversations for forward targets while still hiding group placeholders', () => {
    const emptyPrivateConversation = makeConversation({
      id: 'conv-private',
      contact: {
        id: 'contact-private',
        name: 'Cliente Privado',
        phone: '5511999999999',
        avatar_url: null,
      },
    })
    const placeholderGroup = makeConversation({
      id: 'conv-placeholder-group',
    })
    const emptyNamedGroup = makeConversation({
      id: 'conv-named-group',
      contact: {
        id: 'contact-group',
        name: 'Grupo Real',
        phone: '120363425092699213-group',
        avatar_url: null,
      },
    })

    expect(
      filterVisibleInboxConversations(
        [emptyPrivateConversation, placeholderGroup, emptyNamedGroup],
        { includeEmptyPrivateConversations: true }
      )
    ).toEqual([emptyPrivateConversation, emptyNamedGroup])
  })

  it('can keep named empty groups when they were explicitly returned by search', () => {
    const placeholderGroup = makeConversation({
      id: 'conv-placeholder-group',
    })
    const emptyNamedGroup = makeConversation({
      id: 'conv-bella',
      contact: {
        id: 'contact-bella',
        name: 'Bella Enxovais - Mercado Livre Elevate',
        phone: '120363421745744545-group',
        avatar_url: null,
      },
    })

    expect(
      filterVisibleInboxConversations(
        [placeholderGroup, emptyNamedGroup],
        { includeEmptySearchResults: true }
      )
    ).toEqual([emptyNamedGroup])
  })
})
