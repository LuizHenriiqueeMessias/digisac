'use client'

import { ChatLayout } from './ChatLayout'
import type { AppRole } from '@/lib/auth/roles'
import type { InboxQuickFilter } from '@/lib/inbox/store'

interface InboxLayoutProps {
  userId: string
  userEmail?: string | null
  userRole: AppRole
  currentUserDisplayName?: string | null
  initialSquadFilter?: string
  initialQuickFilter?: InboxQuickFilter
  initialConversationId?: string
  initialSupportAccountId?: string
}

export function InboxLayout({
  userId,
  userEmail = null,
  userRole,
  currentUserDisplayName = null,
  initialSquadFilter,
  initialQuickFilter,
  initialConversationId,
  initialSupportAccountId,
}: InboxLayoutProps) {
  return (
    <ChatLayout
      userId={userId}
      userEmail={userEmail}
      userRole={userRole}
      currentUserDisplayName={currentUserDisplayName}
      initialSquadFilter={initialSquadFilter}
      initialQuickFilter={initialQuickFilter}
      initialConversationId={initialConversationId}
      initialSupportAccountId={initialSupportAccountId}
    />
  )
}
