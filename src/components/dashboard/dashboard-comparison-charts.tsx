'use client'

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  type TooltipProps,
  XAxis,
  YAxis,
} from 'recharts'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
} from '@/components/ui/chart'

export type DashboardComparisonRow = {
  userId: string
  agentName: string
  sentMessages: number
  customerResponses: number
  waitingClients: number
  lateClients: number
  failedMessages: number
  assignedOpenClients: number
  avgMinutes: number | null
}

interface DashboardComparisonChartsProps {
  data: DashboardComparisonRow[]
  targetMinutes: number
  activeUserId?: string
}

const responseConfig = {
  sentMessages: { label: 'Enviadas', color: 'rgba(212, 255, 71, 0.88)' },
  customerResponses: { label: 'Clientes responderam', color: 'rgba(87, 217, 133, 0.88)' },
}

const riskConfig = {
  waitingClients: { label: 'Aguardando', color: 'rgba(255, 170, 51, 0.88)' },
  lateClients: { label: 'Atrasadas', color: 'rgba(255, 60, 47, 0.88)' },
  failedMessages: { label: 'Falhas', color: 'rgba(255, 106, 94, 0.88)' },
}

const timeConfig = {
  avgMinutes: { label: 'Tempo medio', color: 'rgba(87, 217, 133, 0.88)' },
}

const tooltipSeriesConfig = {
  ...responseConfig,
  ...riskConfig,
  ...timeConfig,
}

type TooltipSeriesKey = keyof typeof tooltipSeriesConfig

function shortName(value: string): string {
  return value.split(' ')[0]?.trim() || value
}

function formatMinutes(value: number | null): string {
  if (value === null) {
    return '--'
  }

  const minutes = Math.floor(value)
  const seconds = Math.round((value - minutes) * 60)
  return `${minutes}m ${seconds}s`
}

function resolveSeriesFill(
  isActive: boolean,
  activeColor: string,
  inactiveColor: string
): string {
  return isActive ? activeColor : inactiveColor
}

function resolveTooltipSeriesLabel(name: unknown): string {
  if (typeof name !== 'string') {
    return 'Metrica'
  }

  return tooltipSeriesConfig[name as TooltipSeriesKey]?.label ?? name
}

function formatTooltipValue(name: unknown, value: unknown): string {
  const numericValue = typeof value === 'number' ? value : Number(value ?? 0)
  const safeValue = Number.isFinite(numericValue) ? numericValue : 0

  switch (name) {
    case 'sentMessages':
      return `${safeValue} envio${safeValue === 1 ? '' : 's'}`
    case 'customerResponses':
      return `${safeValue} cliente${safeValue === 1 ? '' : 's'}`
    case 'waitingClients':
    case 'lateClients':
      return `${safeValue} cliente${safeValue === 1 ? '' : 's'}`
    case 'failedMessages':
      return `${safeValue} falha${safeValue === 1 ? '' : 's'}`
    case 'avgMinutes':
      return formatMinutes(typeof value === 'number' ? value : safeValue)
    default:
      return String(value ?? '--')
  }
}

