'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import type { DashboardComparisonRow } from './dashboard-comparison-charts'

type DashboardComparisonChartsLazyProps = {
  data: DashboardComparisonRow[]
  targetMinutes: number
  activeUserId?: string
}

type IdleRuntime = typeof globalThis & {
  requestIdleCallback?: (
    callback: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void,
    options?: { timeout?: number }
  ) => number
  cancelIdleCallback?: (handle: number) => void
}

const DashboardComparisonCharts = dynamic(
  () => import('./dashboard-comparison-charts').then((mod) => mod.DashboardComparisonCharts),
  {
    ssr: false,
    loading: () => <DashboardChartsFallback />,
  }
)

function DashboardChartsFallback() {
  return (
    <section className="ops-chart-grid" aria-label="Carregando graficos">
      <article className="ops-chart-card ops-chart-card--wide">
        <div className="ops-chart-head">
          <div>
            <span>Graficos</span>
            <h3>Preparando leitura comparativa</h3>
          </div>
        </div>
        <div className="ops-chart-empty">Carregando graficos sem travar a dashboard...</div>
      </article>
    </section>
  )
}

export function DashboardComparisonChartsLazy(props: DashboardComparisonChartsLazyProps) {
  const [canLoadCharts, setCanLoadCharts] = useState(false)

  useEffect(() => {
    const runtime = globalThis as IdleRuntime

    if (!runtime.requestIdleCallback || !runtime.cancelIdleCallback) {
      const timeoutId = globalThis.setTimeout(() => setCanLoadCharts(true), 350)
      return () => globalThis.clearTimeout(timeoutId)
    }

    const idleId = runtime.requestIdleCallback(
      () => setCanLoadCharts(true),
      { timeout: 1200 }
    )

    return () => runtime.cancelIdleCallback?.(idleId)
  }, [])

  return canLoadCharts ? <DashboardComparisonCharts {...props} /> : <DashboardChartsFallback />
}
