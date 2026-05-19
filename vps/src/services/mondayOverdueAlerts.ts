import { supabaseAdmin } from '../lib/supabase.js'
import {
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  fetchZapiWithClientTokenFallback,
  getConfiguredZapiAccounts,
  getZapiBaseUrl,
  getZapiHeaders,
} from '../lib/zapiAccounts.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'

const MONDAY_API_URL = 'https://api.monday.com/v2'
const MONDAY_DEFAULT_API_VERSION = '2026-04'
const MONDAY_BOARD_PAGE_LIMIT = 100
const MONDAY_BOARD_MAX_PAGES = 20
const MONDAY_ITEM_PAGE_LIMIT = 250
const MONDAY_GRAPHQL_MAX_ATTEMPTS = 3
const MONDAY_GRAPHQL_RETRY_BASE_DELAY_MS = 1000
const OFFICIAL_GROUP_CACHE_TTL_MS = 5 * 60 * 1000
const DEFAULT_OVERDUE_STATUS_LABELS = ['Atrasado']
const DEFAULT_COMPLETED_STATUS_LABELS = ['Finalizado', 'Concluido', 'Concluído']
const DEFAULT_BOARD_GROUP_ROUTES = [
  { matchers: ['crow', 'crow elevate'], groupNames: ['Crow - Elevate', 'Crow'] },
  { matchers: ['black panther'], groupNames: ['Black Panther'] },
  { matchers: ['jaguar'], groupNames: ['Jaguar'] },
  { matchers: ['monkey', 'monkey elevate'], groupNames: ['Monkey - Elevate', 'Monkey'] },
  { matchers: ['sphynx', 'sphynx elevate'], groupNames: ['Sphynx - Elevate', 'Sphynx'] },
  { matchers: ['fox', 'time fox', 'tts pro team'], groupNames: ['FOX - TTS PRO TEAM', 'Fox'] },
] as const
const MONDAY_COMMAND_AUDIT_ACTION = 'integration.monday.command' as const
const MONDAY_WEBHOOK_AUDIT_ACTION = 'integration.monday.webhook' as const
const MONDAY_OVERDUE_AUDIT_ACTION = 'integration.monday.overdue_alert' as const
const MONDAY_COMPLETION_AUDIT_ACTION = 'integration.monday.completion_alert' as const
const MONDAY_OVERDUE_BOOTSTRAP_ENTITY_ID = '__monday_overdue_alerts_bootstrap__'
const DEFAULT_COMPLETION_RECENT_WINDOW_HOURS = 48
const DEFAULT_COMMAND_LOOKBACK_DAYS = 90
const MONDAY_STATUS_WEBHOOK_EVENT = 'change_status_column_value'

type MondayGraphqlResponse<T> = {
  data?: T
  errors?: Array<{ message?: string }>
}

type MondayColumn = {
  id: string
  title: string
  type: string
}

type MondayFolder = {
  id: string
  name: string
}

type MondayBoard = {
  id: string
  name: string
  folder: MondayFolder | null
  columns: MondayColumn[]
}

type MondayBoardsResponse = {
  boards: MondayBoard[]
}

type MondayItemColumnValue = {
  id: string
  text: string | null
  type: string
}

type MondayItem = {
  id: string
  name: string
  url: string | null
  column_values: MondayItemColumnValue[]
}

type MondayItemsPage = {
  cursor: string | null
  items: MondayItem[]
}

type MondayBoardItemsResponse = {
  boards: Array<{
    items_page: MondayItemsPage | null
  }>
}

type MondayNextItemsPageResponse = {
  next_items_page: MondayItemsPage | null
}

type OfficialGroupContact = {
  id: string
  name: string
  phone: string
}

type RoutedMondayBoard = {
  id: string
  name: string
  folderName: string | null
  groupContact: OfficialGroupContact
  statusColumn: MondayColumn
  dueDateColumn: MondayColumn | null
  priorityColumn: MondayColumn | null
}

type MondayTrackedItem = {
  itemId: string
  boardId: string
  boardName: string
  folderName: string | null
  itemName: string
  itemUrl: string | null
  groupContact: OfficialGroupContact
  statusText: string
  dueDateText: string | null
  priorityText: string | null
  isOverdue: boolean
}

type MondayCommandTrackedItem = MondayTrackedItem & {
  commandCreatedAt: string
  requesterName: string | null
}

type MondayOverdueAlertsPreview = {
  bootstrapInitialized: boolean
  scannedBoards: number
  routedBoards: number
  trackedItems: number
  newOverdue: MondayTrackedItem[]
  resolved: MondayTrackedItem[]
  newCompleted: MondayCommandTrackedItem[]
  completionBaselined: MondayCommandTrackedItem[]
  completionCleared: MondayCommandTrackedItem[]
}

type MondayOverdueAlertEvent = 'overdue_notified' | 'resolved' | 'baseline_ignored'

type MondayOverdueAlertState = {
  event: MondayOverdueAlertEvent
  boardId: string | null
}

type MondayCompletionAlertEvent =
  | 'completed_notified'
  | 'completion_baseline_ignored'
  | 'completion_cleared'

type MondayCompletionAlertState = {
  event: MondayCompletionAlertEvent
  boardId: string | null
}

type MondayAuditRow = {
  entity_id: string | null
  created_at: string
  metadata: unknown
}

type MondayCommandAuditItem = {
  itemId: string
  boardId: string
  boardName: string | null
  taskName: string | null
  groupPhone: string
  groupName: string | null
  requesterName: string | null
  createdAt: string
}

type MondayWebhook = {
  id: string
  event: string | null
  config: string | null
}

type MondayWebhooksResponse = {
  webhooks: MondayWebhook[]
}

let cachedOfficialGroups:
  | {
      expiresAt: number
      contacts: OfficialGroupContact[]
    }
  | null = null

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim()
  return value || null
}

function readEnvList(name: string): string[] {
  return (readEnv(name) ?? '')
    .split(/[,\n;]/)
    .map((value) => value.trim())
    .filter(Boolean)
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function normalizeBoardMatcher(value: string | null | undefined): string {
  return normalizeText(value)
}

function normalizeComparableGroupName(value: string | null | undefined): string {
  return normalizeText(value)
}

function readMetadataStringValue(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }

  return null
}

function readBoardGroupOverrides(): Array<{ matcher: string; groupNames: string[] }> {
  return (readEnv('MONDAY_OVERDUE_BOARD_GROUPS') ?? '')
    .split(/[\n;]/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const separatorIndex = value.indexOf('=')
      if (separatorIndex === -1) {
        return null
      }

      const matcher = normalizeBoardMatcher(value.slice(0, separatorIndex))
      const groupNames = value
        .slice(separatorIndex + 1)
        .split(/[|,]/)
        .map((groupName) => groupName.trim())
        .filter(Boolean)

      return matcher && groupNames.length > 0 ? { matcher, groupNames } : null
    })
    .filter((value): value is { matcher: string; groupNames: string[] } => Boolean(value))
}