function DashboardChartTooltip({ active, payload, label }: TooltipProps<number, string>) {
  const visibleItems = (payload ?? []).filter(
    (item) => item.type !== 'none' && item.value !== null && item.value !== undefined
  )

  if (!active || visibleItems.length === 0) {
    return null
  }

  return (
    <div className="ops-chart-tooltip">
      {typeof label === 'string' ? (
        <div className="ops-chart-tooltip-title">{label}</div>
      ) : null}

      <div className="ops-chart-tooltip-list">
        {visibleItems.map((item) => {
          const seriesKey =
            typeof item.name === 'string'
              ? item.name
              : typeof item.dataKey === 'string'
                ? item.dataKey
                : 'metric'
          const indicatorColor = item.color ?? item.payload?.fill ?? 'rgba(255, 255, 255, 0.4)'

          return (
            <div key={`${seriesKey}-${String(item.dataKey ?? item.value ?? 'value')}`} className="ops-chart-tooltip-row">
              <span className="ops-chart-tooltip-key">
                <span
                  className="ops-chart-tooltip-dot"
                  style={{ backgroundColor: indicatorColor }}
                  aria-hidden="true"
                />
                {resolveTooltipSeriesLabel(seriesKey)}
              </span>
              <span className="ops-chart-tooltip-value">
                {formatTooltipValue(seriesKey, item.value)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function DashboardComparisonCharts({
  data,
  targetMinutes,
  activeUserId,
}: DashboardComparisonChartsProps) {
  if (data.length === 0) {
    return (
      <section className="ops-chart-grid">
        <article className="ops-chart-card ops-chart-card--wide">
          <div className="ops-chart-head">
            <div>
              <span>Graficos</span>
              <h3>Comparativo indisponivel</h3>
            </div>
          </div>
          <div className="ops-chart-empty">
            Defina os responsaveis oficiais do squad para liberar os graficos por atendente.
          </div>
        </article>
      </section>
    )
  }

  const chartData = data.map((row) => ({
    ...row,
    label: shortName(row.agentName),
    avgMinutes: row.avgMinutes === null ? null : Number(row.avgMinutes.toFixed(1)),
    isActive: activeUserId ? row.userId === activeUserId : true,
  }))

  return (
    <section className="ops-chart-grid">
      <article className="ops-chart-card">
        <div className="ops-chart-head">
          <div>
            <span>Fluxo de respostas</span>
            <h3>Clientes respondendo e time enviando</h3>
          </div>
        </div>
        <div className="ops-chart-body">
          <ChartContainer config={responseConfig} className="ops-chart-canvas">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <ChartTooltip
                cursor={false}
                isAnimationActive={false}
                wrapperStyle={{ zIndex: 20 }}
                content={<DashboardChartTooltip />}
              />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar dataKey="sentMessages" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => (
                  <Cell
                    key={`sent-${row.userId}`}
                    fill={resolveSeriesFill(
                      row.isActive,
                      'rgba(212, 255, 71, 0.88)',
                      'rgba(212, 255, 71, 0.26)'
                    )}
                  />
                ))}
              </Bar>
              <Bar dataKey="customerResponses" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => (
                  <Cell
                    key={`response-${row.userId}`}
                    fill={resolveSeriesFill(
                      row.isActive,
                      'rgba(87, 217, 133, 0.88)',
                      'rgba(87, 217, 133, 0.24)'
                    )}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      </article>

      <article className="ops-chart-card">
        <div className="ops-chart-head">
          <div>
            <span>Pontos negativos</span>
            <h3>Fila, atraso e falha lado a lado</h3>
          </div>
        </div>
        <div className="ops-chart-body">
          <ChartContainer config={riskConfig} className="ops-chart-canvas">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <ChartTooltip
                cursor={false}
                isAnimationActive={false}
                wrapperStyle={{ zIndex: 20 }}
                content={<DashboardChartTooltip />}
              />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar dataKey="waitingClients" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => (
                  <Cell
                    key={`waiting-${row.userId}`}
                    fill={resolveSeriesFill(
                      row.isActive,
                      'rgba(255, 170, 51, 0.88)',
                      'rgba(255, 170, 51, 0.24)'
                    )}
                  />
                ))}
              </Bar>
              <Bar dataKey="lateClients" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => (
                  <Cell
                    key={`late-${row.userId}`}
                    fill={resolveSeriesFill(
                      row.isActive,
                      'rgba(255, 60, 47, 0.88)',
                      'rgba(255, 60, 47, 0.24)'
                    )}
                  />
                ))}
              </Bar>
              <Bar dataKey="failedMessages" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => (
                  <Cell
                    key={`failed-${row.userId}`}
                    fill={resolveSeriesFill(
                      row.isActive,
                      'rgba(255, 106, 94, 0.88)',
                      'rgba(255, 106, 94, 0.24)'
                    )}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      </article>

      <article className="ops-chart-card ops-chart-card--wide">
        <div className="ops-chart-head">
          <div>
            <span>Tempo de primeira resposta</span>
            <h3>Comparativo contra a meta do squad</h3>
          </div>
          <small>Meta: {targetMinutes}m</small>
        </div>
        <div className="ops-chart-body">
          <ChartContainer config={timeConfig} className="ops-chart-canvas">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                tickFormatter={(value: number) => `${Math.round(value)}m`}
                tick={{ fill: 'var(--t3)', fontSize: 11, fontFamily: 'var(--f-body)' }}
              />
              <ReferenceLine
                y={targetMinutes}
                stroke="rgba(255, 170, 51, 0.92)"
                strokeDasharray="6 6"
              />
              <ChartTooltip
                cursor={false}
                isAnimationActive={false}
                wrapperStyle={{ zIndex: 20 }}
                content={<DashboardChartTooltip />}
              />
              <Bar dataKey="avgMinutes" radius={[10, 10, 0, 0]} isAnimationActive={false}>
                {chartData.map((row) => {
                  const isAboveTarget = row.avgMinutes !== null && row.avgMinutes > targetMinutes
                  return (
                    <Cell
                      key={`time-${row.userId}`}
                      fill={resolveSeriesFill(
                        row.isActive,
                        isAboveTarget ? 'rgba(255, 60, 47, 0.88)' : 'rgba(87, 217, 133, 0.88)',
                        isAboveTarget ? 'rgba(255, 60, 47, 0.24)' : 'rgba(87, 217, 133, 0.24)'
                      )}
                    />
                  )
                })}
              </Bar>
            </BarChart>
          </ChartContainer>
        </div>
      </article>
    </section>
  )
}
