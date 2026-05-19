import Link from 'next/link'
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  Database,
  FileWarning,
  Inbox,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import type {
  DashboardActionCenterState,
  DashboardActionKind,
} from '@/lib/dashboard/action-center'

const iconByKind: Record<DashboardActionKind, LucideIcon> = {
  conversation: Inbox,
  sla: ShieldAlert,
  team: UsersRound,
  agent: UserRound,
  failure: SendHorizontal,
  media: FileWarning,
  quality: Database,
  access: ShieldCheck,
  account: ShieldAlert,
  backlog: Archive,
  stable: CheckCircle2,
}

export function DashboardActionCenter({ state }: { state: DashboardActionCenterState }) {
  const StatusIcon = state.severity === 'stable' ? CheckCircle2 : AlertTriangle

  return (
    <section
      className={`dashboard-command-center dashboard-command-center--${state.severity}`}
      aria-label="Central de acao da dashboard"
    >
      <div className="dashboard-command-status">
        <span>Central de acao</span>
        <strong>{state.statusLabel}</strong>
        <p>{state.statusDetail}</p>
        <div className="dashboard-command-status-pill">
          <StatusIcon size={15} aria-hidden="true" />
          {state.severity === 'stable' ? 'Monitorar' : 'Agir agora'}
        </div>
      </div>

      <div className="dashboard-command-list">
        {state.items.map((item, index) => {
          const ItemIcon = iconByKind[item.kind]

          return (
            <Link
              key={item.id}
              className={`dashboard-command-item dashboard-command-item--${item.severity}`}
              href={item.href}
            >
              <span className="dashboard-command-rank">#{index + 1}</span>
              <span className="dashboard-command-icon">
                <ItemIcon size={17} aria-hidden="true" />
              </span>
              <span className="dashboard-command-copy">
                <small>{item.meta}</small>
                <strong>{item.title}</strong>
                <em>{item.detail}</em>
              </span>
              <span className="dashboard-command-cta">
                <small>{item.actionLabel}</small>
                <ArrowRight size={16} aria-hidden="true" />
              </span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