function readOverdueStatusLabels(): string[] {
  const configured = readEnvList('MONDAY_OVERDUE_STATUS_LABELS')
  return (configured.length > 0 ? configured : DEFAULT_OVERDUE_STATUS_LABELS).map(normalizeText)
}

function readCompletedStatusLabels(): string[] {
  const configured = readEnvList('MONDAY_COMPLETED_STATUS_LABELS')
  return (configured.length > 0 ? configured : DEFAULT_COMPLETED_STATUS_LABELS).map(normalizeText)
}

function readCompletionRecentWindowMs(): number {
  const rawHours = Number(readEnv('MONDAY_COMPLETION_RECENT_WINDOW_HOURS'))
  const safeHours =
    Number.isFinite(rawHours) && rawHours > 0 ? rawHours : DEFAULT_COMPLETION_RECENT_WINDOW_HOURS
  return safeHours * 60 * 60 * 1000
}

function readCommandLookbackDays(): number {
  const rawDays = Number(readEnv('MONDAY_COMMAND_LOOKBACK_DAYS'))
  return Number.isFinite(rawDays) && rawDays > 0 ? rawDays : DEFAULT_COMMAND_LOOKBACK_DAYS
}

export function readMondayWebhookSecret(): string | null {
  return readEnv('MONDAY_WEBHOOK_SECRET')
}

function buildMondayWebhookCallbackUrl(): string | null {
  const configuredUrl = readEnv('MONDAY_WEBHOOK_PUBLIC_URL') ?? readEnv('WEBHOOK_PUBLIC_URL')
  if (!configuredUrl) {
    return null
  }

  const secret = readMondayWebhookSecret()
  const normalizedUrl = configuredUrl.trim()
  if (!secret) {
    return normalizedUrl
  }

  const separator = normalizedUrl.includes('?') ? '&' : '?'
  return `${normalizedUrl}${separator}secret=${encodeURIComponent(secret)}`
}

function isMondayOverdueAlertsEnabled(): boolean {
  return process.env.ENABLE_MONDAY_OVERDUE_ALERTS === 'true'
}

function getMondayOverdueAlertZapiAccount() {
  const accounts = getConfiguredZapiAccounts()
  return accounts.find((account) => account.slug === DEFAULT_SUPPORT_ACCOUNT_SLUG) ?? accounts[0] ?? null
}

function isMondaySubitemsBoard(board: Pick<MondayBoard, 'name'>): boolean {
  return normalizeText(board.name).startsWith('subelementos de')
}

function findColumnByTitle(
  columns: MondayColumn[],
  envOverride: string,
  titleCandidates: string[],
  preferredTypes: string[]
): MondayColumn {
  const overrideId = readEnv(envOverride)
  if (overrideId) {
    const overriddenColumn = columns.find((column) => column.id === overrideId)
    if (overriddenColumn) {
      return overriddenColumn
    }

    throw new Error(`Coluna configurada em ${envOverride} nao existe no quadro.`)
  }

  const normalizedTitles = titleCandidates.map(normalizeText)
  const titleMatches = columns.filter((column) => normalizedTitles.includes(normalizeText(column.title)))
  const preferredMatch = titleMatches.find((column) => preferredTypes.includes(column.type))

  if (preferredMatch) {
    return preferredMatch
  }

  if (titleMatches.length === 1) {
    return titleMatches[0]
  }

  throw new Error(`Nao encontrei a coluna "${titleCandidates[0]}" no quadro do Monday.`)
}

function findOptionalColumnByTitle(
  columns: MondayColumn[],
  envOverride: string,
  titleCandidates: string[],
  preferredTypes: string[]
): MondayColumn | null {
  try {
    return findColumnByTitle(columns, envOverride, titleCandidates, preferredTypes)
  } catch (error) {
    if (readEnv(envOverride)) {
      throw error
    }

    return null
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRetryableMondayStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status < 600)
}

function getMondayErrorFingerprint(error: unknown): string {
  const causeCode = typeof (error as { cause?: { code?: unknown } }).cause?.code === 'string'
    ? (error as { cause: { code: string } }).cause.code
    : ''
  return `${error instanceof Error ? error.message : String(error)} ${causeCode}`
}

function isRetryableMondayError(error: unknown): boolean {
  return /fetch failed|network|timeout|timed out|ECONNRESET|ETIMEDOUT|UND_ERR|internal server error|HTTP (408|429|5\d\d)/i.test(
    getMondayErrorFingerprint(error)
  )
}

async function waitBeforeMondayRetry(attempt: number): Promise<void> {
  await wait(MONDAY_GRAPHQL_RETRY_BASE_DELAY_MS * attempt)
}
async function mondayGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  apiVersion = readEnv('MONDAY_OVERDUE_API_VERSION') ?? MONDAY_DEFAULT_API_VERSION
): Promise<T> {
  const token = readEnv('MONDAY_API_TOKEN')
  if (!token) {
    throw new Error('MONDAY_API_TOKEN nao configurado.')
  }

  let lastError: unknown = null

  for (let attempt = 1; attempt <= MONDAY_GRAPHQL_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchImpl(MONDAY_API_URL, {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json',
          'API-Version': apiVersion,
        },
        body: JSON.stringify({ query, variables }),
      })

      const payload = await response.json().catch(() => null) as MondayGraphqlResponse<T> | null
      if (!response.ok) {
        const error = new Error(`Monday retornou HTTP ${response.status}.`)
        lastError = error
        if (attempt < MONDAY_GRAPHQL_MAX_ATTEMPTS && isRetryableMondayStatus(response.status)) {
          await waitBeforeMondayRetry(attempt)
          continue
        }
        throw error
      }

      const errorMessage = payload?.errors?.find((error) => error.message)?.message
      if (errorMessage) {
        const error = new Error(errorMessage)
        lastError = error
        if (attempt < MONDAY_GRAPHQL_MAX_ATTEMPTS && isRetryableMondayError(error)) {
          await waitBeforeMondayRetry(attempt)
          continue
        }
        throw error
      }

      if (!payload?.data) {
        throw new Error('Monday nao retornou dados.')
      }

      return payload.data
    } catch (error) {
      lastError = error
      if (attempt < MONDAY_GRAPHQL_MAX_ATTEMPTS && isRetryableMondayError(error)) {
        await waitBeforeMondayRetry(attempt)
        continue
      }
      throw error
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Monday request failed')
}
async function fetchMondayBoardsByIds(ids: string[]): Promise<MondayBoard[]> {
  const data = await mondayGraphql<MondayBoardsResponse>(
    `
      query BoardsByIds($ids: [ID!]) {
        boards(ids: $ids) {
          id
          name
          folder {
            id
            name
          }
          columns {
            id
            title
            type
          }
        }
      }
    `,
    { ids }
  )

  return data.boards ?? []
}

