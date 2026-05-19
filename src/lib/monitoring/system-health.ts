export type SystemHealthSeverity = 'ok' | 'warning' | 'down'

export type SystemHealthRow = {
  service: string
  status: string
  checked_at: string
  metadata: unknown | null
}

export type OperationServiceKey =
  | 'app'
  | 'supabase'
  | 'zapi'
  | 'monday_interactions'
  | 'monday_demands'
  | 'routing_integrity'
  | 'webhook_inbox'
  | 'outbound_queue'
  | 'media_delivery'

export type OperationServiceMetric = {
  label: string
  value: string | number
  severity?: SystemHealthSeverity
}

export type OperationServiceHealth = {
  service: OperationServiceKey
  label: string
  statusLabel: string
  severity: SystemHealthSeverity
  checkedAt: string | null
  ageMinutes: number | null
  detail: string
  metrics?: OperationServiceMetric[]
}

export type OperationsHealthSnapshot = {
  generatedAt: string
  overallSeverity: SystemHealthSeverity
  overallLabel: string
  overallDetail: string
  services: OperationServiceHealth[]
  recentChecks: SystemHealthRow[]
}

export type AutomationAuditRow = {
  action: string
  status: string
  created_at: string
  entity_type?: string | null
  entity_id?: string | null
  metadata: unknown | null
}

export type WebhookEventHealthRow = {
  status: string
  event_type: string | null
  attempts: number | null
  max_attempts: number | null
  created_at: string
  updated_at?: string | null
  last_attempt_at?: string | null
  next_attempt_at?: string | null
  last_error?: string | null
}

export type OutboundMessageJobHealthRow = {
  status: string
  created_at: string
  updated_at?: string | null
  processed_at: string | null
  next_attempt_at?: string | null
  last_attempt_at?: string | null
  attempts?: number | null
  max_attempts?: number | null
  last_error?: string | null
  message_payload?: unknown | null
  zapi_endpoint_path?: string | null
}

export type AutomationHealthSnapshot = OperationsHealthSnapshot & {
  windowHours: number
}

const CONNECTED_STATUSES = new Set(['connected', 'ok', 'ready', 'healthy', 'online'])
const DISCONNECTED_STATUSES = new Set(['disconnected', 'down', 'error', 'failed', 'offline'])
const ZAPI_STALE_AFTER_MINUTES = 45
const MONDAY_INTERACTION_STALE_AFTER_MINUTES = 72 * 60
const PROCESSING_STALE_AFTER_MINUTES = 10
const QUEUE_STALE_AFTER_MINUTES = 15
const DEFAULT_AUTOMATION_WINDOW_HOURS = 24

const MONDAY_INTERACTION_ACTIONS = new Set([
  'integration.monday.interaction_run',
  'integration.monday.interaction_reprocess',
  'integration.monday.interaction_check',
  'integration.monday.interaction_reprocess_job',
])

const MONDAY_DEMAND_ACTIONS = new Set([
  'integration.monday.command',
  'integration.monday.webhook',
  'integration.monday.overdue_alert',
  'integration.monday.completion_alert',
])

const GROUP_ROUTING_INTEGRITY_ACTIONS = new Set([
  'integration.routing_integrity.audit',
])

const WEBHOOK_ACTIONS = new Set([
  'integration.webhook.message',
  'integration.webhook.status',
  'integration.webhook.error',
])

