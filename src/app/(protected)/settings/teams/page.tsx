import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, BarChart3, SlidersHorizontal, UsersRound } from 'lucide-react'
import { canViewDashboard, resolveAppRole } from '@/lib/auth/roles'
import {
  getSquadDashboardSettings,
  getSquadOptions,
  getTeamMembers,
} from '@/lib/dashboard/queries'
import {
  createDefaultSquadDashboardSettings,
  formatDashboardMinutes,
} from '@/lib/dashboard/settings'
import { createClient } from '@/lib/supabase/server'
import { DashboardTeamSettingsForm } from '@/components/dashboard/dashboard-team-settings-form'

export const dynamic = 'force-dynamic'

interface TeamSettingsPageProps {
  searchParams: Promise<{ squad?: string }>
}

function roleCanManageDashboardSettings(role: string): boolean {
  return role === 'admin' || role === 'supervisor' || role === 'leader'
}

export default async function TeamSettingsPage({ searchParams }: TeamSettingsPageProps) {
  const { squad } = await searchParams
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
    .maybeSingle()

  const role = resolveAppRole(profile?.role, user.email)
  if (!canViewDashboard(role)) {
    redirect('/unauthorized')
  }

  const squadOptions = await getSquadOptions(supabase, user.id, role, user.email)
  const selectedSquad = squadOptions.find((option) => option.id === squad) ?? squadOptions[0]
  const selectedSquadId = selectedSquad?.id
  const settingsBySquadId = await getSquadDashboardSettings(
    supabase,
    squadOptions.map((option) => option.id)
  )
  const selectedSettings = selectedSquadId
    ? settingsBySquadId.get(selectedSquadId) ?? createDefaultSquadDashboardSettings(selectedSquadId)
    : null
  const selectedMembers = selectedSquadId
    ? await getTeamMembers(supabase, selectedSquadId)
    : []
  const canManage = roleCanManageDashboardSettings(role)

  return (
    <div className="page-enter team-settings-page">
      <div className="pg-header team-settings-hero">
        <div>
          <div className="pg-eyebrow">configuracoes / teams</div>
          <h1 className="pg-title">TEAMS</h1>
          <p className="pg-sub">
            Ajuste metas, limites e blocos da dashboard de cada team.
          </p>
        </div>
        <Link className="team-settings-hero-link" href="/dashboard">
          <BarChart3 size={16} aria-hidden="true" />
          Voltar para dashboard
        </Link>
      </div>

      <div className="pg-body team-settings-body">
        {squadOptions.length === 0 ? (
          <section className="team-settings-empty">
            <SlidersHorizontal size={20} aria-hidden="true" />
            <div>
              <strong>Nenhum team disponivel</strong>
              <p>Seu usuario ainda nao tem team vinculado para configurar.</p>
            </div>
          </section>
        ) : (
          <div className="team-settings-layout">
            <aside className="team-settings-sidebar" aria-label="Teams disponiveis">
              <div className="team-settings-sidebar-head">
                <span>Teams</span>
                <strong>{squadOptions.length}</strong>
              </div>

              <div className="team-settings-team-list">
                {squadOptions.map((option) => {
                  const settings = settingsBySquadId.get(option.id) ?? createDefaultSquadDashboardSettings(option.id)
                  const isActive = option.id === selectedSquadId

                  return (
                    <Link
                      key={option.id}
                      className={`team-settings-team-link ${isActive ? 'is-active' : ''}`}
                      href={`/settings/teams?squad=${encodeURIComponent(option.id)}`}
                    >
                      <span>{option.name}</span>
                      <small>Meta {formatDashboardMinutes(settings.targetFirstResponseMinutes)}</small>
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  )
                })}
              </div>
            </aside>

            <main className="team-settings-main">
              <section className="team-settings-summary">
                <div>
                  <span>Team selecionado</span>
                  <strong>{selectedSquad?.name}</strong>
                  <p>
                    {selectedMembers.length === 1
                      ? '1 membro vinculado.'
                      : `${selectedMembers.length} membros vinculados.`}
                  </p>
                </div>
                <div className="team-settings-summary-metrics">
                  <div>
                    <SlidersHorizontal size={16} aria-hidden="true" />
                    <span>Primeira resposta</span>
                    <strong>
                      {selectedSettings ? formatDashboardMinutes(selectedSettings.targetFirstResponseMinutes) : '--'}
                    </strong>
                  </div>
                  <div>
                    <UsersRound size={16} aria-hidden="true" />
                    <span>Carga</span>
                    <strong>
                      {selectedSettings
                        ? `${selectedSettings.warningOpenPerMember}/${selectedSettings.criticalOpenPerMember}`
                        : '--'}
                    </strong>
                  </div>
                </div>
              </section>

              {selectedSettings ? (
                <DashboardTeamSettingsForm
                  selectedSquad={selectedSquad}
                  settings={selectedSettings}
                  canManage={canManage}
                />
              ) : null}
            </main>
          </div>
        )}
      </div>
    </div>
  )
}