async function fetchMondayBoardWebhooks(boardId: string): Promise<MondayWebhook[]> {
  const data = await mondayGraphql<MondayWebhooksResponse>(
    `
      query BoardWebhooks($boardId: ID!) {
        webhooks(board_id: $boardId) {
          id
          event
          config
        }
      }
    `,
    { boardId }
  )

  return data.webhooks ?? []
}

async function createMondayStatusWebhook(boardId: string, url: string): Promise<string> {
  const data = await mondayGraphql<{
    create_webhook: {
      id: string
    }
  }>(
    `
      mutation CreateBoardStatusWebhook($boardId: ID!, $url: String!) {
        create_webhook(board_id: $boardId, url: $url, event: change_status_column_value) {
          id
        }
      }
    `,
    { boardId, url }
  )

  return data.create_webhook.id
}

async function fetchMondayBoardsPage(page: number): Promise<MondayBoard[]> {
  const workspaceIds = readEnvList('MONDAY_WORKSPACE_IDS')
  const query = workspaceIds.length > 0
    ? `
        query BoardsPage($limit: Int!, $page: Int!, $workspaceIds: [ID!]) {
          boards(limit: $limit, page: $page, workspace_ids: $workspaceIds) {
            id
            name
            folder {
              id
              name
            }
            columns {
              id
              title
              type
            }
          }
        }
      `
    : `
        query BoardsPage($limit: Int!, $page: Int!) {
          boards(limit: $limit, page: $page) {
            id
            name
            folder {
              id
              name
            }
            columns {
              id
              title
              type
            }
          }
        }
      `

  const data = await mondayGraphql<MondayBoardsResponse>(
    query,
    workspaceIds.length > 0
      ? { limit: MONDAY_BOARD_PAGE_LIMIT, page, workspaceIds }
      : { limit: MONDAY_BOARD_PAGE_LIMIT, page }
  )

  return data.boards ?? []
}

async function fetchCandidateBoards(): Promise<MondayBoard[]> {
  const explicitIds = readEnvList('MONDAY_OVERDUE_BOARD_IDS')
  const rawBoards = explicitIds.length > 0
    ? await fetchMondayBoardsByIds(explicitIds)
    : await (async () => {
        const boards: MondayBoard[] = []
        for (let page = 1; page <= MONDAY_BOARD_MAX_PAGES; page += 1) {
          let pageBoards: MondayBoard[] = []
          try {
            pageBoards = await fetchMondayBoardsPage(page)
          } catch (error) {
            console.error('[monday-overdue] failed to fetch boards page', {
              page,
              reason: error instanceof Error ? error.message : String(error),
            })
            break
          }

          boards.push(...pageBoards)

          if (pageBoards.length < MONDAY_BOARD_PAGE_LIMIT) {
            break
          }

          await wait(500)
        }

        return boards
      })()

  return rawBoards.filter((board) => !isMondaySubitemsBoard(board))
}

function resolveBoardAlertGroupNames(board: {
  id: string
  name: string
  folder: { name: string } | null
}): string[] | null {
  const overrides = readBoardGroupOverrides()
  const exactCandidates = [
    board.id.trim(),
    normalizeBoardMatcher(board.name),
    normalizeBoardMatcher(board.folder?.name),
  ].filter(Boolean)

  for (const candidate of exactCandidates) {
    const override = overrides.find((entry) => entry.matcher === candidate)
    if (override) {
      return override.groupNames
    }
  }

  const searchable = [
    normalizeBoardMatcher(board.folder?.name),
    normalizeBoardMatcher(board.name),
  ].filter(Boolean)

  for (const route of DEFAULT_BOARD_GROUP_ROUTES) {
    const matched = searchable.some((candidate) =>
      route.matchers.some((matcher) => candidate.includes(matcher))
    )

    if (matched) {
      return [...route.groupNames]
    }
  }

  return null
}

async function fetchOfficialGroupContacts(): Promise<OfficialGroupContact[]> {
  if (cachedOfficialGroups && cachedOfficialGroups.expiresAt > Date.now()) {
    return cachedOfficialGroups.contacts
  }

  const { data, error } = await supabaseAdmin
    .from('contacts')
    .select('id, name, phone')
    .or('phone.like.%-group,phone.like.%@g.us')

  if (error) {
    throw error
  }

  const contacts = (data ?? [])
    .filter((contact) => typeof contact.name === 'string' && typeof contact.phone === 'string')
    .map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
    }))

  cachedOfficialGroups = {
    expiresAt: Date.now() + OFFICIAL_GROUP_CACHE_TTL_MS,
    contacts,
  }

  return contacts
}

function pickMondayAlertGroupContact(
  configuredNames: string[],
  contacts: OfficialGroupContact[]
): OfficialGroupContact | null {
  for (const configuredName of configuredNames) {
    const normalizedConfiguredName = normalizeComparableGroupName(configuredName)
    const exactMatch = contacts.find(
      (contact) => normalizeComparableGroupName(contact.name) === normalizedConfiguredName
    )

    if (exactMatch) {
      return exactMatch
    }
  }

  for (const configuredName of configuredNames) {
    const normalizedConfiguredName = normalizeComparableGroupName(configuredName)
    const partialMatch = contacts.find((contact) =>
      normalizeComparableGroupName(contact.name).includes(normalizedConfiguredName)
    )

    if (partialMatch) {
      return partialMatch
    }
  }

  return null
}

async function fetchBoardItems(
  board: RoutedMondayBoard,
  columnIds: string[]
): Promise<MondayItem[]> {
  const firstPage = await mondayGraphql<MondayBoardItemsResponse>(
    `
      query BoardItemsPage($boardId: ID!, $limit: Int!, $columnIds: [String!]) {
        boards(ids: [$boardId]) {
          items_page(limit: $limit) {
            cursor
            items {
              id
              name
              url
              column_values(ids: $columnIds) {
                id
                text
                type
              }
            }
          }
        }
      }
    `,
    {
      boardId: board.id,
      limit: MONDAY_ITEM_PAGE_LIMIT,
      columnIds,
    }
  )

  const page = firstPage.boards[0]?.items_page
  const items = [...(page?.items ?? [])]
  let cursor = page?.cursor ?? null

  while (cursor) {
    await wait(500)
    const nextPage = await mondayGraphql<MondayNextItemsPageResponse>(
      `
        query NextBoardItemsPage($cursor: String!, $limit: Int!, $columnIds: [String!]) {
          next_items_page(cursor: $cursor, limit: $limit) {
            cursor
            items {
              id
              name
              url
              column_values(ids: $columnIds) {
                id
                text
                type
              }
            }
          }
        }
      `,
      {
        cursor,
        limit: MONDAY_ITEM_PAGE_LIMIT,
        columnIds,
      }
    )

    const nextItemsPage = nextPage.next_items_page
    items.push(...(nextItemsPage?.items ?? []))
    cursor = nextItemsPage?.cursor ?? null
  }

  return items
}

