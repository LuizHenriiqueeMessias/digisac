import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { resolveAppRole } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { MemberTable } from '@/components/squads/member-table'
import { AddMemberForm } from '@/components/squads/add-member-form'

type Props = {
  params: Promise<{ id: string }>
}

export default async function SquadMembersPage({ params }: Props) {
  const { id: squadId } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profile?.role, user.email)
  const isAdmin = role === 'admin'
  const isLeader = role === 'leader' || role === 'supervisor'

  if (!isAdmin && !isLeader) {
    redirect('/unauthorized')
  }

  if (isLeader) {
    const { data: membership } = await supabase
      .from('squad_members')
      .select('id')
      .eq('squad_id', squadId)
      .eq('user_id', user.id)
      .single()

    if (!membership) {
      redirect('/unauthorized')
    }
  }

  const { data: squad } = await supabase
    .from('squads')
    .select('id, name')
    .eq('id', squadId)
    .single()

  if (!squad) {
    notFound()
  }

  const { data: members } = await supabase
    .from('squad_members')
    .select('*, profiles!squad_members_profile_fkey(user_id, full_name)')
    .eq('squad_id', squadId)
    .order('created_at')

  const availableUsers = isAdmin
    ? await (async () => {
        const { data: allProfiles } = await supabase
          .from('profiles')
          .select('user_id, full_name')
          .order('full_name')

        const memberUserIds = new Set(members?.map((m) => m.user_id) ?? [])
        return (allProfiles ?? [])
          .filter((p) => !memberUserIds.has(p.user_id))
      })()
    : []

  const backHref = isAdmin ? '/squads' : '/contacts'
  const backLabel = isAdmin ? 'Voltar para Squads' : 'Voltar'

  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">
            <Link href={backHref} style={{ color: 'var(--t3)', textDecoration: 'none', transition: 'color 120ms ease' }}>
              ← {backLabel}
            </Link>
          </div>
          <h1 className="pg-title">{squad.name} — Membros</h1>
        </div>
        {isAdmin && (
          <AddMemberForm squadId={squadId} availableUsers={availableUsers} />
        )}
      </div>

      <div className="pg-body">
        <MemberTable
          members={(members ?? []) as Parameters<typeof MemberTable>[0]['members']}
          squadId={squadId}
          readOnly={!isAdmin}
        />
      </div>
    </div>
  )
}
