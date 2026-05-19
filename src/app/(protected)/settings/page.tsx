import { redirect } from 'next/navigation'
import Link from 'next/link'
import { SlidersHorizontal } from 'lucide-react'
import { canManageGroups, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { AutomationFailureCenterCard } from '@/components/settings/automation-failure-center-card'
import { AutomationHealthCard } from '@/components/settings/automation-health-card'
import { AutomationReprocessCard } from '@/components/settings/automation-reprocess-card'
import { BrandAssetsCard } from '@/components/settings/brand-assets-card'
import {
  ElevaterTeamLinksCard,
  type ElevaterTeamLink,
  type ElevaterTeamLinkSquad,
  type ElevaterTeamLinkSupportAccount,
} from '@/components/settings/elevater-team-links-card'
import {
  MondayDemandRoutesCard,
  type MondayDemandRoute,
  type MondayDemandRouteSquad,
} from '@/components/settings/monday-demand-routes-card'
import { MondayCommandTemplateCard } from '@/components/settings/monday-command-template-card'
import { MondayDemandLogsCard } from '@/components/settings/monday-demand-logs-card'
import { VisualSettingsCard } from '@/components/settings/visual-settings-card'
import { SUPPORT_ACCOUNT_OPTIONS } from '@/lib/support-accounts'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const admin = createAdminClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fromUntyped = (tableName: string) => admin.from(tableName as never) as any
  const [profileResponse, squadsResponse, demandRoutesResponse, elevaterTeamLinksResponse] = await Promise.all([
    supabase
      .from('profiles')
      .select('role')
      .eq('user_id', user.id)
      .single(),
    admin
      .from('squads')
      .select('id, name')
      .order('name'),
    admin
      .from('monday_demand_responsible_boards')
      .select('id, squad_id, person_name, aliases, monday_board_id, enabled, squads(id, name)')
      .order('person_name'),
    fromUntyped('elevater_team_links')
      .select('id, team_id, team_name, marketplace, marketplace_key, contact_id, group_phone, squad_id, support_account_id, enabled')
      .order('team_name'),
  ])
  const role = resolveAppRole(profileResponse.data?.role, user.email)
  const canManageMondayRoutes = canManageGroups(role)
  const squads = ((squadsResponse.data ?? []) as Array<{ id: string; name: string }>)
    .map((squad) => ({
      id: squad.id,
      name: squad.name,
    })) satisfies MondayDemandRouteSquad[]
  const mondayDemandRoutes = ((demandRoutesResponse.data ?? []) as Array<{
    id: string
    squad_id: string
    person_name: string
    aliases: string[] | null
    monday_board_id: string
    enabled: boolean
    squads: { id: string; name: string } | Array<{ id: string; name: string }> | null
  }>)
    .map((route) => {
      const squad = Array.isArray(route.squads) ? route.squads[0] ?? null : route.squads

      return {
        id: route.id,
        squadId: route.squad_id,
        squadName: squad?.name ?? 'Squad',
        personName: route.person_name,
        aliases: route.aliases ?? [],
        mondayBoardId: route.monday_board_id,
        enabled: route.enabled,
      }
    }) satisfies MondayDemandRoute[]

  const elevaterTeamLinks = ((elevaterTeamLinksResponse.data ?? []) as Array<{
    id: string
    team_id: string
    team_name: string
    marketplace: string | null
    marketplace_key: string
    contact_id: string | null
    group_phone: string | null
    squad_id: string | null
    support_account_id: string | null
    enabled: boolean
  }>).map((row) => ({
    id: row.id,
    teamId: row.team_id,
    teamName: row.team_name,
    marketplace: row.marketplace,
    marketplaceKey: row.marketplace_key,
    contactId: row.contact_id,
    groupPhone: row.group_phone,
    squadId: row.squad_id,
    supportAccountId: row.support_account_id,
    enabled: row.enabled,
  })) satisfies ElevaterTeamLink[]

  const elevaterTeamLinkSquads = squads satisfies ElevaterTeamLinkSquad[]
  const elevaterSupportAccounts = SUPPORT_ACCOUNT_OPTIONS.map((option) => ({
    id: option.id,
    slug: option.slug,
    displayName: option.name,
  })) satisfies ElevaterTeamLinkSupportAccount[]

  return (
    <div className="page-enter">
      <div className="pg-header">
        <div>
          <div className="pg-eyebrow">conta / preferencias</div>
          <h1 className="pg-title">CONFIGURACOES</h1>
          <p className="pg-sub">Ajuste o visual da interface e as metas dos teams.</p>
        </div>
      </div>

      <div className="pg-body settings-home-body">
        <section className="settings-card settings-team-entry-card">
          <div className="settings-card-kicker">Teams</div>
          <h2 className="settings-card-title">Configuracoes por team</h2>
          <p className="settings-copy">
            Ajuste metas, limites e blocos da dashboard de cada team em uma tela propria.
          </p>
          <Link className="settings-action settings-action-primary" href="/settings/teams">
            <SlidersHorizontal size={16} aria-hidden="true" />
            Abrir configuracoes dos teams
          </Link>
        </section>
        <AutomationHealthCard />
        <AutomationFailureCenterCard />
        <MondayDemandLogsCard />
        <MondayDemandRoutesCard
          squads={squads}
          routes={mondayDemandRoutes}
          canManage={canManageMondayRoutes}
        />
        <ElevaterTeamLinksCard
          squads={elevaterTeamLinkSquads}
          supportAccounts={elevaterSupportAccounts}
          links={elevaterTeamLinks}
          canManage={canManageMondayRoutes}
        />
        <AutomationReprocessCard />
        <MondayCommandTemplateCard />
        <BrandAssetsCard />
        <VisualSettingsCard />
      </div>
    </div>
  )
}
