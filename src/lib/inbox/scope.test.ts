import { describe, expect, it } from 'vitest'
import { resolveConversationQueryInboxScope } from './scope'

describe('resolveConversationQueryInboxScope', () => {
  it('keeps supervisor selected scope when the mine quick filter is active', () => {
    expect(
      resolveConversationQueryInboxScope({
        userRole: 'supervisor',
        inboxScope: 'ALL',
        quickFilter: 'mine',
      })
    ).toBe('ALL')
  })

  it('uses the selected supervisor inbox scope outside the private quick filter', () => {
    expect(
      resolveConversationQueryInboxScope({
        userRole: 'supervisor',
        inboxScope: 'OWN',
        quickFilter: 'waiting',
      })
    ).toBe('OWN')

    expect(
      resolveConversationQueryInboxScope({
        userRole: 'supervisor',
        inboxScope: 'ALL',
        quickFilter: 'groups',
      })
    ).toBe('ALL')
  })

  it('always uses ALL scope for non-supervisor roles', () => {
    expect(
      resolveConversationQueryInboxScope({
        userRole: 'agent',
        inboxScope: 'OWN',
        quickFilter: 'mine',
      })
    ).toBe('ALL')

    expect(
      resolveConversationQueryInboxScope({
        userRole: 'admin',
        inboxScope: 'OWN',
        quickFilter: 'mine',
      })
    ).toBe('ALL')
  })
})
