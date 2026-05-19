export type TeamMemberIdentity = {
  userId: string
  agentName: string
  role: string
}

export type TeamMemberMetric = {
  agentName: string
  avgMinutes: number
  messageCount: number
}

export type TeamMemberMessageVolume = {
  agentName: string
  sentMessages: number
  failedMessages: number
}

export type TeamMemberCustomerResponseVolume = {
  agentName: string
  customerResponses: number
}

export type TeamMemberPendingLoad = {
  agentName: string
  pendingConversations: number
  latePendingConversations: number
}

export type TeamMemberPerformanceStatus = 'late' | 'watch' | 'on_target' | 'idle'

export type TeamMemberPerformance = {
  userId: string
  agentName: string
  role: string
  avgMinutes: number | null
  messageCount: number
  sentMessages: number
  failedMessages: number
  customerResponses: number
  pendingConversations: number
  latePendingConversations: number
  isServiceResponsible?: boolean
  status: TeamMemberPerformanceStatus
  note: string
}

export type TeamConversationMessage = {
  conversationId: string
  direction: 'inbound' | 'outbound' | string
  senderName?: string | null
  createdAt: string
  status?: string | null
}

export type TeamPendingAttributionInput = {
  conversationId: string
  waitingMinutes: number
  lastInboundAt: string
}

export function normalizeAgentName(value: string): string {
  return value
    .split('/')[0]
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function getBaseAgentName(value: string | null | undefined): string {
  return value?.split('/')[0]?.trim() ?? ''
}

function incrementByAgent<T extends Record<string, number>>(
  map: Map<string, { agentName: string } & T>,
  agentName: string,
  initial: T,
  update: (current: { agentName: string } & T) => void
): void {
  const normalized = normalizeAgentName(agentName)
  if (!normalized) {
    return
  }

  const current = map.get(normalized)
  if (current) {
    update(current)
    return
  }

  const next = { agentName, ...initial } as { agentName: string } & T
  update(next)
  map.set(normalized, next)
}

export function getTeamMemberPerformanceStatus(
  avgMinutes: number | null,
  messageCount: number,
  targetMinutes: number
): TeamMemberPerformanceStatus {
  if (messageCount <= 0 || avgMinutes === null) {
    return 'idle'
  }

  if (avgMinutes > targetMinutes * 1.5) {
    return 'late'
  }

  if (avgMinutes > targetMinutes) {
    return 'watch'
  }

  return 'on_target'
}

function getOperationalStatus(
  baseStatus: TeamMemberPerformanceStatus,
  pendingConversations: number,
  latePendingConversations: number,
  failedMessages: number
): TeamMemberPerformanceStatus {
  if (latePendingConversations > 0) {
    return 'late'
  }

  if (failedMessages > 0) {
    return 'watch'
  }

  if (pendingConversations > 0 && (baseStatus === 'idle' || baseStatus === 'on_target')) {
    return 'watch'
  }

  return baseStatus
}

function getPerformanceNote(
  status: TeamMemberPerformanceStatus,
  avgMinutes: number | null,
  targetMinutes: number,
  customerResponses: number,
  pendingConversations: number,
  latePendingConversations: number,
  failedMessages: number
): string {
  if (latePendingConversations > 0) {
    return `${latePendingConversations} conversa${latePendingConversations === 1 ? '' : 's'} atrasada${latePendingConversations === 1 ? '' : 's'} aguardando resposta.`
  }

  if (failedMessages > 0) {
    return `${failedMessages} falha${failedMessages === 1 ? '' : 's'} de envio no periodo.`
  }

  if (pendingConversations > 0) {
    return `${pendingConversations} cliente${pendingConversations === 1 ? '' : 's'} aguardando retorno.`
  }

  if (customerResponses > 0 && status === 'on_target') {
    return `${customerResponses} resposta${customerResponses === 1 ? '' : 's'} de cliente e dentro da meta.`
  }

  if (status === 'idle') {
    return customerResponses > 0
      ? `${customerResponses} resposta${customerResponses === 1 ? '' : 's'} de cliente; sem primeira resposta medida.`
      : 'Sem respostas no periodo.'
  }

  if (avgMinutes === null) {
    return 'Sem amostra suficiente.'
  }

  if (status === 'late') {
    return `Acima da meta do team por mais de 50%.`
  }

  if (status === 'watch') {
    return `Passou da meta de ${targetMinutes}m.`
  }

  return `Dentro da meta de ${targetMinutes}m.`
}

export function buildTeamMemberCustomerResponseVolumes(
  messages: TeamConversationMessage[],
  periodStart: string
): TeamMemberCustomerResponseVolume[] {
  const periodStartMs = new Date(periodStart).getTime()
  const lastOutboundByConversation = new Map<string, string>()
  const countsByName = new Map<string, TeamMemberCustomerResponseVolume>()

  const sortedMessages = [...messages].sort((left, right) =>
    new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()
  )

  for (const message of sortedMessages) {
    if (!message.conversationId) {
      continue
    }

    if (message.direction === 'outbound') {
      if (message.status === 'failed') {
        continue
      }

      const agentName = getBaseAgentName(message.senderName)
      if (agentName) {
        lastOutboundByConversation.set(message.conversationId, agentName)
      }
      continue
    }

    if (message.direction !== 'inbound') {
      continue
    }

    const createdAt = new Date(message.createdAt).getTime()
    if (Number.isNaN(createdAt) || createdAt < periodStartMs) {
      continue
    }

    const agentName = lastOutboundByConversation.get(message.conversationId)
    if (!agentName) {
      continue
    }

    incrementByAgent(
      countsByName,
      agentName,
      { customerResponses: 0 },
      (current) => {
        current.customerResponses += 1
      }
    )
  }

  return [...countsByName.values()].sort((left, right) =>
    right.customerResponses - left.customerResponses || left.agentName.localeCompare(right.agentName)
  )
}

export function buildTeamMemberPendingLoads(
  waitingConversations: TeamPendingAttributionInput[],
  outboundMessages: TeamConversationMessage[],
  lateAfterMinutes = 30
): TeamMemberPendingLoad[] {
  const outboundByConversation = new Map<string, TeamConversationMessage[]>()
  for (const message of outboundMessages) {
    if (message.direction !== 'outbound' || message.status === 'failed') {
      continue
    }

    const agentName = getBaseAgentName(message.senderName)
    if (!message.conversationId || !agentName) {
      continue
    }

    const rows = outboundByConversation.get(message.conversationId) ?? []
    rows.push(message)
    outboundByConversation.set(message.conversationId, rows)
  }

  for (const rows of outboundByConversation.values()) {
    rows.sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())
  }

  const loadsByName = new Map<string, TeamMemberPendingLoad>()
  for (const conversation of waitingConversations) {
    const lastInboundAt = new Date(conversation.lastInboundAt).getTime()
    if (Number.isNaN(lastInboundAt)) {
      continue
    }

    const rows = outboundByConversation.get(conversation.conversationId) ?? []
    let lastAgentName = ''

    for (const message of rows) {
      const createdAt = new Date(message.createdAt).getTime()
      if (Number.isNaN(createdAt) || createdAt > lastInboundAt) {
        break
      }

      const agentName = getBaseAgentName(message.senderName)
      if (agentName) {
        lastAgentName = agentName
      }
    }

    if (!lastAgentName) {
      continue
    }

    incrementByAgent(
      loadsByName,
      lastAgentName,
      { pendingConversations: 0, latePendingConversations: 0 },
      (current) => {
        current.pendingConversations += 1
        if (conversation.waitingMinutes >= lateAfterMinutes) {
          current.latePendingConversations += 1
        }
      }
    )
  }

  return [...loadsByName.values()].sort((left, right) =>
    right.latePendingConversations - left.latePendingConversations ||
    right.pendingConversations - left.pendingConversations ||
    left.agentName.localeCompare(right.agentName)
  )
}