function getColumnValueText(
  columnValues: MondayItemColumnValue[],
  columnId: string | null
): string | null {
  if (!columnId) {
    return null
  }

  const value = columnValues.find((columnValue) => columnValue.id === columnId)?.text?.trim()
  return value || null
}

function isOverdueStatusLabel(statusText: string): boolean {
  return readOverdueStatusLabels().includes(normalizeText(statusText))
}

function isCompletedStatusLabel(statusText: string): boolean {
  return readCompletedStatusLabels().includes(normalizeText(statusText))
}

function toTrackedItem(board: RoutedMondayBoard, item: MondayItem): MondayTrackedItem {
  const statusText = getColumnValueText(item.column_values, board.statusColumn.id) ?? ''
  const dueDateText = getColumnValueText(item.column_values, board.dueDateColumn?.id ?? null)
  const priorityText = getColumnValueText(item.column_values, board.priorityColumn?.id ?? null)

  return {
    itemId: item.id,
    boardId: board.id,
    boardName: board.name,
    folderName: board.folderName,
    itemName: item.name,
    itemUrl: item.url,
    groupContact: board.groupContact,
    statusText,
    dueDateText,
    priorityText,
    isOverdue: isOverdueStatusLabel(statusText),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readAlertStateFromMetadata(metadata: unknown): MondayOverdueAlertState | null {
  if (!isRecord(metadata)) {
    return null
  }

  const event = metadata.event
  if (event !== 'overdue_notified' && event !== 'resolved' && event !== 'baseline_ignored') {
    return null
  }

  const boardId = readMetadataStringValue(metadata.mondayBoardId)

  return {
    event,
    boardId,
  }
}

function readCompletionAlertStateFromMetadata(metadata: unknown): MondayCompletionAlertState | null {
  if (!isRecord(metadata)) {
    return null
  }

  const event = metadata.event
  if (
    event !== 'completed_notified' &&
    event !== 'completion_baseline_ignored' &&
    event !== 'completion_cleared'
  ) {
    return null
  }

  const boardId = readMetadataStringValue(metadata.mondayBoardId)

  return {
    event,
    boardId,
  }
}

async function loadLatestOverdueAlertStates(
  itemIds: string[]
): Promise<Map<string, MondayOverdueAlertState>> {
  const latestByItemId = new Map<string, MondayOverdueAlertState>()
  const uniqueItemIds = Array.from(new Set(itemIds.filter(Boolean)))

  for (let start = 0; start < uniqueItemIds.length; start += 100) {
    const chunk = uniqueItemIds.slice(start, start + 100)
    if (chunk.length === 0) {
      continue
    }

    const { data, error } = await supabaseAdmin
      .from('audit_events')
      .select('entity_id, created_at, metadata')
      .eq('action', MONDAY_OVERDUE_AUDIT_ACTION)
      .in('entity_id', chunk)
      .order('created_at', { ascending: false })

    if (error) {
      throw error
    }

    for (const row of (data ?? []) as MondayAuditRow[]) {
      const itemId = row.entity_id?.trim()
      if (!itemId || latestByItemId.has(itemId)) {
        continue
      }

      const state = readAlertStateFromMetadata(row.metadata)
      if (!state) {
        continue
      }

      latestByItemId.set(itemId, state)
    }
  }

  return latestByItemId
}

async function loadLatestCompletionAlertStates(
  itemIds: string[]
): Promise<Map<string, MondayCompletionAlertState>> {
  const latestByItemId = new Map<string, MondayCompletionAlertState>()
  const uniqueItemIds = Array.from(new Set(itemIds.filter(Boolean)))

  for (let start = 0; start < uniqueItemIds.length; start += 100) {
    const chunk = uniqueItemIds.slice(start, start + 100)
    if (chunk.length === 0) {
      continue
    }

    const { data, error } = await supabaseAdmin
      .from('audit_events')
      .select('entity_id, created_at, metadata')
      .eq('action', MONDAY_COMPLETION_AUDIT_ACTION)
      .in('entity_id', chunk)
      .order('created_at', { ascending: false })

    if (error) {
      throw error
    }

    for (const row of (data ?? []) as MondayAuditRow[]) {
      const itemId = row.entity_id?.trim()
      if (!itemId || latestByItemId.has(itemId)) {
        continue
      }

      const state = readCompletionAlertStateFromMetadata(row.metadata)
      if (!state) {
        continue
      }

      latestByItemId.set(itemId, state)
    }
  }

  return latestByItemId
}

function readMondayCommandItemFromMetadata(
  metadata: unknown,
  createdAt: string
): MondayCommandAuditItem | null {
  if (!isRecord(metadata)) {
    return null
  }

  const itemId = readMetadataStringValue(metadata.mondayItemId) ?? ''
  const boardId = readMetadataStringValue(metadata.mondayBoardId) ?? ''
  const groupPhone = readMetadataStringValue(metadata.groupPhone) ?? ''

  if (!itemId || !boardId || !groupPhone) {
    return null
  }

  const boardName = readMetadataStringValue(metadata.mondayBoardName)
  const taskName = readMetadataStringValue(metadata.task)
  const groupName = readMetadataStringValue(metadata.groupName)
  const requesterName = readMetadataStringValue(metadata.requesterName)

  return {
    itemId,
    boardId,
    boardName,
    taskName,
    groupPhone,
    groupName,
    requesterName,
    createdAt,
  }
}

async function loadMondayCommandTrackedItems(): Promise<Map<string, MondayCommandAuditItem>> {
  const cutoffDate = new Date(Date.now() - readCommandLookbackDays() * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('created_at, metadata')
    .eq('action', MONDAY_COMMAND_AUDIT_ACTION)
    .eq('status', 'success')
    .gte('created_at', cutoffDate)
    .order('created_at', { ascending: false })
    .limit(2000)

  if (error) {
    throw error
  }

  const latestByItemId = new Map<string, MondayCommandAuditItem>()

  for (const row of (data ?? []) as MondayAuditRow[]) {
    const item = readMondayCommandItemFromMetadata(row.metadata, row.created_at)
    if (!item || latestByItemId.has(item.itemId)) {
      continue
    }

    latestByItemId.set(item.itemId, item)
  }

  return latestByItemId
}

async function findMondayCommandTrackedItem(itemId: string): Promise<MondayCommandAuditItem | null> {
  const { data: directRows, error: directError } = await supabaseAdmin
    .from('audit_events')
    .select('created_at, metadata')
    .eq('action', MONDAY_COMMAND_AUDIT_ACTION)
    .eq('status', 'success')
    .eq('entity_type', 'monday_item')
    .eq('entity_id', itemId)
    .order('created_at', { ascending: false })
    .limit(1)

  if (directError) {
    throw directError
  }

  const directMatch = (directRows ?? [])
    .map((row) => readMondayCommandItemFromMetadata(row.metadata, row.created_at))
    .find((row): row is MondayCommandAuditItem => Boolean(row))

  if (directMatch) {
    return directMatch
  }

  return (await loadMondayCommandTrackedItems()).get(itemId) ?? null
}

function toCommandGroupContact(commandAuditItem: MondayCommandAuditItem): OfficialGroupContact {
  return {
    id: `command:${commandAuditItem.itemId}`,
    phone: commandAuditItem.groupPhone,
    name: commandAuditItem.groupName ?? commandAuditItem.boardName ?? 'Grupo de origem',
  }
}

function buildCommandRoutedBoard(board: MondayBoard, commandAuditItem: MondayCommandAuditItem): RoutedMondayBoard | null {
  const statusColumn = findOptionalColumnByTitle(
    board.columns,
    'MONDAY_OVERDUE_STATUS_COLUMN_ID',
    ['Status', 'Situacao', 'SituaÃ§Ã£o'],
    ['color', 'status']
  )

  if (!statusColumn) {
    return null
  }

  return {
    id: board.id,
    name: board.name,
    folderName: board.folder?.name ?? null,
    groupContact: toCommandGroupContact(commandAuditItem),
    statusColumn,
    dueDateColumn: findOptionalColumnByTitle(
      board.columns,
      'MONDAY_OVERDUE_DUE_DATE_COLUMN_ID',
      ['Cronograma', 'Prazo', 'Deadline', 'Due date', 'Data'],
      ['timeline', 'date']
    ),
    priorityColumn: findOptionalColumnByTitle(
      board.columns,
      'MONDAY_OVERDUE_PRIORITY_COLUMN_ID',
      ['Prioridade', 'Priority'],
      ['color', 'status', 'dropdown']
    ),
  }
}

async function loadTrackedCommandItem(commandAuditItem: MondayCommandAuditItem): Promise<MondayCommandTrackedItem | null> {
  const board = (await fetchMondayBoardsByIds([commandAuditItem.boardId]))[0]
  if (!board) {
    return null
  }

  const routedBoard = buildCommandRoutedBoard(board, commandAuditItem)
  if (!routedBoard) {
    return null
  }

  const item = (
    await fetchBoardItems(
      routedBoard,
      Array.from(
        new Set([
          routedBoard.statusColumn.id,
          routedBoard.dueDateColumn?.id ?? null,
          routedBoard.priorityColumn?.id ?? null,
        ].filter((value): value is string => Boolean(value)))
      )
    )
  ).find((boardItem) => boardItem.id === commandAuditItem.itemId)

  if (!item) {
    return null
  }

  return {
    ...toTrackedItem(routedBoard, item),
    commandCreatedAt: commandAuditItem.createdAt,
    requesterName: commandAuditItem.requesterName,
  }
}

async function hasMondayOverdueBootstrapMarker(): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('entity_id')
    .eq('action', MONDAY_OVERDUE_AUDIT_ACTION)
    .eq('entity_id', MONDAY_OVERDUE_BOOTSTRAP_ENTITY_ID)
    .limit(1)

  if (error) {
    throw error
  }

  return (data ?? []).length > 0
}

function hasActiveOverdueState(
  latestState: MondayOverdueAlertState | undefined,
  boardId: string
): boolean {
  return Boolean(
    latestState &&
      latestState.boardId === boardId &&
      (latestState.event === 'overdue_notified' || latestState.event === 'baseline_ignored')
  )
}

function hasActiveCompletionState(
  latestState: MondayCompletionAlertState | undefined,
  boardId: string
): boolean {
  return Boolean(
    latestState &&
      latestState.boardId === boardId &&
      (latestState.event === 'completed_notified' || latestState.event === 'completion_baseline_ignored')
  )
}

function computeMondayOverdueTransitions(
  trackedItems: MondayTrackedItem[],
  latestStates: Map<string, MondayOverdueAlertState>
): {
  newOverdue: MondayTrackedItem[]
  resolved: MondayTrackedItem[]
} {
  const newOverdue: MondayTrackedItem[] = []
  const resolved: MondayTrackedItem[] = []

  for (const item of trackedItems) {
    const latestState = latestStates.get(item.itemId)

    if (item.isOverdue) {
      if (!hasActiveOverdueState(latestState, item.boardId)) {
        newOverdue.push(item)
      }
      continue
    }

    if (hasActiveOverdueState(latestState, item.boardId)) {
      resolved.push(item)
    }
  }

  return { newOverdue, resolved }
}

function computeMondayCompletionTransitions(
  trackedItems: MondayCommandTrackedItem[],
  latestStates: Map<string, MondayCompletionAlertState>
): {
  newCompleted: MondayCommandTrackedItem[]
  completionBaselined: MondayCommandTrackedItem[]
  completionCleared: MondayCommandTrackedItem[]
} {
  const newCompleted: MondayCommandTrackedItem[] = []
  const completionBaselined: MondayCommandTrackedItem[] = []
  const completionCleared: MondayCommandTrackedItem[] = []
  const completionRecentWindowMs = readCompletionRecentWindowMs()
  const now = Date.now()

  for (const item of trackedItems) {
    const latestState = latestStates.get(item.itemId)

    if (!isCompletedStatusLabel(item.statusText)) {
      if (hasActiveCompletionState(latestState, item.boardId)) {
        completionCleared.push(item)
      }
      continue
    }

    if (hasActiveCompletionState(latestState, item.boardId)) {
      continue
    }

    if (latestState?.boardId === item.boardId && latestState.event === 'completion_cleared') {
      newCompleted.push(item)
      continue
    }

    const createdAt = Date.parse(item.commandCreatedAt)
    if (Number.isFinite(createdAt) && now - createdAt <= completionRecentWindowMs) {
      newCompleted.push(item)
      continue
    }

    completionBaselined.push(item)
  }

  return { newCompleted, completionBaselined, completionCleared }
}

function buildMondayOverdueAlertMessage(items: MondayTrackedItem[]): string {
  const groupedByBoard = new Map<string, MondayTrackedItem[]>()

  for (const item of items) {
    const key = `${item.boardId}:${item.boardName}`
    const existing = groupedByBoard.get(key)
    if (existing) {
      existing.push(item)
    } else {
      groupedByBoard.set(key, [item])
    }
  }

  const lines: string[] = ['*Demandas atrasadas no Monday*', '']

  lines[0] = '*Demandas atrasadas no Monday*'
  for (const boardItems of groupedByBoard.values()) {
    const boardName = boardItems[0]?.boardName ?? 'Quadro'
    lines.push(`*${boardName}*`)

    boardItems.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.itemName}`)
      if (item.dueDateText) {
        lines.push(`Prazo: ${item.dueDateText}`)
      }
      if (item.priorityText) {
        lines.push(`Prioridade: ${item.priorityText}`)
      }
      if (item.itemUrl) {
        lines.push(`Link: ${item.itemUrl}`)
      }
      if (index < boardItems.length - 1) {
        lines.push('')
      }
    })

    lines.push('')
  }

  return lines.join('\n').trim()
}

function buildMondayCompletedAlertMessage(items: MondayCommandTrackedItem[]): string {
  const groupedByBoard = new Map<string, MondayCommandTrackedItem[]>()

  for (const item of items) {
    const key = `${item.boardId}:${item.boardName}`
    const existing = groupedByBoard.get(key)
    if (existing) {
      existing.push(item)
    } else {
      groupedByBoard.set(key, [item])
    }
  }

  const lines: string[] = ['*Demandas finalizadas no Monday*', '']

  lines[0] = items.length === 1
    ? '*Demanda finalizada no Monday*'
    : '*Demandas finalizadas no Monday*'
  for (const boardItems of groupedByBoard.values()) {
    const boardName = boardItems[0]?.boardName ?? 'Quadro'
    lines.push(`*Quadro:* ${boardName}`)

    boardItems.forEach((item, index) => {
      lines.push(`${index + 1}. *${item.itemName}*`)
      if (item.requesterName) {
        lines.push(`Solicitante: ${item.requesterName}`)
      }
      lines.push(`Status: ${item.statusText || 'Finalizado'}`)
      if (item.priorityText) {
        lines.push(`Prioridade: ${item.priorityText}`)
      }
      if (item.dueDateText) {
        lines.push(`Prazo: ${item.dueDateText}`)
      }
      if (item.itemUrl) {
        lines.push(`Link: ${item.itemUrl}`)
      }
      if (index < boardItems.length - 1) {
        lines.push('')
      }
    })

    lines.push('')
  }

  return lines.join('\n').trim()
}

function buildMondayOverdueAlertMessageChunks(
  items: MondayTrackedItem[],
  maxItemsPerMessage = 5
): string[] {
  return chunkMondayOverdueItems(items, maxItemsPerMessage).map((chunk) =>
    buildMondayOverdueAlertMessage(chunk)
  )
}

function chunkMondayOverdueItems<T extends MondayTrackedItem>(
  items: T[],
  maxItemsPerMessage = 5
): T[][] {
  if (items.length === 0) {
    return []
  }

  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += maxItemsPerMessage) {
    chunks.push(items.slice(index, index + maxItemsPerMessage))
  }

  return chunks
}

async function sendTextToGroup(phone: string, message: string): Promise<void> {
  const account = getMondayOverdueAlertZapiAccount()
  if (!account) {
    throw new Error('Z-API nao configurada para alertas de atraso do Monday.')
  }

  const response = await fetchZapiWithClientTokenFallback(`${getZapiBaseUrl(account)}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getZapiHeaders(account),
    },
    body: JSON.stringify({
      phone: phone.trim().endsWith('@g.us') ? phone.trim().replace(/@g\.us$/i, '-group') : phone.trim(),
      message,
    }),
  })

  if (response.ok) {
    return
  }

  const rawBody = await response.text().catch(() => '')
  throw new Error(`Falha ao enviar alerta do Monday (${response.status}): ${rawBody}`)
}

