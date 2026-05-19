'use client'

import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'

const chartConfig = {
  avgMinutes: { label: 'Tempo medio (min)', color: 'var(--lime)' },
}

interface ResponseTimeChartProps {
  data: Array<{ agentName: string; avgMinutes: number }>
}

export function ResponseTimeChart({ data }: ResponseTimeChartProps) {
  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div>
          <div className="chart-card-title">Tempo medio de resposta</div>
          <div className="chart-card-sub">Por atendente</div>
        </div>
      </div>
      <div className="chart-card-body">
        {data.length === 0 ? (
          <p className="dashboard-empty-copy">Sem dados para o periodo selecionado.</p>
        ) : (
          <ChartContainer config={chartConfig} className="dashboard-chart-canvas">
            <BarChart layout="vertical" data={data} margin={{ left: 8, right: 16, top: 8, bottom: 8 }}>
              <CartesianGrid horizontal={false} stroke="var(--b1)" />
              <YAxis
                dataKey="agentName"
                type="category"
                tickLine={false}
                axisLine={false}
                width={112}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <XAxis
                type="number"
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => Math.round(v) + 'm'}
                tick={{ fill: 'var(--t3)', fontSize: 10, fontFamily: 'var(--f-body)' }}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="avgMinutes" fill="var(--lime)" radius={[0, 8, 8, 0]} barSize={10} isAnimationActive={false} />
            </BarChart>
          </ChartContainer>
        )}
      </div>
    </div>
  )
}
