'use client'

import { ChatWindow } from './ChatWindow'
import type { AppRole } from '@/lib/auth/roles'
import type { ConversationWithContact } from '@/types/inbox'

interface ConversationPanelProps {
  userId?: string
  conversation: ConversationWithContact | null
  userRole?: AppRole
}

export function ConversationPanel({
  userId = 'conversation-panel',
  conversation,
  userRole = 'agent',
}: ConversationPanelProps) {
  return <ChatWindow userId={userId} conversation={conversation} userRole={userRole} />
}