function groupItemsByPhone<T extends MondayTrackedItem>(items: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>()

  for (const item of items) {
    const phone = item.groupContact.phone
    const existing = grouped.get(phone)
    if (existing) {
      existing.push(item)
    } else {
      grouped.set(phone, [item])
    }
  }

  return grouped
}

function buildFallbackCommandTrackedItem(
  commandAuditItem: MondayCommandAuditItem,
  statusText: string
): MondayCommandTrackedItem {
  return {
    itemId: commandAuditItem.itemId,
    boardId: commandAuditItem.boardId,
    boardName: commandAuditItem.boardName ?? 'Quadro',
    folderName: null,
    itemName: commandAuditItem.taskName ?? commandAuditItem.itemId,
    itemUrl: null,
    groupContact: toCommandGroupContact(commandAuditItem),
    statusText,
    dueDateText: null,
    priorityText: null,
    isOverdue: isOverdueStatusLabel(statusText),
    commandCreatedAt: commandAuditItem.createdAt,
    requesterName: commandAuditItem.requesterName,
  }
}

async function findStoredMondayRealtimeWebhook(boardId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('metadata')
    .eq('action', MONDAY_WEBHOOK_AUDIT_ACTION)
    .eq('entity_type', 'monday_board')
    .eq('entity_id', boardId)
    .eq('status', 'success')
    .order('created_at', { ascending: false })
    .limit(5)

  if (error) {
    throw error
  }

  for (const row of data ?? []) {
    if (!isRecord(row.metadata)) {
      continue
    }

    if (row.metadata.event !== MONDAY_STATUS_WEBHOOK_EVENT) {
      continue
    }

    const webhookId = readMetadataStringValue(row.metadata.mondayWebhookId)
    if (webhookId) {
      return webhookId
    }
  }

  return null
}

