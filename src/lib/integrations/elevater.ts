export const ELEVATER_ANALYSIS_STATUSES = [
  'attention',
  'entering_decline',
  'in_decline',
  'recovered',
] as const

export type ElevaterAnalysisStatus = typeof ELEVATER_ANALYSIS_STATUSES[number]

export type ElevaterAnalysisMessageInput = {
  clientName: string
  marketplace?: string | null
  status: ElevaterAnalysisStatus
  analysisDate: string
  reason: string
  resolutions: string[]
  metrics?: Record<string, unknown>
}

export type ElevaterGroupCandidateInput = {
  clientName: string
  marketplace?: string | null
  groupName?: string | null
  contactName?: string | null
}

const STATUS_LABELS: Record<ElevaterAnalysisStatus, string> = {
  attention: 'Atencao',
  entering_decline: 'Entrando em queda',
  in_decline: 'Em queda',
  recovered: 'Recuperada',
}

const MARKETPLACE_ALIASES: Record<string, string> = {
  ml: 'mercado-livre',
  meli: 'mercado-livre',
  'mercado livre': 'mercado-livre',
  mercadolivre: 'mercado-livre',
  shopee: 'shopee',
  amazon: 'amazon',
  amz: 'amazon',
  magalu: 'magalu',
  tiktok: 'tiktok',
  'tik tok': 'tiktok',
  'tiktok shop': 'tiktok-shop',
  adscale: 'adscale',
  'ad scale': 'adscale',
}

function normalizeComparableText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' e ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeCompactText(value: string | null | undefined): string {
  return normalizeComparableText(value).replace(/\s+/g, '')
}

export function normalizeElevaterMarketplaceKey(value: string | null | undefined): string {
  const normalized = normalizeComparableText(value)
  if (!normalized) return ''

  return MARKETPLACE_ALIASES[normalized] ?? normalized.replace(/\s+/g, '-')
}

export function normalizeElevaterStatus(value: string | null | undefined): ElevaterAnalysisStatus {
  const normalized = normalizeComparableText(value)
  const compact = normalizeCompactText(value)

  if (!normalized) {
    return 'attention'
  }

  if (/recuperad|recover|normaliz|estavel|stable/.test(compact)) {
    return 'recovered'
  }

  const mentionsDecline = /queda|declin|drop|fall|down|perda|pior/.test(compact)
  const mentionsEarlyStage = /entrando|inicio|risco|alerta|atencao|warning|tendencia|sinal/.test(compact)

  if (mentionsDecline && mentionsEarlyStage) {
    return 'entering_decline'
  }

  if (/emqueda|queda|decline|declinando|dropped|falling|down/.test(compact)) {
    return 'in_decline'
  }

  return 'attention'
}

export function getElevaterStatusLabel(status: ElevaterAnalysisStatus): string {
  return STATUS_LABELS[status] ?? STATUS_LABELS.attention
}

function formatAnalysisDate(value: string): string {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed)
}

function formatMetricValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'boolean') return value ? 'sim' : 'nao'

  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function formatMetrics(metrics: Record<string, unknown> | null | undefined): string[] {
  return Object.entries(metrics ?? {})
    .map(([key, value]) => {
      const label = key
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      const formattedValue = formatMetricValue(value)
      return label && formattedValue ? `- ${label}: ${formattedValue}` : null
    })
    .filter((line): line is string => Boolean(line))
    .slice(0, 6)
}

export function buildElevaterAnalysisMessage(input: ElevaterAnalysisMessageInput): string {
  const marketplace = input.marketplace?.trim()
  const resolutions = input.resolutions
    .map((resolution) => resolution.trim())
    .filter(Boolean)
    .slice(0, 12)
  const metricLines = formatMetrics(input.metrics)
  const lines = [
    '*Elevater - analise de conta*',
    `Cliente: ${input.clientName.trim()}`,
    ...(marketplace ? [`Marketplace: ${marketplace}`] : []),
    `Status: ${getElevaterStatusLabel(input.status)}`,
    `Data da analise: ${formatAnalysisDate(input.analysisDate)}`,
    '',
    '*Suposto motivo*',
    input.reason.trim(),
  ]

  if (resolutions.length > 0) {
    lines.push(
      '',
      '*Possiveis resolucoes*',
      ...resolutions.map((resolution, index) => `${index + 1}. ${resolution}`)
    )
  }

  if (metricLines.length > 0) {
    lines.push('', '*Metricas observadas*', ...metricLines)
  }

  return lines.join('\n').trim()
}

function splitTokens(value: string): string[] {
  return normalizeComparableText(value)
    .split(' ')
    .filter((token) => token.length >= 2)
}

function tokenOverlapScore(left: string, right: string): number {
  const leftTokens = splitTokens(left)
  const rightTokens = new Set(splitTokens(right))
  if (leftTokens.length === 0 || rightTokens.size === 0) return 0

  const matches = leftTokens.filter((token) => rightTokens.has(token)).length
  return matches / leftTokens.length
}

function getPrimaryGroupName(value: string): string {
  return normalizeComparableText(value)
    .split(/\s[-|]\s/)
    .at(0)
    ?.trim() ?? ''
}

export function scoreElevaterGroupCandidate(input: ElevaterGroupCandidateInput): number {
  const clientName = normalizeComparableText(input.clientName)
  const clientCompact = normalizeCompactText(input.clientName)
  const candidateName = normalizeComparableText(input.groupName || input.contactName)
  const candidateCompact = normalizeCompactText(input.groupName || input.contactName)
  const primaryCandidateName = getPrimaryGroupName(input.groupName || input.contactName || '')
  const marketplaceKey = normalizeElevaterMarketplaceKey(input.marketplace)
  const candidateMarketplaceKey = normalizeElevaterMarketplaceKey(candidateName)

  if (!clientName || !candidateName) {
    return 0
  }

  let score = 0

  if (candidateCompact === clientCompact || normalizeCompactText(primaryCandidateName) === clientCompact) {
    score += 80
  } else if (candidateName.includes(clientName) || primaryCandidateName.includes(clientName)) {
    score += 65
  } else if (clientName.includes(primaryCandidateName) && primaryCandidateName.length >= 4) {
    score += 50
  }

  score += Math.round(tokenOverlapScore(clientName, candidateName) * 30)

  if (marketplaceKey) {
    if (candidateMarketplaceKey.includes(marketplaceKey) || candidateName.includes(marketplaceKey.replace(/-/g, ' '))) {
      score += 20
    } else if (
      ['mercado-livre', 'shopee', 'amazon', 'magalu', 'tiktok', 'tiktok-shop', 'adscale']
        .some((knownMarketplace) => candidateMarketplaceKey.includes(knownMarketplace))
    ) {
      score -= 12
    }
  }

  return Math.max(0, score)
}
