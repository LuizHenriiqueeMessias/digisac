import { unstable_noStore as noStore } from 'next/cache'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SquadFollowupCompliancePanel } from '@/components/dashboard/squad-followup-compliance-panel'
import { canViewDashboard, resolveAppRole } from '@/lib/auth/roles'
import { getSquadFollowupDashboardSnapshot } from '@/lib/dashboard/followup-compliance'
import { getSquadOptions } from '@/lib/dashboard/queries'
import { createClient } from '@/lib/supabase/server'
import {
  SUPPORT_ACCOUNT_COOKIE_KEY,
  getSupportAccountById,
  getSupportScopedSquads,
} from '@/lib/support-accounts'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type DashboardPageProps = {
  searchParams: Promise<{
    squad?: string
  }>
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  noStore()

  const params = await searchParams
  const cookieStore = await cookies()
  const selectedSupportAccount = getSupportAccountById(
    cookieStore.get(SUPPORT_ACCOUNT_COOKIE_KEY)?.value
  )
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const profileResponse = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  const role = resolveAppRole(profileResponse.data?.role, user.email)
  if (!canViewDashboard(role)) {
    redirect('/unauthorized')
  }

  const squadOptions = await getSquadOptions(supabase, user.id, role, user.email)
  const scopedSquads = getSupportScopedSquads(squadOptions, selectedSupportAccount.id)
  const selectedSquadId = scopedSquads.some((squad) => squad.id === params.squad)
    ? params.squad
    : scopedSquads[0]?.id

  const snapshot = await getSquadFollowupDashboardSnapshot(supabase, {
    squads: scopedSquads,
    selectedSquadId,
    supportAccountId: selectedSupportAccount.id,
  })

  return (
    <div className="dashboard-page dashboard-page--clean">
      <div className="dashboard-body ops-dashboard">
        <section className="dashboard-hero">
          <div>
            <div className="dashboard-section-heading">
              <span>KPI operacional</span>
            </div>
            <h1 className="pg-title">Toque manual por squad</h1>
            <p className="dashboard-hero-copy">
              Segunda, quarta e sexta ate 18h. So conta interacao humana saindo das
              contas oficiais do squad; entradas apos 12h viram N/A e feriados
              nacionais saem da cobranca.
            </p>
          </div>

          <div className="dashboard-scope-card">
            <span>Escopo ativo</span>
            <strong>
              {selectedSupportAccount.name} · {selectedSupportAccount.label}
            </strong>
            <small>
              {scopedSquads.length} squad{scopedSquads.length === 1 ? '' : 's'} visiveis
            </small>
          </div>
        </section>

        <SquadFollowupCompliancePanel
          snapshot={snapshot}
          selectedSquadId={selectedSquadId ?? null}
        />
      </div>
    </div>
  )
}