export async function ensureMondayRealtimeCompletionWebhook(boardId: string): Promise<{
  status: 'disabled' | 'existing' | 'created'
  webhookId: string | null
  url: string | null
}> {
  const url = buildMondayWebhookCallbackUrl()
  if (!url) {
    return {
      status: 'disabled',
      webhookId: null,
      url: null,
    }
  }

  try {
    const existingWebhooks = await fetchMondayBoardWebhooks(boardId)
    const existingStatusWebhook = existingWebhooks.find(
      (webhook) => webhook.event === MONDAY_STATUS_WEBHOOK_EVENT
    )

    if (existingStatusWebhook) {
      await recordIntegrationAuditEvent({
        action: MONDAY_WEBHOOK_AUDIT_ACTION,
        status: 'success',
        entityType: 'monday_board',
        entityId: boardId,
        metadata: {
          event: MONDAY_STATUS_WEBHOOK_EVENT,
          mondayWebhookId: existingStatusWebhook.id,
          url,
          state: 'existing_remote',
        },
      })

      return {
        status: 'existing',
        webhookId: existingStatusWebhook.id,
        url,
      }
    }
  } catch (error) {
    const storedWebhookId = await findStoredMondayRealtimeWebhook(boardId).catch(() => null)
    if (storedWebhookId) {
      return {
        status: 'existing',
        webhookId: storedWebhookId,
        url,
      }
    }

    console.warn('[monday-webhook] failed to inspect existing board webhooks before create', {
      boardId,
      error,
    })
  }

  try {
    const webhookId = await createMondayStatusWebhook(boardId, url)

    await recordIntegrationAuditEvent({
      action: MONDAY_WEBHOOK_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_board',
      entityId: boardId,
      metadata: {
        event: MONDAY_STATUS_WEBHOOK_EVENT,
        mondayWebhookId: webhookId,
        url,
        state: 'created',
      },
    })

    return {
      status: 'created',
      webhookId,
      url,
    }
  } catch (error) {
    await recordIntegrationAuditEvent({
      action: MONDAY_WEBHOOK_AUDIT_ACTION,
      status: 'failure',
      entityType: 'monday_board',
      entityId: boardId,
      metadata: {
        event: MONDAY_STATUS_WEBHOOK_EVENT,
        url,
        reason: error instanceof Error ? error.message : String(error),
      },
    })

    throw error
  }
}

