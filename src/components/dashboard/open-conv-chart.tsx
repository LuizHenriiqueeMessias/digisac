'use client'

import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'

const chartConfig = {
  count: { label: 'Conversas', color: 'var(--lime)' },
}

interface OpenConvChartProps {
  data: Array<{ squadName: string; count: number }>
}

export function OpenConvChart({ data }: OpenConvChartProps) {
  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div>
          <div className="chart-card-title">Conversas abertas por team</div>
          <div className="chart-card-sub">Volume atual por team</div>
        </div>
      </div>
      <div className="chart-card-body">
        {data.length === 0 ? (
          <p className="dashboard-empty-copy">Sem conversas abertas para o filtro atual.</p>
        ) : (
          <ChartContainer config={chartConfig} className="dashboard-chart-canvas">
            <BarChart data={data} margin={{ left: 8, right: 16, top: 8, bottom: 8 }}>
              <CartesianGrid vertical={false} stroke="var(--b1)" />
              <XAxis
                dataKey="squadName"
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 10, fontFamily: 'var(--f-body)' }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
                tick={{ fill: 'var(--t3)', fontSize: 10, fontFamily: 'var(--f-body)' }}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="count" fill="var(--lime)" radius={[8, 8, 0, 0]} barSize={18} isAnimationActive={false} />
            </BarChart>
          </ChartContainer>
        )}
      </div>
    </div>
  )
}
