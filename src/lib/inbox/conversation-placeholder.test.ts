import { describe, expect, it } from 'vitest'
import { shouldReuseConversationPlaceholderData } from './conversation-placeholder'

describe('shouldReuseConversationPlaceholderData', () => {
  it('reuses data when only the fetch limit changes in the same view', () => {
    expect(
      shouldReuseConversationPlaceholderData(
        ['conversations', 'user-1', 'account-whatsapp', 'ALL', 'ALL', 80],
        ['conversations', 'user-1', 'account-whatsapp', 'ALL', 'ALL', 160]
      )
    ).toBe(true)
  })

  it('does not reuse WhatsApp data after switching to TikTok', () => {
    expect(
      shouldReuseConversationPlaceholderData(
        ['conversations', 'user-1', 'account-whatsapp', 'ALL', 'ALL', 80],
        ['conversations', 'user-1', 'account-tiktok', 'ALL', 'ALL', 80]
      )
    ).toBe(false)
  })

  it('does not reuse a different search view', () => {
    expect(
      shouldReuseConversationPlaceholderData(
        ['conversations', 'user-1', 'account-whatsapp', 'ALL', 'ALL', 80],
        ['conversations-search', 'user-1', 'account-whatsapp', 'ALL', 'ALL', 'fox', 80]
      )
    ).toBe(false)
  })
})