export async function processMondayRealtimeStatusChange(input: {
  boardId: string
  itemId: string
  statusText: string | null
}): Promise<{
  processed: boolean
  reason:
    | 'not_command_item'
    | 'not_completed'
    | 'completion_cleared'
    | 'already_notified'
    | 'item_not_found'
    | 'stale_status'
    | 'completed_notified'
}> {
  const commandAuditItem = await findMondayCommandTrackedItem(input.itemId)
  if (!commandAuditItem) {
    return {
      processed: false,
      reason: 'not_command_item',
    }
  }

  const latestState = (await loadLatestCompletionAlertStates([input.itemId])).get(input.itemId)
  const boardId = input.boardId || commandAuditItem.boardId

  if (!isCompletedStatusLabel(input.statusText ?? '')) {
    if (hasActiveCompletionState(latestState, boardId)) {
      await recordClearedCompletedItems([
        buildFallbackCommandTrackedItem(commandAuditItem, input.statusText ?? ''),
      ])

      return {
        processed: false,
        reason: 'completion_cleared',
      }
    }

    return {
      processed: false,
      reason: 'not_completed',
    }
  }

  if (hasActiveCompletionState(latestState, boardId)) {
    return {
      processed: false,
      reason: 'already_notified',
    }
  }

  const trackedItem = await loadTrackedCommandItem(commandAuditItem)
  if (!trackedItem) {
    return {
      processed: false,
      reason: 'item_not_found',
    }
  }

  if (!isCompletedStatusLabel(trackedItem.statusText)) {
    return {
      processed: false,
      reason: 'stale_status',
    }
  }

  await sendTextToGroup(commandAuditItem.groupPhone, buildMondayCompletedAlertMessage([trackedItem]))
  await recordSentCompletedItems([trackedItem])

  return {
    processed: true,
    reason: 'completed_notified',
  }
}

async function recordResolvedOverdueItems(items: MondayTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_OVERDUE_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'resolved',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayStatusLabel: item.statusText,
      },
    })
  ))
}

async function recordBaselinedCompletedItems(items: MondayCommandTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_COMPLETION_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'completion_baseline_ignored',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayItemUrl: item.itemUrl,
        mondayStatusLabel: item.statusText,
        mondayDueDate: item.dueDateText,
        mondayPriority: item.priorityText,
        groupPhone: item.groupContact.phone,
        groupName: item.groupContact.name,
      },
    })
  ))
}

async function recordClearedCompletedItems(items: MondayCommandTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_COMPLETION_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'completion_cleared',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayItemUrl: item.itemUrl,
        mondayStatusLabel: item.statusText,
        mondayDueDate: item.dueDateText,
        mondayPriority: item.priorityText,
        groupPhone: item.groupContact.phone,
        groupName: item.groupContact.name,
      },
    })
  ))
}

async function recordSentCompletedItems(items: MondayCommandTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_COMPLETION_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'completed_notified',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayItemUrl: item.itemUrl,
        mondayStatusLabel: item.statusText,
        mondayDueDate: item.dueDateText,
        mondayPriority: item.priorityText,
        groupPhone: item.groupContact.phone,
        groupName: item.groupContact.name,
      },
    })
  ))
}

async function recordBaselineOverdueItems(items: MondayTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_OVERDUE_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'baseline_ignored',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayItemUrl: item.itemUrl,
        mondayStatusLabel: item.statusText,
        mondayDueDate: item.dueDateText,
        mondayPriority: item.priorityText,
        groupPhone: item.groupContact.phone,
        groupName: item.groupContact.name,
      },
    })
  ))
}

async function recordSentOverdueItems(items: MondayTrackedItem[]): Promise<void> {
  await Promise.all(items.map((item) =>
    recordIntegrationAuditEvent({
      action: MONDAY_OVERDUE_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: item.itemId,
      metadata: {
        event: 'overdue_notified',
        mondayBoardId: item.boardId,
        mondayBoardName: item.boardName,
        mondayItemName: item.itemName,
        mondayItemUrl: item.itemUrl,
        mondayStatusLabel: item.statusText,
        mondayDueDate: item.dueDateText,
        mondayPriority: item.priorityText,
        groupPhone: item.groupContact.phone,
        groupName: item.groupContact.name,
      },
    })
  ))
}

async function recordMondayOverdueBootstrapMarker(ignoredExistingOverdueCount: number): Promise<void> {
  await recordIntegrationAuditEvent({
    action: MONDAY_OVERDUE_AUDIT_ACTION,
    status: 'success',
    entityType: 'integration',
    entityId: MONDAY_OVERDUE_BOOTSTRAP_ENTITY_ID,
    metadata: {
      event: 'baseline_initialized',
      ignoredExistingOverdueCount,
    },
  })
}