export function buildTeamMemberPerformance(
  members: TeamMemberIdentity[],
  metrics: TeamMemberMetric[],
  targetMinutes: number,
  messageVolumes: TeamMemberMessageVolume[] = [],
  customerResponseVolumes: TeamMemberCustomerResponseVolume[] = [],
  pendingLoads: TeamMemberPendingLoad[] = []
): TeamMemberPerformance[] {
  const metricsByName = new Map(
    metrics.map((metric) => [normalizeAgentName(metric.agentName), metric])
  )
  const volumesByName = new Map(
    messageVolumes.map((volume) => [normalizeAgentName(volume.agentName), volume])
  )
  const customerResponsesByName = new Map(
    customerResponseVolumes.map((volume) => [normalizeAgentName(volume.agentName), volume])
  )
  const pendingLoadsByName = new Map(
    pendingLoads.map((load) => [normalizeAgentName(load.agentName), load])
  )

  return members
    .map((member) => {
      const metric = metricsByName.get(normalizeAgentName(member.agentName))
      const volume = volumesByName.get(normalizeAgentName(member.agentName))
      const customerResponseVolume = customerResponsesByName.get(normalizeAgentName(member.agentName))
      const pendingLoad = pendingLoadsByName.get(normalizeAgentName(member.agentName))
      const avgMinutes = metric ? metric.avgMinutes : null
      const messageCount = metric?.messageCount ?? 0
      const sentMessages = volume?.sentMessages ?? 0
      const failedMessages = volume?.failedMessages ?? 0
      const customerResponses = customerResponseVolume?.customerResponses ?? 0
      const pendingConversations = pendingLoad?.pendingConversations ?? 0
      const latePendingConversations = pendingLoad?.latePendingConversations ?? 0
      const baseStatus = getTeamMemberPerformanceStatus(avgMinutes, messageCount, targetMinutes)
      const status = getOperationalStatus(baseStatus, pendingConversations, latePendingConversations, failedMessages)

      return {
        ...member,
        avgMinutes,
        messageCount,
        sentMessages,
        failedMessages,
        customerResponses,
        pendingConversations,
        latePendingConversations,
        status,
        note: getPerformanceNote(
          status,
          avgMinutes,
          targetMinutes,
          customerResponses,
          pendingConversations,
          latePendingConversations,
          failedMessages
        ),
      }
    })
    .sort((a, b) => {
      const order: Record<TeamMemberPerformanceStatus, number> = {
        late: 0,
        watch: 1,
        idle: 2,
        on_target: 3,
      }
      return order[a.status] - order[b.status] ||
        b.latePendingConversations - a.latePendingConversations ||
        b.pendingConversations - a.pendingConversations ||
        b.failedMessages - a.failedMessages ||
        b.customerResponses - a.customerResponses ||
        b.sentMessages - a.sentMessages ||
        a.agentName.localeCompare(b.agentName)
    })
}

export function formatTeamMemberResponseTime(avgMinutes: number | null): string {
  if (avgMinutes === null) {
    return '--'
  }

  const totalSeconds = Math.round(avgMinutes * 60)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60

  return `${minutes}m ${seconds}s`
}
