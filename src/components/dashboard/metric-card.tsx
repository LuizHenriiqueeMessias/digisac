import type { ReactNode } from 'react'

interface MetricCardProps {
  label: string
  value: string
  variant?: 'small' | 'warn' | 'danger'
  sub?: string
  subClass?: string
  icon?: ReactNode
  helper?: string
}

export function MetricCard({ label, value, variant, sub, subClass, icon, helper }: MetricCardProps) {
  const valueClass = [
    'kpi-value',
    variant === 'small' ? 'small' : '',
    variant === 'warn' ? 'warn' : '',
    variant === 'danger' ? 'danger' : '',
  ].filter(Boolean).join(' ')

  const cardClass = [
    'kpi-cell',
    'dashboard-kpi-card',
    variant ? `dashboard-kpi-card--${variant}` : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={cardClass}>
      <div className="dashboard-kpi-topline">
        <div className="kpi-label">{label}</div>
        {icon && <div className="dashboard-kpi-icon">{icon}</div>}
      </div>
      <div className="dashboard-kpi-value-row">
        <div className={valueClass}>{value}</div>
      </div>
      {sub && <div className={`kpi-sub ${subClass || ''}`}>{sub}</div>}
      {helper && <div className="dashboard-kpi-helper">{helper}</div>}
    </div>
  )
}