function routeMondayBoards(
  boards: MondayBoard[],
  contacts: OfficialGroupContact[]
): RoutedMondayBoard[] {
  const routedBoards: RoutedMondayBoard[] = []

  for (const board of boards) {
    const configuredGroupNames = resolveBoardAlertGroupNames(board)
    if (!configuredGroupNames || configuredGroupNames.length === 0) {
      continue
    }

    const groupContact = pickMondayAlertGroupContact(configuredGroupNames, contacts)
    if (!groupContact) {
      console.warn('[monday-overdue] no official group contact matched the board route', {
        boardId: board.id,
        boardName: board.name,
        folderName: board.folder?.name ?? null,
        configuredGroupNames,
      })
      continue
    }

    const statusColumn = findOptionalColumnByTitle(
      board.columns,
      'MONDAY_OVERDUE_STATUS_COLUMN_ID',
      ['Status', 'Situacao', 'Situação'],
      ['color', 'status']
    )

    if (!statusColumn) {
      continue
    }

    routedBoards.push({
      id: board.id,
      name: board.name,
      folderName: board.folder?.name ?? null,
      groupContact,
      statusColumn,
      dueDateColumn: findOptionalColumnByTitle(
        board.columns,
        'MONDAY_OVERDUE_DUE_DATE_COLUMN_ID',
        ['Cronograma', 'Prazo', 'Deadline', 'Due date', 'Data'],
        ['timeline', 'date']
      ),
      priorityColumn: findOptionalColumnByTitle(
        board.columns,
        'MONDAY_OVERDUE_PRIORITY_COLUMN_ID',
        ['Prioridade', 'Priority'],
        ['color', 'status', 'dropdown']
      ),
    })
  }

  return routedBoards
}

export async function processMondayOverdueAlerts(): Promise<void> {
  if (!isMondayOverdueAlertsEnabled()) {
    return
  }

  if (!getMondayOverdueAlertZapiAccount()) {
    return
  }

  const preview = await previewMondayOverdueAlerts()
  const {
    bootstrapInitialized,
    newOverdue,
    resolved,
    newCompleted,
    completionBaselined,
    completionCleared,
  } = preview

  if (resolved.length > 0) {
    await recordResolvedOverdueItems(resolved)
  }

  if (completionCleared.length > 0) {
    await recordClearedCompletedItems(completionCleared)
  }

  if (completionBaselined.length > 0) {
    await recordBaselinedCompletedItems(completionBaselined)
  }

  if (!bootstrapInitialized) {
    if (newOverdue.length > 0) {
      await recordBaselineOverdueItems(newOverdue)
    }

    await recordMondayOverdueBootstrapMarker(newOverdue.length)
    console.info('[monday-overdue] baseline initialized, ignoring current overdue backlog', {
      ignoredExistingOverdueCount: newOverdue.length,
    })
    return
  }

  if (newCompleted.length > 0) {
    for (const [phone, items] of groupItemsByPhone(newCompleted)) {
      const itemChunks = chunkMondayOverdueItems(items)

      for (const itemChunk of itemChunks) {
        const message = buildMondayCompletedAlertMessage(itemChunk)
        try {
          await sendTextToGroup(phone, message)
        } catch (error) {
          console.error('[monday-completion] failed to send group alert', {
            phone,
            itemIds: itemChunk.map((item) => item.itemId),
            error,
          })
          continue
        }

        await recordSentCompletedItems(itemChunk)
      }
    }
  }

  if (newOverdue.length === 0) {
    return
  }

  for (const [phone, items] of groupItemsByPhone(newOverdue)) {
    const itemChunks = chunkMondayOverdueItems(items)

    for (const itemChunk of itemChunks) {
      const message = buildMondayOverdueAlertMessage(itemChunk)
      try {
        await sendTextToGroup(phone, message)
      } catch (error) {
        console.error('[monday-overdue] failed to send group alert', {
          phone,
          itemIds: itemChunk.map((item) => item.itemId),
          error,
        })
        continue
      }

      await recordSentOverdueItems(itemChunk)
    }
  }
}

export async function previewMondayOverdueAlerts(): Promise<MondayOverdueAlertsPreview> {
  const [bootstrapInitialized, boards, contacts] = await Promise.all([
    hasMondayOverdueBootstrapMarker(),
    fetchCandidateBoards(),
    fetchOfficialGroupContacts(),
  ])
  const routedBoards = routeMondayBoards(boards, contacts)

  if (routedBoards.length === 0) {
    return {
      bootstrapInitialized,
      scannedBoards: boards.length,
      routedBoards: 0,
      trackedItems: 0,
      newOverdue: [],
      resolved: [],
      newCompleted: [],
      completionBaselined: [],
      completionCleared: [],
    }
  }

  const trackedItems: MondayTrackedItem[] = []
  for (const board of routedBoards) {
    try {
      const items = await fetchBoardItems(
        board,
        Array.from(
          new Set([
            board.statusColumn.id,
            board.dueDateColumn?.id ?? null,
            board.priorityColumn?.id ?? null,
          ].filter((value): value is string => Boolean(value)))
        )
      )

      trackedItems.push(...items.map((item) => toTrackedItem(board, item)))
    } catch (error) {
      console.error('[monday-overdue] failed to fetch board items', {
        boardId: board.id,
        boardName: board.name,
        error,
      })
    }

    await wait(500)
  }

  if (trackedItems.length === 0) {
    return {
      bootstrapInitialized,
      scannedBoards: boards.length,
      routedBoards: routedBoards.length,
      trackedItems: 0,
      newOverdue: [],
      resolved: [],
      newCompleted: [],
      completionBaselined: [],
      completionCleared: [],
    }
  }

  const latestStates = await loadLatestOverdueAlertStates(trackedItems.map((item) => item.itemId))
  const { newOverdue, resolved } = computeMondayOverdueTransitions(trackedItems, latestStates)
  const commandAuditItems = await loadMondayCommandTrackedItems()
  const commandTrackedItems = trackedItems.flatMap((item) => {
    const commandAuditItem = commandAuditItems.get(item.itemId)
    if (!commandAuditItem) {
      return []
    }

    return [{
      ...item,
      groupContact: {
        id: item.groupContact.id,
        phone: commandAuditItem.groupPhone,
        name: commandAuditItem.groupName ?? item.groupContact.name,
      },
      commandCreatedAt: commandAuditItem.createdAt,
      requesterName: commandAuditItem.requesterName,
    } satisfies MondayCommandTrackedItem]
  })
  const latestCompletionStates = await loadLatestCompletionAlertStates(
    commandTrackedItems.map((item) => item.itemId)
  )
  const { newCompleted, completionBaselined, completionCleared } = computeMondayCompletionTransitions(
    commandTrackedItems,
    latestCompletionStates
  )

  return {
    bootstrapInitialized,
    scannedBoards: boards.length,
    routedBoards: routedBoards.length,
    trackedItems: trackedItems.length,
    newOverdue,
    resolved,
    newCompleted,
    completionBaselined,
    completionCleared,
  }
}

export const mondayOverdueAlertInternals = {
  buildMondayCompletedAlertMessage,
  buildMondayOverdueAlertMessage,
  buildMondayOverdueAlertMessageChunks,
  computeMondayCompletionTransitions,
  computeMondayOverdueTransitions,
  isCompletedStatusLabel,
  isOverdueStatusLabel,
  pickMondayAlertGroupContact,
  resolveBoardAlertGroupNames,
}

export { isMondayOverdueAlertsEnabled }
