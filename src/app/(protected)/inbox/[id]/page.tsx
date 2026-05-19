import { redirect } from 'next/navigation'
import { getContactDisplayName } from '@/lib/group-utils'
import { resolveAppRole } from '@/lib/auth/roles'
import { userHasConversationAccess } from '@/lib/auth/squad-access'
import { getContactAliasForUser } from '@/lib/inbox/contact-aliases'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { MessageThread } from '@/components/inbox/MessageThread'

interface ConversationPageProps {
  params: Promise<{ id: string }>
}

type ConversationContact = {
  id: string
  name: string | null
  phone: string
  avatar_url: string | null
}[]

type ConversationSquad = {
  name: string
}[]

export default async function ConversationPage({ params }: ConversationPageProps) {
  const { id: conversationId } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)

  const { data: conversation, error } = await supabase
    .from('conversations')
    .select('id, squad_id, contact_id, assigned_user_id, contact:contacts(id, name, phone, avatar_url), squad:squads(name)')
    .eq('id', conversationId)
    .single()

  if (error || !conversation) redirect('/inbox')
  if (!(await userHasConversationAccess(supabase, user.id, role, conversation))) redirect('/inbox')

  const contact = (conversation.contact as ConversationContact | null)?.[0] ?? null
  const squad = (conversation.squad as ConversationSquad | null)?.[0] ?? null
  const admin = createAdminClient()
  const contactAlias = await getContactAliasForUser(admin, user.id, contact?.id)
  const contactName = getContactDisplayName(contactAlias ?? contact?.name, contact?.phone)

  return (
    <div className="chat-mobile-page">
      <MessageThread
        key={conversation.id}
        userId={user.id}
        conversationId={conversation.id}
        squadId={conversation.squad_id}
        currentSquadName={squad?.name ?? null}
        contactName={contactName}
        contactAvatarUrl={contact?.avatar_url ?? null}
        contactPhone={contact?.phone ?? null}
        currentUserDisplayName={profile?.full_name ?? null}
        userRole={role}
        backHref="/inbox"
      />
    </div>
  )
}