function normalizeStatus(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function getAgeMinutes(checkedAt: string | null, now: Date): number | null {
  if (!checkedAt) {
    return null
  }

  const checkedDate = new Date(checkedAt)
  const checkedTime = checkedDate.getTime()
  if (Number.isNaN(checkedTime)) {
    return null
  }

  return Math.max(0, Math.floor((now.getTime() - checkedTime) / 60000))
}

function getObjectMetadata(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {}
}

function getMetadataText(metadata: unknown, key: string): string | null {
  const value = getObjectMetadata(metadata)[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function getMetadataBoolean(metadata: unknown, key: string): boolean | null {
  const value = getObjectMetadata(metadata)[key]
  return typeof value === 'boolean' ? value : null
}

function getMetadataNumber(metadata: unknown, key: string): number | null {
  const value = getObjectMetadata(metadata)[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function getStatusLabel(severity: SystemHealthSeverity): string {
  if (severity === 'ok') {
    return 'Online'
  }

  if (severity === 'down') {
    return 'Falha'
  }

  return 'Atencao'
}

function getOverallLabel(severity: SystemHealthSeverity): string {
  if (severity === 'ok') {
    return 'Operacao estavel'
  }

  if (severity === 'warning') {
    return 'Atencao operacional'
  }

  return 'Incidente em andamento'
}

function getOverallDetail(severity: SystemHealthSeverity): string {
  if (severity === 'ok') {
    return 'Servicos principais respondendo dentro do esperado.'
  }

  if (severity === 'warning') {
    return 'Existe pelo menos um sinal que precisa de acompanhamento.'
  }

  return 'Existe falha ativa em servico critico.'
}

function sortHealthRows(rows: SystemHealthRow[]): SystemHealthRow[] {
  return [...rows].sort((left, right) => {
    const leftTime = new Date(left.checked_at).getTime()
    const rightTime = new Date(right.checked_at).getTime()
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
  })
}

function sortAuditRows(rows: AutomationAuditRow[]): AutomationAuditRow[] {
  return [...rows].sort((left, right) => {
    const leftTime = new Date(left.created_at).getTime()
    const rightTime = new Date(right.created_at).getTime()
    return (Number.isNaN(rightTime) ? 0 : rightTime) - (Number.isNaN(leftTime) ? 0 : leftTime)
  })
}

function getLatestAuditRow(
  rows: AutomationAuditRow[],
  actions: Set<string>
): AutomationAuditRow | null {
  return sortAuditRows(rows).find((row) => actions.has(row.action)) ?? null
}

function getAuditRowsByAction(
  rows: AutomationAuditRow[],
  actions: Set<string>
): AutomationAuditRow[] {
  return rows.filter((row) => actions.has(row.action))
}

function isZapiAccountHealthService(service: string): boolean {
  return service === 'zapi' || /^zapi:[^:]+$/.test(service)
}

function getLatestZapiAccountRows(rows: SystemHealthRow[]): SystemHealthRow[] {
  const latestByService = new Map<string, SystemHealthRow>()

  for (const row of sortHealthRows(rows)) {
    if (!isZapiAccountHealthService(row.service) || latestByService.has(row.service)) {
      continue
    }

    latestByService.set(row.service, row)
  }

  return Array.from(latestByService.values())
}

function getZapiAccountLabel(row: SystemHealthRow): string {
  return (
    getMetadataText(row.metadata, 'accountName') ??
    getMetadataText(row.metadata, 'supportAccount') ??
    (row.service === 'zapi' ? 'Principal' : row.service.replace(/^zapi:/, ''))
  )
}

function evaluateZapiAccountHealth(
  row: SystemHealthRow,
  now: Date
): {
  row: SystemHealthRow
  label: string
  severity: SystemHealthSeverity
  detail: string
} {
  const ageMinutes = getAgeMinutes(row.checked_at, now)
  const rawStatus = normalizeStatus(row.status)
  const isDisconnected = DISCONNECTED_STATUSES.has(rawStatus)
  const isConnected = CONNECTED_STATUSES.has(rawStatus)
  const isStale = ageMinutes === null || ageMinutes > ZAPI_STALE_AFTER_MINUTES
  const severity: SystemHealthSeverity = isDisconnected ? 'down' : isStale || !isConnected ? 'warning' : 'ok'
  const zapiConnected = getMetadataBoolean(row.metadata, 'connected')
  const phoneConnected = getMetadataBoolean(row.metadata, 'smartphoneConnected')
  const metadataError = getMetadataText(row.metadata, 'error')

  let detail = 'Instancia e aparelho conectados.'
  if (metadataError) {
    detail = `Erro reportado: ${metadataError}`
  } else if (zapiConnected !== null || phoneConnected !== null) {
    const instanceState = zapiConnected === false ? 'instancia desconectada' : 'instancia conectada'
    const phoneState = phoneConnected === false ? 'aparelho desconectado' : 'aparelho conectado'
    detail = `${instanceState}, ${phoneState}.`
  } else if (isStale) {
    detail = 'A ultima leitura esta atrasada; confira o cron da VPS.'
  } else if (!isConnected) {
    detail = `Status retornado: ${row.status || 'desconhecido'}.`
  }

  if (isStale && severity !== 'down') {
    detail = 'A ultima leitura esta atrasada; confira o cron da VPS.'
  }

  return {
    row,
    label: getZapiAccountLabel(row),
    severity,
    detail,
  }
}

function getWorstSeverity(severities: SystemHealthSeverity[]): SystemHealthSeverity {
  if (severities.some((severity) => severity === 'down')) {
    return 'down'
  }

  if (severities.some((severity) => severity === 'warning')) {
    return 'warning'
  }

  return 'ok'
}

function buildZapiHealth(rows: SystemHealthRow[], now: Date): OperationServiceHealth {
  const latestRows = getLatestZapiAccountRows(rows)

  if (latestRows.length === 0) {
    return {
      service: 'zapi',
      label: 'WhatsApp / Z-API',
      statusLabel: 'Sem leitura',
      severity: 'warning',
      checkedAt: null,
      ageMinutes: null,
      detail: 'A VPS ainda nao registrou uma leitura de saude da Z-API.',
    }
  }

  const evaluations = latestRows.map((row) => evaluateZapiAccountHealth(row, now))
  const severity = getWorstSeverity(evaluations.map((item) => item.severity))
  const latestRow = sortHealthRows(evaluations.map((item) => item.row))[0]
  const checkedAt = latestRow?.checked_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  let detail = evaluations[0]?.detail ?? 'Instancia e aparelho conectados.'

  if (evaluations.length > 1) {
    const failingAccounts = evaluations
      .filter((item) => item.severity === 'down')
      .map((item) => item.label)
    const warningAccounts = evaluations
      .filter((item) => item.severity === 'warning')
      .map((item) => item.label)

    if (failingAccounts.length > 0) {
      detail = `Contas com falha: ${failingAccounts.join(', ')}.`
    } else if (warningAccounts.length > 0) {
      detail = `Contas com atencao: ${warningAccounts.join(', ')}.`
    } else {
      detail = `${evaluations.length} contas Z-API conectadas: ${evaluations.map((item) => item.label).join(', ')}.`
    }
  }

  return {
    service: 'zapi',
    label: 'WhatsApp / Z-API',
    statusLabel: getStatusLabel(severity),
    severity,
    checkedAt,
    ageMinutes,
    detail,
  }
}

function getOverallSeverity(services: OperationServiceHealth[]): SystemHealthSeverity {
  return getWorstSeverity(services.map((service) => service.severity))
}

function countByStatus<T extends { status: string }>(rows: T[]): Record<string, number> {
  const counts: Record<string, number> = {}

  for (const row of rows) {
    const status = normalizeStatus(row.status) || 'unknown'
    counts[status] = (counts[status] ?? 0) + 1
  }

  return counts
}

function buildMondayInteractionsHealth(
  rows: AutomationAuditRow[],
  now: Date
): OperationServiceHealth {
  const interactionRows = getAuditRowsByAction(rows, MONDAY_INTERACTION_ACTIONS)
  const latest = getLatestAuditRow(rows, MONDAY_INTERACTION_ACTIONS)
  const failures = interactionRows.filter((row) => normalizeStatus(row.status) === 'failure')
  const checkedAt = latest?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const latestFailed = latest ? normalizeStatus(latest.status) === 'failure' : false
  const stale = ageMinutes === null || ageMinutes > MONDAY_INTERACTION_STALE_AFTER_MINUTES
  const severity: SystemHealthSeverity = latestFailed
    ? 'down'
    : failures.length > 0 || stale
      ? 'warning'
      : 'ok'
  const dateKey = latest ? getMetadataText(latest.metadata, 'dateKey') : null
  const reason = latest ? getMetadataText(latest.metadata, 'reason') : null
  const scannedGroups = latest ? getMetadataNumber(latest.metadata, 'scannedGroups') : null
  const matchedInteractions = latest ? getMetadataNumber(latest.metadata, 'matchedInteractions') : null
  const updatedItems = latest ? getMetadataNumber(latest.metadata, 'updatedItems') : null
  const groupName = latest ? getMetadataText(latest.metadata, 'groupName') : null

  let detail = 'Rotina registrada e sem falhas recentes.'
  if (!latest) {
    detail = 'Ainda nao ha execucao registrada para a rotina de interacoes.'
  } else if (latestFailed) {
    detail = `Ultimo registro falhou${reason ? `: ${reason}` : '.'}`
  } else if (stale) {
    detail = 'A ultima rotina de interacoes esta atrasada; confira o cron da VPS.'
  } else if (matchedInteractions !== null || updatedItems !== null || scannedGroups !== null) {
    detail = `Ultima execucao${dateKey ? ` de ${dateKey}` : ''}: ${matchedInteractions ?? 0} interacoes, ${updatedItems ?? 0} atualizacoes, ${scannedGroups ?? 0} grupos.`
  } else if (groupName) {
    detail = `Ultima interacao contabilizada para ${groupName}.`
  }

  return {
    service: 'monday_interactions',
    label: 'Monday / Interacoes',
    statusLabel: latest ? getStatusLabel(severity) : 'Sem leitura',
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'registros', value: interactionRows.length },
      { label: 'falhas', value: failures.length, severity: failures.length > 0 ? 'warning' : 'ok' },
    ],
  }
}

function buildMondayDemandsHealth(rows: AutomationAuditRow[], now: Date): OperationServiceHealth {
  const demandRows = getAuditRowsByAction(rows, MONDAY_DEMAND_ACTIONS)
  const latest = getLatestAuditRow(rows, MONDAY_DEMAND_ACTIONS)
  const failures = demandRows.filter((row) => normalizeStatus(row.status) === 'failure')
  const successes = demandRows.filter((row) => normalizeStatus(row.status) === 'success')
  const checkedAt = latest?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const latestReason = latest ? getMetadataText(latest.metadata, 'reason') : null
  const latestClient = latest ? getMetadataText(latest.metadata, 'client') : null
  const latestBoard = latest ? getMetadataText(latest.metadata, 'mondayBoardName') : null
  const severity: SystemHealthSeverity = failures.length > 0 ? 'warning' : 'ok'

  let detail = 'Nenhuma demanda recente; rotina pronta para comandos nos grupos.'
  if (latest && normalizeStatus(latest.status) === 'failure') {
    detail = `Ultima tentativa nao virou demanda${latestReason ? `: ${latestReason}` : '.'}`
  } else if (latest) {
    detail = `Ultima demanda enviada${latestClient ? ` para ${latestClient}` : ''}${latestBoard ? ` no quadro ${latestBoard}` : ''}.`
  }

  return {
    service: 'monday_demands',
    label: 'Monday / Demandas',
    statusLabel: getStatusLabel(severity),
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'sucessos', value: successes.length },
      { label: 'falhas', value: failures.length, severity: failures.length > 0 ? 'warning' : 'ok' },
    ],
  }
}

function buildGroupRoutingIntegrityHealth(rows: AutomationAuditRow[], now: Date): OperationServiceHealth {
  const auditRows = getAuditRowsByAction(rows, GROUP_ROUTING_INTEGRITY_ACTIONS)
  const latest = getLatestAuditRow(rows, GROUP_ROUTING_INTEGRITY_ACTIONS)
  const checkedAt = latest?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const issueCount = latest ? getMetadataNumber(latest.metadata, 'issueCount') ?? 0 : 0
  const groupWithoutSquad = latest ? getMetadataNumber(latest.metadata, 'groupWithoutSquad') ?? 0 : 0
  const shopeeOutsideJaguar = latest ? getMetadataNumber(latest.metadata, 'shopeeOutsideJaguar') ?? 0 : 0
  const tiktokOutsideFox = latest ? getMetadataNumber(latest.metadata, 'tiktokOutsideFox') ?? 0 : 0
  const squadWithoutSupervisor = latest ? getMetadataNumber(latest.metadata, 'squadWithoutSupervisor') ?? 0 : 0
  const latestFailed = latest ? normalizeStatus(latest.status) === 'failure' : false
  const stale = Boolean(latest && ageMinutes !== null && ageMinutes > 36 * 60)
  const severity: SystemHealthSeverity = latestFailed
    ? 'warning'
    : stale
      ? 'warning'
      : 'ok'

  let detail = 'Divisao de grupos, contas e squads sem alerta estrutural.'
  if (!latest) {
    detail = 'Auditoria de roteamento ainda nao registrou uma leitura.'
  } else if (latestFailed) {
    detail = `${issueCount} problema(s): ${groupWithoutSquad} grupo(s) sem squad, ${shopeeOutsideJaguar} Shopee fora da Jaguar, ${tiktokOutsideFox} TikTok fora da Fox, ${squadWithoutSupervisor} squad(s) sem supervisor.`
  } else if (stale) {
    detail = 'Auditoria de roteamento esta atrasada; confira o cron da VPS.'
  }

  return {
    service: 'routing_integrity',
    label: 'Roteamento / Squads',
    statusLabel: latest ? getStatusLabel(severity) : 'Aguardando',
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'problemas', value: issueCount, severity: issueCount > 0 ? 'warning' : 'ok' },
      { label: 'sem squad', value: groupWithoutSquad, severity: groupWithoutSquad > 0 ? 'warning' : 'ok' },
      { label: 'auditorias', value: auditRows.length },
    ],
  }
}

