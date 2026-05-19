import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextRequest, NextResponse } from 'next/server'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { fetchConversationSquadMembers } from '@/lib/inbox/conversation-settings'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Step 1: Authenticate
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id: conversationId } = await params

  // Step 2: Use admin client for all DB ops — agents don't have RLS access to squad conversations
  const adminClient = createAdminClient()

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)

  const { data: conversation } = await adminClient
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id')
    .eq('id', conversationId)
    .single()

  if (!conversation) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  if (!(await userHasConversationAccess(adminClient, user.id, role, conversation, {
    userEmail: user.email,
  }))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  try {
    const members = await fetchConversationSquadMembers(adminClient, conversation.squad_id)
    return NextResponse.json(
      members.map((member) => ({
        userId: member.userId,
        fullName: member.fullName,
      })),
      { status: 200 }
    )
  } catch {
    return NextResponse.json({ error: 'Failed to fetch members' }, { status: 500 })
  }
}
