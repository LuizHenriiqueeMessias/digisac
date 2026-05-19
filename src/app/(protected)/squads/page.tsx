import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { SquadTable } from '@/components/squads/squad-table'
import { SquadForm } from '@/components/squads/squad-form'
import { canManageSquads, canViewSquads, resolveAppRole } from '@/lib/auth/roles'

export const dynamic = 'force-dynamic'

export default async function SquadsPage() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const profileResponse = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profileResponse.data?.role, user.email)
  if (!canViewSquads(role)) redirect('/unauthorized')

  const canManage = canManageSquads(role)

  let squads = null
  if (canManage) {
    const { data } = await supabase
      .from('squads')
      .select('id, name, squad_members(count)')
      .order('name')
    squads = data
  } else {
    const { data: memberships } = await supabase
      .from('squad_members')
      .select('squad_id')
      .eq('user_id', user.id)

    const squadIds = (memberships ?? []).map((membership) => membership.squad_id)

    if (squadIds.length > 0) {
      const { data } = await supabase
        .from('squads')
        .select('id, name, squad_members(count)')
        .in('id', squadIds)
        .order('name')
      squads = data
    } else {
      squads = []
    }
  }

  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">configuração · equipes</div>
          <h1 className="pg-title">SQUADS</h1>
        </div>
        {canManage ? <SquadForm /> : null}
      </div>
      <div className="pg-body">
        <SquadTable squads={squads ?? []} canManage={canManage} />
      </div>
    </div>
  )
}