function isWebhookProcessingStale(row: WebhookEventHealthRow, now: Date): boolean {
  if (normalizeStatus(row.status) !== 'processing') {
    return false
  }

  const lastAttemptAge = getAgeMinutes(row.last_attempt_at ?? row.updated_at ?? row.created_at, now)
  return lastAttemptAge === null || lastAttemptAge > PROCESSING_STALE_AFTER_MINUTES
}

function buildWebhookInboxHealth(
  webhookRows: WebhookEventHealthRow[],
  auditRows: AutomationAuditRow[],
  now: Date
): OperationServiceHealth {
  const counts = countByStatus(webhookRows)
  const webhookAudits = getAuditRowsByAction(auditRows, WEBHOOK_ACTIONS)
  const auditFailures = webhookAudits.filter((row) => normalizeStatus(row.status) === 'failure')
  const dead = counts.dead ?? 0
  const failed = counts.failed ?? 0
  const received = counts.received ?? 0
  const processing = counts.processing ?? 0
  const processed = counts.processed ?? 0
  const staleProcessing = webhookRows.filter((row) => isWebhookProcessingStale(row, now)).length
  const latest = webhookRows
    .slice()
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0] ?? null
  const latestAudit = getLatestAuditRow(auditRows, WEBHOOK_ACTIONS)
  const checkedAt = latest?.created_at ?? latestAudit?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const severity: SystemHealthSeverity = dead > 0
    ? 'down'
    : failed > 0 || staleProcessing > 0 || auditFailures.length > 0
      ? 'warning'
      : 'ok'

  let detail = 'Webhooks processando normalmente.'
  if (webhookRows.length === 0 && webhookAudits.length === 0) {
    detail = 'Sem eventos de webhook na janela analisada.'
  } else if (dead > 0) {
    detail = `${dead} evento(s) chegaram ao limite de retentativas.`
  } else if (failed > 0 || staleProcessing > 0) {
    detail = `${failed} falha(s), ${staleProcessing} processamento(s) preso(s), ${received} recebido(s) pendente(s).`
  } else if (auditFailures.length > 0) {
    detail = `${auditFailures.length} erro(s) de webhook registrados no audit.`
  } else {
    detail = `${processed} processado(s), ${processing} em processamento, ${received} recebido(s).`
  }

  return {
    service: 'webhook_inbox',
    label: 'Webhooks WhatsApp',
    statusLabel: getStatusLabel(severity),
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'processados', value: processed },
      { label: 'pendentes', value: received + processing + failed, severity: failed > 0 ? 'warning' : 'ok' },
      { label: 'mortos', value: dead, severity: dead > 0 ? 'down' : 'ok' },
    ],
  }
}

