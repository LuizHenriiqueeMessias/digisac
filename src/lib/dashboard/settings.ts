import type { Database } from '@/types/database'

type DashboardSettingsRow = Database['public']['Tables']['squad_dashboard_settings']['Row']

export type SquadDashboardSettings = {
  squadId: string | null
  targetFirstResponseMinutes: number
  warningOpenPerMember: number
  criticalOpenPerMember: number
  warningFailedMessages: number
  criticalFailedMessages: number
  showResponseTimeCard: boolean
  showOpenConversationsCard: boolean
  showSlaTriggeredCard: boolean
  showSlaActiveCard: boolean
  showCharts: boolean
  showAgentRanking: boolean
}

export const DEFAULT_SQUAD_DASHBOARD_SETTINGS: SquadDashboardSettings = {
  squadId: null,
  targetFirstResponseMinutes: 30,
  warningOpenPerMember: 8,
  criticalOpenPerMember: 14,
  warningFailedMessages: 1,
  criticalFailedMessages: 3,
  showResponseTimeCard: true,
  showOpenConversationsCard: true,
  showSlaTriggeredCard: true,
  showSlaActiveCard: true,
  showCharts: true,
  showAgentRanking: true,
}

function numberOrDefault(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function integerOrDefault(value: unknown, fallback: number): number {
  return Math.round(numberOrDefault(value, fallback))
}

function booleanOrDefault(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function normalizeSquadDashboardSettings(
  row?: Partial<DashboardSettingsRow> | null
): SquadDashboardSettings {
  const warningOpenPerMember = Math.max(
    0,
    numberOrDefault(row?.warning_open_per_member, DEFAULT_SQUAD_DASHBOARD_SETTINGS.warningOpenPerMember)
  )
  const criticalOpenPerMember = Math.max(
    warningOpenPerMember,
    numberOrDefault(row?.critical_open_per_member, DEFAULT_SQUAD_DASHBOARD_SETTINGS.criticalOpenPerMember)
  )
  const warningFailedMessages = Math.max(
    0,
    integerOrDefault(row?.warning_failed_messages, DEFAULT_SQUAD_DASHBOARD_SETTINGS.warningFailedMessages)
  )
  const criticalFailedMessages = Math.max(
    warningFailedMessages,
    integerOrDefault(row?.critical_failed_messages, DEFAULT_SQUAD_DASHBOARD_SETTINGS.criticalFailedMessages)
  )

  return {
    squadId: row?.squad_id ?? null,
    targetFirstResponseMinutes: Math.min(
      1440,
      Math.max(
        1,
        integerOrDefault(
          row?.target_first_response_minutes,
          DEFAULT_SQUAD_DASHBOARD_SETTINGS.targetFirstResponseMinutes
        )
      )
    ),
    warningOpenPerMember,
    criticalOpenPerMember,
    warningFailedMessages,
    criticalFailedMessages,
    showResponseTimeCard: booleanOrDefault(
      row?.show_response_time_card,
      DEFAULT_SQUAD_DASHBOARD_SETTINGS.showResponseTimeCard
    ),
    showOpenConversationsCard: booleanOrDefault(
      row?.show_open_conversations_card,
      DEFAULT_SQUAD_DASHBOARD_SETTINGS.showOpenConversationsCard
    ),
    showSlaTriggeredCard: booleanOrDefault(
      row?.show_sla_triggered_card,
      DEFAULT_SQUAD_DASHBOARD_SETTINGS.showSlaTriggeredCard
    ),
    showSlaActiveCard: booleanOrDefault(
      row?.show_sla_active_card,
      DEFAULT_SQUAD_DASHBOARD_SETTINGS.showSlaActiveCard
    ),
    showCharts: booleanOrDefault(row?.show_charts, DEFAULT_SQUAD_DASHBOARD_SETTINGS.showCharts),
    showAgentRanking: booleanOrDefault(
      row?.show_agent_ranking,
      DEFAULT_SQUAD_DASHBOARD_SETTINGS.showAgentRanking
    ),
  }
}

export function createDefaultSquadDashboardSettings(squadId: string): SquadDashboardSettings {
  return {
    ...DEFAULT_SQUAD_DASHBOARD_SETTINGS,
    squadId,
  }
}

export function formatDashboardMinutes(minutes: number): string {
  if (minutes < 60) {
    return `${minutes}m`
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60

  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`
}
