import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Sidebar } from '@/components/layout/sidebar'
import { AppShellFrame } from '@/components/layout/AppShellFrame'
import { SupportAccountThemeBridge } from '@/components/layout/SupportAccountThemeBridge'
import { resolveAppRole } from '@/lib/auth/roles'
import { getHeadTransferTargetsForEmail } from '@/lib/inbox/head-transfer'

export const dynamic = 'force-dynamic'

type SidebarSquadMembershipRow = {
  squad: { name: string } | { name: string }[] | null
}

function buildSidebarSquadLabel(
  role: string,
  email: string | null | undefined,
  memberships: SidebarSquadMembershipRow[]
): string | null {
  if (role === 'admin' || role === 'supervisor') {
    return 'Todos os squads'
  }

  const squadNames = new Set<string>()

  for (const membership of memberships) {
    const squadRecord = Array.isArray(membership.squad) ? membership.squad[0] : membership.squad
    const squadName = squadRecord?.name?.trim()

    if (squadName) {
      squadNames.add(squadName)
    }
  }

  for (const target of getHeadTransferTargetsForEmail(email)) {
    if (target.squadName.trim()) {
      squadNames.add(target.squadName.trim())
    }
  }

  const resolvedSquads = [...squadNames]

  if (resolvedSquads.length === 0) {
    return null
  }

  if (resolvedSquads.length === 1) {
    return resolvedSquads[0]
  }

  return `${resolvedSquads[0]} +${resolvedSquads.length - 1}`
}

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const [profileResponse, membershipsResponse] = await Promise.all([
    supabase
      .from('profiles')
      .select('role, full_name')
      .eq('user_id', user.id)
      .single(),
    supabase
      .from('squad_members')
      .select('squad:squads(name)')
      .eq('user_id', user.id),
  ])

  const profile = profileResponse.data
  const memberships = membershipsResponse.data
  const userRole = resolveAppRole(profile?.role, user.email)
  const userName = profile?.full_name ?? ''

  const userSquadLabel = buildSidebarSquadLabel(userRole, user.email, (memberships ?? []) as SidebarSquadMembershipRow[])

  return (
    <AppShellFrame>
      <SupportAccountThemeBridge />
      <Sidebar role={userRole} userName={userName} userSquadLabel={userSquadLabel} />
      <main className="main">
        {children}
      </main>
    </AppShellFrame>
  )
}