function isOutboundProcessingStale(row: OutboundMessageJobHealthRow, now: Date): boolean {
  const status = normalizeStatus(row.status)
  if (status !== 'processing' && status !== 'queued') {
    return false
  }

  const threshold = status === 'queued' ? QUEUE_STALE_AFTER_MINUTES : PROCESSING_STALE_AFTER_MINUTES
  const age = getAgeMinutes(row.last_attempt_at ?? row.updated_at ?? row.created_at, now)
  return age === null || age > threshold
}

function getOutboundMediaType(row: OutboundMessageJobHealthRow): string | null {
  const payload = getObjectMetadata(row.message_payload)
  const mediaType = typeof payload.media_type === 'string' ? payload.media_type.trim() : ''
  if (mediaType) {
    return mediaType
  }

  const endpoint = (row.zapi_endpoint_path ?? '').toLowerCase()
  if (endpoint.includes('image')) return 'image'
  if (endpoint.includes('video')) return 'video'
  if (endpoint.includes('audio')) return 'audio'
  if (endpoint.includes('document')) return 'document'
  return null
}

function buildOutboundQueueHealth(
  rows: OutboundMessageJobHealthRow[],
  now: Date
): OperationServiceHealth {
  const counts = countByStatus(rows)
  const dead = counts.dead ?? 0
  const failed = counts.failed ?? 0
  const queued = counts.queued ?? 0
  const processing = counts.processing ?? 0
  const sent = counts.sent ?? 0
  const stale = rows.filter((row) => isOutboundProcessingStale(row, now)).length
  const latest = rows
    .slice()
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0] ?? null
  const checkedAt = latest?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const severity: SystemHealthSeverity = dead > 0
    ? 'down'
    : failed > 0 || stale > 0
      ? 'warning'
      : 'ok'

  let detail = 'Fila sem pendencias criticas.'
  if (rows.length === 0) {
    detail = 'Sem envios registrados na janela analisada.'
  } else if (dead > 0) {
    detail = `${dead} envio(s) chegaram ao limite de retentativas.`
  } else if (failed > 0 || stale > 0) {
    detail = `${failed} falha(s), ${stale} item(ns) atrasado(s), ${queued + processing} pendente(s).`
  } else {
    detail = `${sent} envio(s) concluidos e ${queued + processing} pendente(s).`
  }

  return {
    service: 'outbound_queue',
    label: 'Fila de envio',
    statusLabel: getStatusLabel(severity),
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'enviados', value: sent },
      { label: 'pendentes', value: queued + processing, severity: queued + processing > 0 ? 'warning' : 'ok' },
      { label: 'falhas', value: failed + dead, severity: dead > 0 ? 'down' : failed > 0 ? 'warning' : 'ok' },
    ],
  }
}

