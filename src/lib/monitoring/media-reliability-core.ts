export type MediaReliabilitySupportAccountRelation =
  | { slug?: string | null; name?: string | null }
  | Array<{ slug?: string | null; name?: string | null }>
  | null
  | undefined

export type MediaReliabilityConversationRelation =
  | {
      id?: string | null
      squad_id?: string | null
      support_account_id?: string | null
      contact?: { name?: string | null; phone?: string | null } | Array<{ name?: string | null; phone?: string | null }> | null
      squad?: { name?: string | null } | Array<{ name?: string | null }> | null
      support_account?: MediaReliabilitySupportAccountRelation
    }
  | Array<{
      id?: string | null
      squad_id?: string | null
      support_account_id?: string | null
      contact?: { name?: string | null; phone?: string | null } | Array<{ name?: string | null; phone?: string | null }> | null
      squad?: { name?: string | null } | Array<{ name?: string | null }> | null
      support_account?: MediaReliabilitySupportAccountRelation
    }>
  | null
  | undefined

export type MediaReliabilityMessageRow = {
  id: string
  conversation_id: string | null
  body: string | null
  direction: string | null
  status: string | null
  created_at: string
  media_type: string | null
  media_url: string | null
  support_account_id?: string | null
  conversation?: MediaReliabilityConversationRelation
  support_account?: MediaReliabilitySupportAccountRelation
}

export type MediaReliabilitySample = {
  messageId: string
  conversationId: string | null
  contactName: string
  contactPhone: string | null
  squadName: string
  supportAccountName: string
  body: string
  direction: string | null
  status: string | null
  mediaType: string | null
  createdAt: string
}

export type MediaReliabilitySnapshot = {
  generatedAt: string
  period: string
  failedOutboundCount: number
  failedDocumentCount: number
  mediaWithoutUrlCount: number
  documentWithoutUrlCount: number
  sentDocumentCount: number
  totalDocumentCount: number
  samples: MediaReliabilitySample[]
  error?: string
}

type BuildMediaReliabilitySnapshotParams = {
  failedOutboundRows: MediaReliabilityMessageRow[]
  mediaWithoutUrlRows: MediaReliabilityMessageRow[]
  documentRows: MediaReliabilityMessageRow[]
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function cleanText(value: string | null | undefined, fallback: string): string {
  const normalized = (value ?? '').replace(/\s+/g, ' ').trim()
  return normalized || fallback
}

function getConversation(row: MediaReliabilityMessageRow) {
  return firstRelation(row.conversation)
}

function getSupportAccountName(row: MediaReliabilityMessageRow): string {
  const directAccount = firstRelation(row.support_account)
  const conversationAccount = firstRelation(getConversation(row)?.support_account)
  return cleanText(directAccount?.name ?? conversationAccount?.name, 'Conta sem nome')
}

function getContact(row: MediaReliabilityMessageRow) {
  return firstRelation(getConversation(row)?.contact)
}

function getSquad(row: MediaReliabilityMessageRow) {
  return firstRelation(getConversation(row)?.squad)
}

function buildSample(row: MediaReliabilityMessageRow): MediaReliabilitySample {
  const contact = getContact(row)
  const squad = getSquad(row)

  return {
    messageId: row.id,
    conversationId: row.conversation_id,
    contactName: cleanText(contact?.name, 'Contato sem nome'),
    contactPhone: cleanText(contact?.phone, '') || null,
    squadName: cleanText(squad?.name, 'Squad desconhecido'),
    supportAccountName: getSupportAccountName(row),
    body: cleanText(row.body, row.media_type ? `Mensagem ${row.media_type}` : 'Mensagem sem texto'),
    direction: row.direction,
    status: row.status,
    mediaType: row.media_type,
    createdAt: row.created_at,
  }
}

export function buildMediaReliabilitySnapshot(
  params: BuildMediaReliabilitySnapshotParams,
  options: { generatedAt?: string; period?: string; sampleLimit?: number; error?: string } = {}
): MediaReliabilitySnapshot {
  const sampleLimit = options.sampleLimit ?? 6
  const samplesById = new Map<string, MediaReliabilitySample>()

  for (const row of [...params.failedOutboundRows, ...params.mediaWithoutUrlRows]) {
    if (!samplesById.has(row.id)) {
      samplesById.set(row.id, buildSample(row))
    }
  }

  const documentWithoutUrlCount = params.mediaWithoutUrlRows.filter((row) => row.media_type === 'document').length
  const failedDocumentCount = params.failedOutboundRows.filter((row) => row.media_type === 'document').length
  const sentDocumentCount = params.documentRows.filter(
    (row) => row.direction === 'outbound' && row.status !== 'failed' && Boolean(row.media_url)
  ).length

  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    period: options.period ?? 'day',
    failedOutboundCount: params.failedOutboundRows.length,
    failedDocumentCount,
    mediaWithoutUrlCount: params.mediaWithoutUrlRows.length,
    documentWithoutUrlCount,
    sentDocumentCount,
    totalDocumentCount: params.documentRows.length,
    samples: Array.from(samplesById.values()).slice(0, sampleLimit),
    ...(options.error ? { error: options.error } : {}),
  }
}

export function buildEmptyMediaReliabilitySnapshot(error?: string): MediaReliabilitySnapshot {
  return {
    generatedAt: new Date().toISOString(),
    period: 'day',
    failedOutboundCount: 0,
    failedDocumentCount: 0,
    mediaWithoutUrlCount: 0,
    documentWithoutUrlCount: 0,
    sentDocumentCount: 0,
    totalDocumentCount: 0,
    samples: [],
    ...(error ? { error } : {}),
  }
}
