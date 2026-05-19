import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { canUseAgentInboxApi, resolveAppRole } from '@/lib/auth/roles'
import { fetchAccessibleSquadIds, fetchManagedSquads } from '@/lib/auth/squad-access'
import { dedupeConversationsByContactSquad } from '@/lib/inbox/conversation-search'
import {
  buildOperationSidebarSummary,
  createEmptyOperationSidebarSummary,
  OPERATION_SUMMARY_SCAN_LIMIT,
} from '@/lib/operations/sidebar-summary'
import { normalizeSupportAccountId } from '@/lib/support-accounts'
import type { ConversationWithContact } from '@/types/inbox'

const OPERATION_CONVERSATION_SELECT = `
  id,
  status,
  support_account_id,
  squad_id,
  created_at,
  updated_at,
  last_inbound_at,
  last_outbound_at,
  unread_count,
  contact:contacts(id, name, phone, avatar_url),
  squad:squads(id, name),
  last_message:messages(body, created_at, direction, media_type, media_url, edited_at, edited_by, edit_count, deleted_at, deleted_by, deleted_scope)
`

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const supportAccountId = normalizeSupportAccountId(searchParams.get('supportAccountId'))
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  if (!canUseAgentInboxApi(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const admin = createAdminClient()
  const supervisorManagedSquads =
    role === 'supervisor'
      ? await fetchManagedSquads(admin, user.id, user.email)
      : []
  const accessibleSquadIds =
    role === 'supervisor' && supervisorManagedSquads.length > 0
      ? supervisorManagedSquads.map((squad) => squad.id)
      : await fetchAccessibleSquadIds(admin, user.id, role, {
          userEmail: user.email,
        })

  if (accessibleSquadIds !== null && accessibleSquadIds.length === 0) {
    return NextResponse.json(createEmptyOperationSidebarSummary())
  }

  let query = admin
    .from('conversations')
    .select(OPERATION_CONVERSATION_SELECT)
    .eq('status', 'open')
    .eq('support_account_id', supportAccountId)
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false, referencedTable: 'messages' })
    .limit(1, { referencedTable: 'messages' })
    .limit(OPERATION_SUMMARY_SCAN_LIMIT)

  if (accessibleSquadIds !== null) {
    query = query.in('squad_id', accessibleSquadIds)
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const conversations = dedupeConversationsByContactSquad(
    (data ?? []) as unknown as ConversationWithContact[]
  )

  return NextResponse.json(buildOperationSidebarSummary(conversations))
}