function buildMediaDeliveryHealth(
  rows: OutboundMessageJobHealthRow[],
  now: Date
): OperationServiceHealth {
  const mediaRows = rows.filter((row) => Boolean(getOutboundMediaType(row)))
  const counts = countByStatus(mediaRows)
  const dead = counts.dead ?? 0
  const failed = counts.failed ?? 0
  const queued = counts.queued ?? 0
  const processing = counts.processing ?? 0
  const sent = counts.sent ?? 0
  const stale = mediaRows.filter((row) => isOutboundProcessingStale(row, now)).length
  const latest = mediaRows
    .slice()
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0] ?? null
  const checkedAt = latest?.created_at ?? null
  const ageMinutes = getAgeMinutes(checkedAt, now)
  const severity: SystemHealthSeverity = dead > 0
    ? 'down'
    : failed > 0 || stale > 0
      ? 'warning'
      : 'ok'

  let detail = 'Sem falhas recentes em imagens, videos, audios ou documentos.'
  if (mediaRows.length === 0) {
    detail = 'Sem envio de midia na janela analisada.'
  } else if (dead > 0) {
    detail = `${dead} midia(s) chegaram ao limite de retentativas.`
  } else if (failed > 0 || stale > 0) {
    detail = `${failed} falha(s), ${stale} midia(s) atrasada(s), ${queued + processing} pendente(s).`
  } else {
    detail = `${sent} midia(s) enviadas e ${queued + processing} pendente(s).`
  }

  return {
    service: 'media_delivery',
    label: 'Midias',
    statusLabel: getStatusLabel(severity),
    severity,
    checkedAt,
    ageMinutes,
    detail,
    metrics: [
      { label: 'enviadas', value: sent },
      { label: 'pendentes', value: queued + processing, severity: queued + processing > 0 ? 'warning' : 'ok' },
      { label: 'falhas', value: failed + dead, severity: dead > 0 ? 'down' : failed > 0 ? 'warning' : 'ok' },
    ],
  }
}

