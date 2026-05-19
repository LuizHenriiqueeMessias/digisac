import type { AppRole } from '@/lib/auth/roles'
import type { InboxQuickFilter, InboxScope } from '@/lib/inbox/store'

type ResolveConversationQueryInboxScopeOptions = {
  userRole: AppRole
  inboxScope: InboxScope
  quickFilter: InboxQuickFilter
}

export function resolveConversationQueryInboxScope({
  userRole,
  inboxScope,
}: ResolveConversationQueryInboxScopeOptions): InboxScope {
  if (userRole !== 'supervisor') {
    return 'ALL'
  }

  return inboxScope
}
