// src/app/(protected)/inbox/page.tsx
// RSC: prefetches user identity for InboxLayout client component.
// Squad visibility is enforced by RLS — no server-side filtering needed here.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { InboxLayout } from '@/components/inbox/InboxLayout'
import { resolveAppRole } from '@/lib/auth/roles'
import { normalizeSupportAccountId } from '@/lib/support-accounts'
import type { InboxQuickFilter } from '@/lib/inbox/store'

interface InboxPageProps {
  searchParams: Promise<{
    squad?: string
    filter?: string
    conversation?: string
    supportAccountId?: string
  }>
}

function normalizeQuickFilter(value: string | undefined): InboxQuickFilter | undefined {
  if (value === 'waiting' || value === 'late' || value === 'groups' || value === 'mine' || value === 'all') {
    return value
  }

  return undefined
}

export default async function InboxPage({ searchParams }: InboxPageProps) {
  const params = await searchParams
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  return (
    <InboxLayout
      userId={user.id}
      userEmail={user.email}
      userRole={role}
      currentUserDisplayName={profile?.full_name ?? null}
      initialSquadFilter={params.squad}
      initialQuickFilter={normalizeQuickFilter(params.filter)}
      initialConversationId={params.conversation}
      initialSupportAccountId={
        params.supportAccountId ? normalizeSupportAccountId(params.supportAccountId) : undefined
      }
    />
  )
}