export function formatHealthAge(ageMinutes: number | null): string {
  if (ageMinutes === null) {
    return 'sem horario'
  }

  if (ageMinutes < 1) {
    return 'agora'
  }

  if (ageMinutes < 60) {
    return `${ageMinutes}min atras`
  }

  const hours = Math.floor(ageMinutes / 60)
  const minutes = ageMinutes % 60
  return minutes > 0 ? `${hours}h ${minutes}min atras` : `${hours}h atras`
}

export function buildOperationsHealthSnapshot(
  rows: SystemHealthRow[],
  options: {
    now?: Date
    databaseOk?: boolean
    databaseDetail?: string | null
  } = {}
): OperationsHealthSnapshot {
  const now = options.now ?? new Date()
  const checkedAt = now.toISOString()
  const databaseOk = options.databaseOk !== false
  const databaseDetail = options.databaseDetail?.trim()
  const services: OperationServiceHealth[] = [
    {
      service: 'app',
      label: 'Aplicacao',
      statusLabel: 'Online',
      severity: 'ok',
      checkedAt,
      ageMinutes: 0,
      detail: 'Vercel respondeu e a area protegida carregou.',
    },
    {
      service: 'supabase',
      label: 'Banco Supabase',
      statusLabel: databaseOk ? 'Online' : 'Falha',
      severity: databaseOk ? 'ok' : 'down',
      checkedAt,
      ageMinutes: 0,
      detail: databaseOk
        ? 'Consulta operacional respondida com sucesso.'
        : databaseDetail || 'Nao foi possivel ler os registros de saude.',
    },
    buildZapiHealth(rows, now),
  ]

  const overallSeverity = getOverallSeverity(services)

  return {
    generatedAt: checkedAt,
    overallSeverity,
    overallLabel: getOverallLabel(overallSeverity),
    overallDetail: getOverallDetail(overallSeverity),
    services,
    recentChecks: sortHealthRows(rows).slice(0, 12),
  }
}

export function buildAutomationHealthSnapshot(
  rows: SystemHealthRow[],
  options: {
    now?: Date
    databaseOk?: boolean
    databaseDetail?: string | null
    auditRows?: AutomationAuditRow[]
    webhookRows?: WebhookEventHealthRow[]
    outboundRows?: OutboundMessageJobHealthRow[]
    windowHours?: number
  } = {}
): AutomationHealthSnapshot {
  const now = options.now ?? new Date()
  const base = buildOperationsHealthSnapshot(rows, options)
  const services: OperationServiceHealth[] = [
    ...base.services,
    buildMondayInteractionsHealth(options.auditRows ?? [], now),
    buildMondayDemandsHealth(options.auditRows ?? [], now),
    buildGroupRoutingIntegrityHealth(options.auditRows ?? [], now),
    buildWebhookInboxHealth(options.webhookRows ?? [], options.auditRows ?? [], now),
    buildOutboundQueueHealth(options.outboundRows ?? [], now),
    buildMediaDeliveryHealth(options.outboundRows ?? [], now),
  ]
  const overallSeverity = getOverallSeverity(services)

  return {
    ...base,
    overallSeverity,
    overallLabel: getOverallLabel(overallSeverity),
    overallDetail: getOverallDetail(overallSeverity),
    services,
    windowHours: options.windowHours ?? DEFAULT_AUTOMATION_WINDOW_HOURS,
  }
}
