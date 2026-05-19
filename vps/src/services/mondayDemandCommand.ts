import { supabaseAdmin } from '../lib/supabase.js'
import {
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  fetchZapiWithClientTokenFallback,
} from '../lib/zapiAccounts.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'
import { ensureMondayRealtimeCompletionWebhook } from './mondayOverdueAlerts.js'
import type { ZApiMessagePayload } from '../types/zapi.js'

const MONDAY_API_URL = 'https://api.monday.com/v2'
const MONDAY_DEFAULT_API_VERSION = '2025-10'
const MONDAY_BOARD_PAGE_LIMIT = 100
const MONDAY_AUDIT_ACTION = 'integration.monday.command'
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'
const MONDAY_DUPLICATE_WINDOW_MS = 10 * 60 * 1000
let warnedMissingDynamicDemandRoutes = false

const DEFAULT_ALLOWED_GROUP_NAMES = [
  'Crow - Elevate',
  'Black Panther',
  'Jaguar',
  'Monkey - Elevate',
  'Sphynx - Elevate',
]
const TIKTOK_SUPPORT_ACCOUNT_SLUG = 'tiktok'
const TIKTOK_ALLOWED_GROUP_NAMES = [
  'FOX - TTS PRO TEAM',
  'Fox',
  'Time Fox',
]
const MONDAY_COMMAND_ALIASES = new Set(['/monday'])

type MondayPriorityLevel = 1 | 2 | 3 | 4

type MondayResponsibleBoardRoute = {
  squadName: string
  personName: string
  aliases: string[]
  boardId: string
}

type MondayDemandResponsibleBoardRow = {
  id: string
  person_name: string | null
  aliases: string[] | null
  monday_board_id: string | null
  enabled: boolean | null
  squads:
    | { name: string | null }
    | Array<{ name: string | null }>
    | null
}

const MONDAY_RESPONSIBLE_BOARD_ROUTES: MondayResponsibleBoardRoute[] = [
  {
    squadName: 'Black Panther',
    personName: 'Guilherme',
    aliases: ['guilherme'],
    boardId: '18410892048',
  },
  {
    squadName: 'Monkey',
    personName: 'Joacir',
    aliases: ['joacir'],
    boardId: '18410901086',
  },
  {
    squadName: 'Monkey',
    personName: 'Thiago',
    aliases: ['thiago'],
    boardId: '18410901434',
  },
  {
    squadName: 'Jaguar',
    personName: 'Eduarda',
    aliases: ['eduarda'],
    boardId: '18410901546',
  },
  {
    squadName: 'Jaguar',
    personName: 'Ezequiel',
    aliases: ['ezequiel'],
    boardId: '18410901694',
  },
  {
    squadName: 'Jaguar',
    personName: 'Lucas Munhoz',
    aliases: ['lucas munhoz', 'lucas'],
    boardId: '18410903724',
  },
  {
    squadName: 'Sphynx',
    personName: 'Kaio',
    aliases: ['kaio'],
    boardId: '18410900880',
  },
  {
    squadName: 'Crow',
    personName: 'Alexandre',
    aliases: ['alexandre'],
    boardId: '18410906070',
  },
  {
    squadName: 'Fox',
    personName: 'Lorrane',
    aliases: ['lorrane', 'lorane'],
    boardId: '18411845833',
  },
  {
    squadName: 'Fox',
    personName: 'Murilo',
    aliases: ['murilo'],
    boardId: '18411845776',
  },
  {
    squadName: 'Fox',
    personName: 'Vinicius',
    aliases: ['vinicius', 'vini'],
    boardId: '18411845894',
  },
  {
    squadName: 'Fox',
    personName: 'William',
    aliases: ['william'],
    boardId: '18411519953',
  },
]

const MONDAY_GROUP_TITLES_BY_LEVEL: Record<MondayPriorityLevel, string[]> = {
  1: ['Planejamento (Nivel 1)', 'Planejamento (Nível 1)', 'Planejamento'],
  2: ['Ciclo da semana (Nivel 2)', 'Ciclo da semana (Nível 2)', 'Ciclo da semana'],
  3: ['Com prazo externo (Nivel 3)', 'Com prazo externo (Nível 3)', 'Com prazo externo'],
  4: ['Resposta Imediata (Nivel 4)', 'Resposta Imediata (Nível 4)', 'Resposta Imediata'],
}

type MondayDemandCommand = {
  client: string
  task: string
  description: string
  dueDate: string
  personName: string
  level: MondayPriorityLevel
  /**
   * Optional override: when the user supplies a Monday board URL in the
   * "Quadro do cliente" field, the task is created on THAT board (in its
   * "Tarefas recebidas" group) instead of the responsible-person's board.
   * The personName / level / etc. are still required and logged for audit.
   */
  clientBoardId?: string
}

type MondayDemandOrigin = {
  requesterName: string | null
  groupName: string | null
  groupPhone: string
  requestedAt: number | null
}

type ParsedMondayDemandCommand =
  | { status: 'not-command' }
  | { status: 'invalid'; reason: string }
  | { status: 'valid'; command: MondayDemandCommand }

type MondayColumn = {
  id: string
  title: string
  type: string
}

type MondayGroup = {
  id: string
  title: string
}

type MondayBoard = {
  id: string
  name: string
  columns: MondayColumn[]
  groups: MondayGroup[]
}

type MondayItem = {
  id: string
  name: string
}

type MondayAuditRow = {
  created_at: string
  metadata: unknown
}

type MondayDemandContext = {
  accountSlug: string
  zapiBaseUrl: string
  zapiHeaders: Record<string, string>
  supportAccountId: string | null
}

type HandleMondayDemandCommandOptions = {
  payload: ZApiMessagePayload
  context: MondayDemandContext
  groupName: string | null
  groupPhone: string
  body: string
  conversationId: string | null
  squadId: string | null
}

type MondayGraphqlResponse<T> = {
  data?: T
  errors?: Array<{ message?: string }>
}

type MondayCreateItemResponse = {
  create_item: MondayItem
}

type MondayCreateUpdateResponse = {
  create_update: {
    id: string
  }
}

type MondayBoardsResponse = {
  boards: MondayBoard[]
}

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

function readClientBoardAliases(): Array<{ client: string; board: string }> {
  return (readEnv('MONDAY_CLIENT_BOARD_ALIASES') ?? '')
    .split(/[\n;]/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const separatorIndex = value.indexOf('=')
      if (separatorIndex === -1) {
        return null
      }

      const client = value.slice(0, separatorIndex).trim()
      const board = value.slice(separatorIndex + 1).trim()
      return client && board ? { client, board } : null
    })
    .filter((value): value is { client: string; board: string } => Boolean(value))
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

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null
}

function normalizePhoneIdentifier(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/@g\.us$/i, '-group')
}

function isCommandGroupAllowed(options: {
  accountSlug: string
  groupName: string | null
  groupPhone: string
  payload: ZApiMessagePayload
}): boolean {
  const accountSlug = normalizeText(options.accountSlug)
  const isDefaultAccount = accountSlug === DEFAULT_SUPPORT_ACCOUNT_SLUG
  const isTikTokAccount = accountSlug === TIKTOK_SUPPORT_ACCOUNT_SLUG

  if (!isDefaultAccount && !isTikTokAccount) {
    return false
  }

  const allowedGroupPhones = [
    ...readEnvList(isTikTokAccount ? 'MONDAY_TIKTOK_COMMAND_GROUP_PHONES' : 'MONDAY_COMMAND_GROUP_PHONES'),
  ]
    .map(normalizePhoneIdentifier)
    .filter(Boolean)
  const normalizedGroupPhone = normalizePhoneIdentifier(options.groupPhone)
  if (allowedGroupPhones.length > 0 && allowedGroupPhones.includes(normalizedGroupPhone)) {
    return true
  }

  const configuredGroupNames = isTikTokAccount
    ? readEnvList('MONDAY_TIKTOK_COMMAND_GROUPS')
    : readEnvList('MONDAY_COMMAND_GROUPS')
  const allowedGroupNames = (configuredGroupNames.length > 0
    ? configuredGroupNames
    : isTikTokAccount
      ? TIKTOK_ALLOWED_GROUP_NAMES
      : DEFAULT_ALLOWED_GROUP_NAMES
  ).map(normalizeText)

  const candidateNames = [
    options.groupName,
    options.payload.groupName,
    options.payload.chatName,
  ].map(normalizeText).filter(Boolean)

  return candidateNames.some((candidate) => allowedGroupNames.includes(candidate))
}

function getCurrentYearInSaoPaulo(now = new Date()): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: SAO_PAULO_TIME_ZONE,
    year: 'numeric',
  })

  return Number(formatter.format(now))
}

function parseDueDate(value: string, now = new Date()): string | null {
  const trimmed = value.trim()
  const match = trimmed.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/)
  if (!match) {
    return null
  }

  const day = Number(match[1])
  const month = Number(match[2])
  const rawYear = match[3]
  const year = rawYear
    ? Number(rawYear.length === 2 ? `20${rawYear}` : rawYear)
    : getCurrentYearInSaoPaulo(now)

  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
    return null
  }

  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }

  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
    .toString()
    .padStart(2, '0')}`
}

function normalizeCommandLabel(value: string): string {
  return normalizeText(value)
}

function normalizeMondaySlashCommand(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function formatSupportedResponsiblePeople(
  routes: MondayResponsibleBoardRoute[] = MONDAY_RESPONSIBLE_BOARD_ROUTES
): string {
  return routes.map((route) => route.personName).join(', ')
}

function buildMondayLevelLabel(level: MondayPriorityLevel): string {
  return `Nível ${level}`
}

function parseMondayPriorityLevel(value: string): MondayPriorityLevel | null {
  const match = value.trim().match(/([1-4])/)
  if (!match) {
    return null
  }

  const parsedLevel = Number(match[1])
  if (parsedLevel >= 1 && parsedLevel <= 4) {
    return parsedLevel as MondayPriorityLevel
  }

  return null
}

function findResponsibleBoardRoute(
  personName: string,
  routes: MondayResponsibleBoardRoute[] = MONDAY_RESPONSIBLE_BOARD_ROUTES
): MondayResponsibleBoardRoute | null {
  const normalizedPersonName = normalizeText(personName)

  return (
    routes.find((route) =>
      route.aliases.some((alias) => normalizeText(alias) === normalizedPersonName)
    ) ?? null
  )
}

function buildMondayCommandTemplate(commandAlias = '/monday'): string {
  return [
    commandAlias,
    'Cliente: Nome do cliente',
    'Tarefa: O que precisa ser feito',
    'Descrição: Detalhes da demanda',
    'Quadro do cliente: (opcional) link do quadro',
    'Prazo: 30/04',
    'Pessoa: Alexandre',
    'Nível: 1',
  ].join('\n')
}

function buildMondayUsageReply(reason: string): string {
  return [
    '⚠️ Nao consegui entender o comando do Monday.',
    reason,
    '',
    'Use assim:',
    '',
    buildMondayCommandTemplate(),
  ].join('\n')
}

function extractMondayCommandBody(body: string): string | null {
  let sawCommand = false
  const commandLines: string[] = []

  for (const rawLine of body.split(/\r?\n/)) {
    const normalizedLine = normalizeMondaySlashCommand(rawLine)

    if (!sawCommand) {
      if (MONDAY_COMMAND_ALIASES.has(normalizedLine)) {
        sawCommand = true
      }
      continue
    }

    commandLines.push(rawLine)
  }

  if (!sawCommand) {
    return null
  }

  return commandLines.join('\n').trim()
}

function isMondaySubitemsBoard(board: MondayBoard): boolean {
  return normalizeText(board.name).startsWith('subelementos de')
}

function formatMissingMondayFields(fields: string[]): string {
  if (fields.length === 0) {
    return ''
  }

  if (fields.length === 1) {
    return fields[0]
  }

  if (fields.length === 2) {
    return `${fields[0]} e ${fields[1]}`
  }

  return `${fields.slice(0, -1).join(', ')} e ${fields[fields.length - 1]}`
}

/**
 * Extracts the numeric board ID from a Monday.com board URL like
 * `https://nhubecom.monday.com/boards/18395320977` or just a bare ID.
 * Returns null when the value is empty (the field is optional) or invalid.
 *
 * Accepted forms:
 *   https://<subdomain>.monday.com/boards/<id>
 *   https://<subdomain>.monday.com/boards/<id>/views/...
 *   monday.com/boards/<id>
 *   <id>   (already a numeric board id, 6+ digits)
 */
export function extractMondayClientBoardId(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const urlMatch = trimmed.match(/monday\.com\/boards\/(\d+)/i)
  if (urlMatch) return urlMatch[1]

  // Allow a bare numeric ID (≥ 6 digits to avoid matching dates/random numbers).
  if (/^\d{6,}$/.test(trimmed)) return trimmed

  return null
}

function parseMondayDemandCommand(
  body: string,
  now = new Date(),
  responsibleRoutes: MondayResponsibleBoardRoute[] = MONDAY_RESPONSIBLE_BOARD_ROUTES
): ParsedMondayDemandCommand {
  const commandBody = extractMondayCommandBody(body)
  if (commandBody === null) {
    return { status: 'not-command' }
  }

  if (!commandBody.trim()) {
    return {
      status: 'invalid',
      reason: 'Voce enviou so o gatilho do comando, mas faltou preencher os campos.',
    }
  }

  const fields = new Map<string, string[]>()
  let currentLabel: string | null = null
  let sawKnownLabel = false

  // Labels recognized as keys for the structured /monday command. Plain
  // single-word labels keep their original names; the "Quadro do cliente"
  // variants are folded into the single `quadro` key below.
  const knownLabels = new Set([
    'cliente', 'tarefa', 'descricao', 'prazo', 'pessoa', 'nivel',
    'quadro', 'quadro cliente', 'quadro do cliente',
    'quadro projeto', 'quadro do projeto',
  ])
  const QUADRO_LABEL_ALIASES = new Set([
    'quadro', 'quadro cliente', 'quadro do cliente',
    'quadro projeto', 'quadro do projeto',
  ])

  for (const rawLine of commandBody.split(/\r?\n/)) {
    const lineMatch = rawLine.match(/^\s*([^:]{1,40})\s*:\s*(.*)$/)
    const normalizedLabel = lineMatch ? normalizeCommandLabel(lineMatch[1]) : ''

    if (lineMatch && knownLabels.has(normalizedLabel)) {
      sawKnownLabel = true
      currentLabel = QUADRO_LABEL_ALIASES.has(normalizedLabel) ? 'quadro' : normalizedLabel
      fields.set(currentLabel, [lineMatch[2] ?? ''])
      continue
    }

    if (currentLabel) {
      fields.get(currentLabel)?.push(rawLine)
    }
  }

  if (!sawKnownLabel) {
    return {
      status: 'invalid',
      reason: 'Nao reconheci os campos do comando.',
    }
  }

  const client = (fields.get('cliente') ?? []).join('\n').trim()
  const task = (fields.get('tarefa') ?? []).join('\n').trim()
  const description = (fields.get('descricao') ?? []).join('\n').trim()
  const rawDueDate = (fields.get('prazo') ?? []).join('\n').trim()
  const personName = (fields.get('pessoa') ?? []).join('\n').trim()
  const rawLevel = (fields.get('nivel') ?? []).join('\n').trim()
  const rawClientBoard = (fields.get('quadro') ?? []).join('\n').trim()
  const dueDate = parseDueDate(rawDueDate, now)
  const level = parseMondayPriorityLevel(rawLevel)
  const missingFields = [
    !client ? 'Cliente' : null,
    !task ? 'Tarefa' : null,
    !description ? 'Descrição' : null,
    !rawDueDate ? 'Prazo' : null,
    !personName ? 'Pessoa' : null,
    !rawLevel ? 'Nível' : null,
  ].filter((value): value is string => Boolean(value))

  if (missingFields.length > 0) {
    return {
      status: 'invalid',
      reason: `Faltou preencher: ${formatMissingMondayFields(missingFields)}.`,
    }
  }

  if (!dueDate) {
    return {
      status: 'invalid',
      reason: 'Prazo invalido. Use o formato DD/MM, por exemplo 30/04.',
    }
  }

  if (!findResponsibleBoardRoute(personName, responsibleRoutes)) {
    return {
      status: 'invalid',
      reason: `Pessoa invalida. Use um destes nomes: ${formatSupportedResponsiblePeople(responsibleRoutes)}.`,
    }
  }

  if (!level) {
    return {
      status: 'invalid',
      reason: 'Nível inválido. Use 1, 2, 3 ou 4.',
    }
  }

  // Optional field — validate only when the user actually supplied a value.
  let clientBoardId: string | undefined
  if (rawClientBoard) {
    const extracted = extractMondayClientBoardId(rawClientBoard)
    if (!extracted) {
      return {
        status: 'invalid',
        reason: 'Quadro do cliente invalido. Use o link do board, por exemplo: https://nhubecom.monday.com/boards/18395320977',
      }
    }
    clientBoardId = extracted
  }

  return {
    status: 'valid',
    command: {
      client,
      task,
      description,
      dueDate,
      personName,
      level,
      ...(clientBoardId && { clientBoardId }),
    },
  }
}

async function mondayGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const token = readEnv('MONDAY_API_TOKEN')
  if (!token) {
    throw new Error('MONDAY_API_TOKEN nao configurado.')
  }

  const response = await fetchImpl(MONDAY_API_URL, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      'API-Version': readEnv('MONDAY_API_VERSION') ?? MONDAY_DEFAULT_API_VERSION,
    },
    body: JSON.stringify({ query, variables }),
  })

  const payload = await response.json().catch(() => null) as MondayGraphqlResponse<T> | null
  if (!response.ok) {
    throw new Error(`Monday retornou HTTP ${response.status}.`)
  }

  const errorMessage = payload?.errors?.find((error) => error.message)?.message
  if (errorMessage) {
    throw new Error(errorMessage)
  }

  if (!payload?.data) {
    throw new Error('Monday nao retornou dados.')
  }

  return payload.data
}

async function fetchMondayBoardsByIds(ids: string[]): Promise<MondayBoard[]> {
  const data = await mondayGraphql<MondayBoardsResponse>(
    `
      query BoardsByIds($ids: [ID!]) {
        boards(ids: $ids) {
          id
          name
          columns {
            id
            title
            type
          }
          groups {
            id
            title
          }
        }
      }
    `,
    { ids }
  )

  return data.boards ?? []
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- mantido para possível reativação do board lookup dinâmico
async function fetchMondayBoardsPage(page: number): Promise<MondayBoard[]> {
  const workspaceIds = readEnvList('MONDAY_WORKSPACE_IDS')
  const query = workspaceIds.length > 0
    ? `
        query BoardsPage($limit: Int!, $page: Int!, $workspaceIds: [ID!]) {
          boards(limit: $limit, page: $page, workspace_ids: $workspaceIds) {
            id
            name
            columns {
              id
              title
              type
            }
            groups {
              id
              title
            }
          }
        }
      `
    : `
        query BoardsPage($limit: Int!, $page: Int!) {
          boards(limit: $limit, page: $page) {
            id
            name
            columns {
              id
              title
              type
            }
            groups {
              id
              title
            }
          }
        }
      `

  const data = await mondayGraphql<MondayBoardsResponse>(
    query,
    {
      limit: MONDAY_BOARD_PAGE_LIMIT,
      page,
      ...(workspaceIds.length > 0 ? { workspaceIds } : {}),
    }
  )

  return data.boards ?? []
}

function pickUniqueBoardMatch(boards: MondayBoard[], clientName: string): MondayBoard {
  const normalizedClient = normalizeText(clientName)
  const searchableBoards = boards.filter((board) => !isMondaySubitemsBoard(board))
  const configuredAlias = readClientBoardAliases()
    .find((alias) => normalizeText(alias.client) === normalizedClient)

  if (configuredAlias) {
    const normalizedBoardAlias = normalizeText(configuredAlias.board)
    const aliasMatches = searchableBoards.filter((board) => normalizeText(board.name) === normalizedBoardAlias)

    if (aliasMatches.length === 1) {
      return aliasMatches[0]
    }

    if (aliasMatches.length > 1) {
      throw new Error(`Mais de um quadro chamado "${configuredAlias.board}" foi encontrado no Monday.`)
    }

    throw new Error(`Alias de cliente configurado, mas o quadro "${configuredAlias.board}" nao foi encontrado no Monday.`)
  }

  const exactMatches = searchableBoards.filter((board) => normalizeText(board.name) === normalizedClient)

  if (exactMatches.length === 1) {
    return exactMatches[0]
  }

  if (exactMatches.length > 1) {
    throw new Error(`Mais de um quadro chamado "${clientName}" foi encontrado no Monday.`)
  }

  const prefixMatches = searchableBoards.filter((board) =>
    normalizeText(board.name).startsWith(`${normalizedClient} `)
  )

  if (prefixMatches.length === 1) {
    return prefixMatches[0]
  }

  if (prefixMatches.length > 1) {
    throw new Error(`Mais de um quadro parece comecar com "${clientName}". Especifique melhor o Cliente.`)
  }

  const partialMatches = searchableBoards.filter((board) => {
    const normalizedBoardName = normalizeText(board.name)
    return normalizedBoardName.includes(normalizedClient)
  })

  if (partialMatches.length === 1) {
    return partialMatches[0]
  }

  if (partialMatches.length > 1) {
    throw new Error(`Mais de um quadro parece bater com "${clientName}". Especifique melhor o Cliente.`)
  }

  throw new Error(`Nao encontrei o quadro do cliente "${clientName}" no Monday.`)
}

async function fetchDynamicResponsibleBoardRoutes(): Promise<MondayResponsibleBoardRoute[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any)
    .from('monday_demand_responsible_boards')
    .select(`
      id,
      person_name,
      aliases,
      monday_board_id,
      enabled,
      squads!inner(name)
    `)
    .eq('enabled', true)
    .order('person_name')

  if (error) {
    if (/monday_demand_responsible_boards|schema cache|does not exist/i.test(error.message ?? '')) {
      if (!warnedMissingDynamicDemandRoutes) {
        warnedMissingDynamicDemandRoutes = true
        console.warn('[monday-command] dynamic responsible routes unavailable', {
          reason: error.message,
        })
      }
      return []
    }

    throw error
  }

  return ((data ?? []) as MondayDemandResponsibleBoardRow[])
    .map((row) => {
      const squad = firstRelation(row.squads)
      const squadName = squad?.name?.trim() ?? ''
      const personName = row.person_name?.trim() ?? ''
      const boardId = row.monday_board_id?.trim() ?? ''
      const aliases = Array.from(new Set([
        personName,
        ...(row.aliases ?? []),
      ].map((alias) => alias.trim()).filter(Boolean)))

      if (!squadName || !personName || !boardId || aliases.length === 0) {
        return null
      }

      return {
        squadName,
        personName,
        aliases,
        boardId,
      }
    })
    .filter((route): route is MondayResponsibleBoardRoute => Boolean(route))
}

async function getResponsibleBoardRoutes(): Promise<MondayResponsibleBoardRoute[]> {
  try {
    const dynamicRoutes = await fetchDynamicResponsibleBoardRoutes()
    return dynamicRoutes.length > 0 ? dynamicRoutes : MONDAY_RESPONSIBLE_BOARD_ROUTES
  } catch (error) {
    console.error('[monday-command] failed to load dynamic responsible routes; using fallback', {
      reason: error instanceof Error ? error.message : String(error),
    })
    return MONDAY_RESPONSIBLE_BOARD_ROUTES
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for possible reuse; createMondayDemandItem inlines this flow with optional clientBoardId override
async function findMondayBoardForResponsiblePerson(
  personName: string,
  responsibleRoutes: MondayResponsibleBoardRoute[]
): Promise<{
  board: MondayBoard
  route: MondayResponsibleBoardRoute
}> {
  const route = findResponsibleBoardRoute(personName, responsibleRoutes)
  if (!route) {
    throw new Error(`Pessoa invalida. Use um destes nomes: ${formatSupportedResponsiblePeople(responsibleRoutes)}.`)
  }

  const boards = await fetchMondayBoardsByIds([route.boardId])
  const board = boards.find((candidate) => candidate.id === route.boardId) ?? boards[0] ?? null

  if (!board) {
    throw new Error(`Nao encontrei o quadro do responsavel ${route.personName} no Monday.`)
  }

  return { board, route }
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

function findTargetGroupId(board: MondayBoard, level: MondayPriorityLevel): string | null {
  const configuredTitles = readEnvList(`MONDAY_TARGET_GROUP_TITLES_LEVEL_${level}`)
  const targetTitles = (configuredTitles.length > 0
    ? configuredTitles
    : MONDAY_GROUP_TITLES_BY_LEVEL[level]
  ).map(normalizeText)

  return board.groups.find((group) => targetTitles.includes(normalizeText(group.title)))?.id ?? null
}

function buildDescriptionColumnValue(column: MondayColumn, description: string): unknown {
  if (column.type === 'long_text') {
    return { text: description }
  }

  return description
}

function buildDueDateColumnValue(column: MondayColumn, dueDate: string): unknown {
  if (column.type === 'timeline') {
    return { from: dueDate, to: dueDate }
  }

  if (column.type === 'date') {
    return { date: dueDate }
  }

  return dueDate
}

function buildLabelColumnValue(column: MondayColumn, label: string): unknown {
  if (column.type === 'status' || column.type === 'dropdown' || column.type === 'color') {
    return { label }
  }

  if (column.type === 'long_text') {
    return { text: label }
  }

  return label
}

function escapeMondayUpdateBody(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br />')
}

function formatDueDateForReply(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) {
    return value
  }

  return `${match[3]}/${match[2]}/${match[1]}`
}

function formatSaoPauloDateTime(value: number | null | undefined): string | null {
  if (!Number.isFinite(value)) {
    return null
  }

  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: SAO_PAULO_TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(Number(value)))
}

function extractPrefixedSenderName(body: string): string | null {
  for (const rawLine of body.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim()
    if (!trimmedLine) {
      continue
    }

    const commandCandidate = normalizeMondaySlashCommand(trimmedLine)
    if (MONDAY_COMMAND_ALIASES.has(commandCandidate)) {
      return null
    }

    const senderMatch = trimmedLine.match(/^\*(.+?):\*\s*$/)
    if (senderMatch?.[1]?.trim()) {
      return senderMatch[1].trim()
    }

    return null
  }

  return null
}

function resolveMondayDemandOrigin(
  payload: ZApiMessagePayload,
  body: string,
  groupName: string | null,
  groupPhone: string
): MondayDemandOrigin {
  const requesterName = extractPrefixedSenderName(body) ?? payload.senderName?.trim() ?? null

  return {
    requesterName: requesterName || null,
    groupName: groupName?.trim() || payload.groupName?.trim() || payload.chatName?.trim() || null,
    groupPhone,
    requestedAt: Number.isFinite(payload.momment) ? payload.momment : null,
  }
}

function buildMondayItemUrl(boardId: string, itemId: string): string | null {
  const mondayAccountUrl = readEnv('MONDAY_ACCOUNT_URL') ?? readEnv('MONDAY_BASE_URL')
  if (!mondayAccountUrl) {
    return null
  }

  const normalizedBaseUrl = mondayAccountUrl.replace(/\/+$/g, '')
  return `${normalizedBaseUrl}/boards/${boardId}/pulses/${itemId}`
}

function buildMondayItemName(command: MondayDemandCommand): string {
  return `${command.client} - ${command.task}`.trim()
}

function buildMondaySuccessReply(params: {
  client: string
  task: string
  dueDate: string
  personName: string
  level: MondayPriorityLevel
  squadName: string
  boardName: string
  boardId: string
  itemId: string
}): string {
  const itemUrl = buildMondayItemUrl(params.boardId, params.itemId)

  return [
    '✅ Demanda enviada para o Monday com sucesso.',
    `Cliente: *${params.client}*`,
    `Tarefa: ${params.task}`,
    `Pessoa: ${params.personName}`,
    `Nível: ${buildMondayLevelLabel(params.level)}`,
    `Squad: ${params.squadName}`,
    `Prazo: ${formatDueDateForReply(params.dueDate)}`,
    `Quadro: ${params.boardName}`,
    `Item: ${params.itemId}`,
    ...(itemUrl ? [`Link: ${itemUrl}`] : []),
  ].join('\n')
}

function buildMondayOriginUpdateBody(
  origin: MondayDemandOrigin,
  command: MondayDemandCommand,
  route: MondayResponsibleBoardRoute
): string {
  const requestedAt = formatSaoPauloDateTime(origin.requestedAt)

  return [
    '<b>Origem Elevax</b>',
    `<b>Cliente:</b> ${escapeMondayUpdateBody(command.client)}`,
    origin.requesterName ? `<b>Solicitante:</b> ${escapeMondayUpdateBody(origin.requesterName)}` : null,
    `<b>Pessoa:</b> ${escapeMondayUpdateBody(command.personName)}`,
    `<b>Squad:</b> ${escapeMondayUpdateBody(route.squadName)}`,
    `<b>Nível:</b> ${escapeMondayUpdateBody(buildMondayLevelLabel(command.level))}`,
    origin.groupName ? `<b>Grupo:</b> ${escapeMondayUpdateBody(origin.groupName)}` : null,
    '<b>Canal:</b> /monday',
    requestedAt ? `<b>Criado em:</b> ${escapeMondayUpdateBody(requestedAt)}` : null,
  ].filter(Boolean).join('<br />')
}

async function createMondayUpdate(itemId: string, body: string): Promise<string> {
  const data = await mondayGraphql<MondayCreateUpdateResponse>(
    `
      mutation CreateDemandDescriptionUpdate($itemId: ID!, $body: String!) {
        create_update(item_id: $itemId, body: $body) {
          id
        }
      }
    `,
    {
      itemId,
      body,
    }
  )

  return data.create_update.id
}

async function createMondayDescriptionUpdate(itemId: string, description: string): Promise<string> {
  const data = await mondayGraphql<MondayCreateUpdateResponse>(
    `
      mutation CreateDemandDescriptionUpdate($itemId: ID!, $body: String!) {
        create_update(item_id: $itemId, body: $body) {
          id
        }
      }
    `,
    {
      itemId,
      body: `<b>Descrição:</b><br />${escapeMondayUpdateBody(description)}`,
    }
  )

  return data.create_update.id
}

async function createMondayOriginUpdate(
  itemId: string,
  origin: MondayDemandOrigin,
  command: MondayDemandCommand,
  route: MondayResponsibleBoardRoute
): Promise<string> {
  return createMondayUpdate(itemId, buildMondayOriginUpdateBody(origin, command, route))
}

/**
 * Finds the "Tarefas recebidas" group inside an arbitrary client board.
 * The match is normalized (lowercase, no accents) and accepts a few
 * common variants since the spelling tends to drift across boards.
 */
function findTarefasRecebidasGroup(board: MondayBoard): MondayGroup | null {
  const candidates = [
    'tarefas recebidas',
    'recebidas',
    'tarefas',
  ]
  return (
    board.groups.find((group) => {
      const normalized = normalizeText(group.title)
      return candidates.some((candidate) => normalized === candidate || normalized.startsWith(candidate))
    }) ?? null
  )
}

async function createMondayDemandItem(
  command: MondayDemandCommand,
  responsibleRoutes: MondayResponsibleBoardRoute[]
): Promise<{
  route: MondayResponsibleBoardRoute
  board: MondayBoard
  item: MondayItem
  descriptionUpdateId: string | null
}> {
  // Audit / tracking always uses the responsible-person route, even when
  // the actual board is overridden by the optional Quadro do cliente.
  const route = findResponsibleBoardRoute(command.personName, responsibleRoutes)
  if (!route) {
    throw new Error(`Pessoa invalida. Use um destes nomes: ${formatSupportedResponsiblePeople(responsibleRoutes)}.`)
  }

  let board: MondayBoard
  let overrideGroupId: string | null = null

  if (command.clientBoardId) {
    const boards = await fetchMondayBoardsByIds([command.clientBoardId])
    const clientBoard = boards.find((candidate) => candidate.id === command.clientBoardId) ?? boards[0] ?? null
    if (!clientBoard) {
      throw new Error(`Quadro do cliente nao encontrado no Monday (id ${command.clientBoardId}).`)
    }
    board = clientBoard
    const recebidas = findTarefasRecebidasGroup(board)
    if (!recebidas) {
      throw new Error(`Nao encontrei o grupo "Tarefas recebidas" no quadro do cliente ${board.name}.`)
    }
    overrideGroupId = recebidas.id
  } else {
    const fallbackBoards = await fetchMondayBoardsByIds([route.boardId])
    const fallback = fallbackBoards.find((candidate) => candidate.id === route.boardId) ?? fallbackBoards[0] ?? null
    if (!fallback) {
      throw new Error(`Nao encontrei o quadro do responsavel ${route.personName} no Monday.`)
    }
    board = fallback
  }

  const descriptionColumn = findOptionalColumnByTitle(
    board.columns,
    'MONDAY_DESCRIPTION_COLUMN_ID',
    ['Descrição', 'Descricao', 'Description', 'Observação', 'Observacao', 'Obs', 'Briefing'],
    ['long_text', 'text']
  )
  const dueDateColumn = findColumnByTitle(
    board.columns,
    'MONDAY_DUE_DATE_COLUMN_ID',
    ['Prazo', 'Cronograma', 'Data Agendada', 'Data da solicitação', 'Data da solicitacao', 'Data', 'Deadline', 'Due date'],
    ['timeline', 'date']
  )
  const levelColumn = findOptionalColumnByTitle(
    board.columns,
    'MONDAY_LEVEL_COLUMN_ID',
    ['Nivel', 'Nível'],
    ['status', 'dropdown', 'text', 'color']
  )
  const originColumn = findOptionalColumnByTitle(
    board.columns,
    'MONDAY_ORIGIN_COLUMN_ID',
    ['Origem'],
    ['status', 'dropdown', 'text', 'color']
  )

  const columnValues: Record<string, unknown> = {
    [dueDateColumn.id]: buildDueDateColumnValue(dueDateColumn, command.dueDate),
  }

  if (descriptionColumn) {
    columnValues[descriptionColumn.id] = buildDescriptionColumnValue(descriptionColumn, command.description)
  }

  if (levelColumn) {
    columnValues[levelColumn.id] = buildLabelColumnValue(levelColumn, buildMondayLevelLabel(command.level))
  }

  if (originColumn) {
    columnValues[originColumn.id] = buildLabelColumnValue(originColumn, 'Cliente')
  }

  const targetGroupId = overrideGroupId ?? findTargetGroupId(board, command.level)
  if (!targetGroupId) {
    throw new Error(`Nao encontrei o grupo do ${buildMondayLevelLabel(command.level)} no quadro de ${route.personName}.`)
  }

  const data = await mondayGraphql<MondayCreateItemResponse>(
    `
      mutation CreateDemandItem($boardId: ID!, $groupId: String!, $itemName: String!, $columnValues: JSON!) {
        create_item(board_id: $boardId, group_id: $groupId, item_name: $itemName, column_values: $columnValues) {
          id
          name
        }
      }
    `,
    {
      boardId: board.id,
      groupId: targetGroupId,
      itemName: buildMondayItemName(command),
      columnValues: JSON.stringify(columnValues),
    }
  )

  return {
    route,
    board,
    item: data.create_item,
    descriptionUpdateId: descriptionColumn
      ? null
      : await createMondayDescriptionUpdate(data.create_item.id, command.description),
  }
}

async function createMondayDemandItemWithOrigin(
  command: MondayDemandCommand,
  origin: MondayDemandOrigin,
  responsibleRoutes: MondayResponsibleBoardRoute[]
): Promise<{
  route: MondayResponsibleBoardRoute
  board: MondayBoard
  item: MondayItem
  descriptionUpdateId: string | null
  originUpdateId: string | null
}> {
  const result = await createMondayDemandItem(command, responsibleRoutes)
  const originUpdateId = await createMondayOriginUpdate(result.item.id, origin, command, result.route)

  return {
    ...result,
    originUpdateId,
  }
}

async function sendGroupReply(
  context: MondayDemandContext,
  groupPhone: string,
  message: string
): Promise<void> {
  const candidates = Array.from(new Set([
    groupPhone,
    groupPhone.endsWith('-group') ? groupPhone.replace(/-group$/i, '@g.us') : null,
    groupPhone.endsWith('@g.us') ? groupPhone.replace(/@g\.us$/i, '-group') : null,
    groupPhone.endsWith('-group') ? groupPhone.replace(/-group$/i, '') : null,
  ].filter((value): value is string => Boolean(value))))

  const failures: string[] = []
  for (const phone of candidates) {
    const response = await fetchZapiWithClientTokenFallback(`${context.zapiBaseUrl}/send-text`, {
      method: 'POST',
      headers: {
        ...context.zapiHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        phone,
        message,
      }),
    })

    if (response.ok) {
      return
    }

    const rawBody = await response.text().catch(() => '')
    failures.push(`${phone}: ${response.status}${rawBody ? ` ${rawBody}` : ''}`)
  }

  throw new Error(`Z-API nao aceitou a resposta (${failures.join(' | ')}).`)
}

async function hasProcessedCommand(messageId: string | null | undefined): Promise<boolean> {
  if (!messageId) {
    return false
  }

  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('id')
    .eq('action', MONDAY_AUDIT_ACTION)
    .eq('entity_type', 'zapi_message')
    .eq('entity_id', messageId)
    .eq('status', 'success')
    .limit(1)

  if (error) {
    console.warn('[monday-command] failed to check previous audit event', error)
    return false
  }

  return (data ?? []).length > 0
}

function isEquivalentMondayCommand(metadata: unknown, command: MondayDemandCommand, groupPhone: string): boolean {
  if (!metadata || typeof metadata !== 'object') {
    return false
  }

  const value = metadata as Record<string, unknown>
  const metadataClient = typeof value.client === 'string' ? value.client : null
  const metadataTask = typeof value.task === 'string' ? value.task : null
  const metadataDescription = typeof value.description === 'string' ? value.description : null
  const metadataDueDate = typeof value.dueDate === 'string' ? value.dueDate : null
  const metadataPersonName = typeof value.personName === 'string' ? value.personName : null
  const metadataLevel =
    typeof value.level === 'number' && value.level >= 1 && value.level <= 4
      ? (value.level as MondayPriorityLevel)
      : null
  const metadataGroupPhone = typeof value.groupPhone === 'string' ? value.groupPhone : null

  return (
    normalizeText(metadataClient) === normalizeText(command.client) &&
    normalizeText(metadataTask) === normalizeText(command.task) &&
    normalizeText(metadataDescription) === normalizeText(command.description) &&
    metadataDueDate === command.dueDate &&
    normalizeText(metadataPersonName) === normalizeText(command.personName) &&
    metadataLevel === command.level &&
    normalizePhoneIdentifier(metadataGroupPhone) === normalizePhoneIdentifier(groupPhone)
  )
}

async function hasRecentEquivalentCommand(options: {
  conversationId: string | null
  squadId: string | null
  groupPhone: string
  command: MondayDemandCommand
}): Promise<boolean> {
  const recentThresholdIso = new Date(Date.now() - MONDAY_DUPLICATE_WINDOW_MS).toISOString()
  let query = supabaseAdmin
    .from('audit_events')
    .select('created_at, metadata')
    .eq('action', MONDAY_AUDIT_ACTION)
    .eq('entity_type', 'zapi_message')
    .eq('status', 'success')
    .gte('created_at', recentThresholdIso)

  if (options.conversationId) {
    query = query.eq('conversation_id', options.conversationId)
  } else if (options.squadId) {
    query = query.eq('squad_id', options.squadId)
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(15)

  if (error) {
    console.warn('[monday-command] failed to check recent equivalent command', error)
    return false
  }

  return ((data ?? []) as MondayAuditRow[]).some((row) =>
    isEquivalentMondayCommand(row.metadata, options.command, options.groupPhone)
  )
}

export async function handleMondayDemandCommand({
  payload,
  context,
  groupName,
  groupPhone,
  body,
  conversationId,
  squadId,
}: HandleMondayDemandCommandOptions): Promise<void> {
  if (process.env.ENABLE_MONDAY_DEMAND_COMMAND === 'false') {
    return
  }

  if (!payload.isGroup) {
    return
  }

  const commandBody = extractMondayCommandBody(body)
  if (commandBody === null) {
    return
  }

  const responsibleRoutes = await getResponsibleBoardRoutes()
  const parsed = parseMondayDemandCommand(body, new Date(), responsibleRoutes)
  const origin = resolveMondayDemandOrigin(payload, body, groupName, groupPhone)

  console.log('[monday-command] command detected', {
    messageId: payload.messageId,
    accountSlug: context.accountSlug,
    groupPhone,
    groupName: groupName ?? payload.groupName ?? payload.chatName ?? null,
    status: parsed.status,
  })

  if (!isCommandGroupAllowed({
    accountSlug: context.accountSlug,
    groupName,
    groupPhone,
    payload,
  })) {
    console.warn('[monday-command] ignored outside allowed scope', {
      messageId: payload.messageId,
      accountSlug: context.accountSlug,
      groupPhone,
      groupName: groupName ?? payload.groupName ?? payload.chatName ?? null,
    })
    return
  }

  if (await hasProcessedCommand(payload.messageId)) {
    console.log('[monday-command] duplicate ignored', {
      messageId: payload.messageId,
      groupPhone,
    })
    return
  }

  if (parsed.status === 'invalid') {
    await sendGroupReply(context, groupPhone, buildMondayUsageReply(parsed.reason))
    void recordIntegrationAuditEvent({
      action: MONDAY_AUDIT_ACTION,
      status: 'failure',
      entityType: 'zapi_message',
      entityId: payload.messageId,
      conversationId,
      squadId,
      metadata: {
        reason: parsed.reason,
        groupPhone,
        groupName: origin.groupName,
        requesterName: origin.requesterName,
        personName: null,
        level: null,
      },
    })
    return
  }

  if (parsed.status !== 'valid') {
    return
  }

  if (await hasRecentEquivalentCommand({
    conversationId,
    squadId,
    groupPhone,
    command: parsed.command,
  })) {
    await sendGroupReply(
      context,
      groupPhone,
      'Essa demanda parece duplicada e nao foi enviada de novo para o Monday.'
    )

    void recordIntegrationAuditEvent({
      action: MONDAY_AUDIT_ACTION,
      status: 'failure',
      entityType: 'zapi_message',
      entityId: payload.messageId,
      conversationId,
      squadId,
      metadata: {
        reason: 'duplicate_recent_command',
        client: parsed.command.client,
        task: parsed.command.task,
        description: parsed.command.description,
        dueDate: parsed.command.dueDate,
        personName: parsed.command.personName,
        level: parsed.command.level,
        groupPhone,
        groupName: origin.groupName,
        requesterName: origin.requesterName,
      },
    })
    return
  }

  try {
    const result = await createMondayDemandItemWithOrigin(parsed.command, origin, responsibleRoutes)
    const realtimeWebhook = await ensureMondayRealtimeCompletionWebhook(result.board.id).catch((error) => {
      console.error('[monday-command] failed to ensure realtime monday webhook', {
        messageId: payload.messageId,
        mondayBoardId: result.board.id,
        error,
      })
      return {
        status: 'disabled' as const,
        webhookId: null,
        url: null,
      }
    })

    await sendGroupReply(
      context,
      groupPhone,
      buildMondaySuccessReply({
        client: parsed.command.client,
        task: parsed.command.task,
        dueDate: parsed.command.dueDate,
        personName: parsed.command.personName,
        level: parsed.command.level,
        squadName: result.route.squadName,
        boardName: result.board.name,
        boardId: result.board.id,
        itemId: result.item.id,
      })
    )

    console.log('[monday-command] demand created', {
      messageId: payload.messageId,
      groupPhone,
      client: parsed.command.client,
      mondayBoardId: result.board.id,
      mondayItemId: result.item.id,
    })

    void recordIntegrationAuditEvent({
      action: MONDAY_AUDIT_ACTION,
      status: 'success',
      entityType: 'zapi_message',
      entityId: payload.messageId,
      conversationId,
      squadId,
      metadata: {
        client: parsed.command.client,
        task: parsed.command.task,
        description: parsed.command.description,
        dueDate: parsed.command.dueDate,
        personName: parsed.command.personName,
        level: parsed.command.level,
        groupPhone,
        groupName: origin.groupName,
        requesterName: origin.requesterName,
        mondayTargetSquadName: result.route.squadName,
        mondayResponsibleName: result.route.personName,
        mondayBoardId: result.board.id,
        mondayBoardName: result.board.name,
        mondayItemId: result.item.id,
        mondayDescriptionUpdateId: result.descriptionUpdateId,
        mondayOriginUpdateId: result.originUpdateId,
        mondayRealtimeWebhookStatus: realtimeWebhook.status,
        mondayRealtimeWebhookId: realtimeWebhook.webhookId,
        mondayRealtimeWebhookUrl: realtimeWebhook.url,
      },
    })

    void recordIntegrationAuditEvent({
      action: MONDAY_AUDIT_ACTION,
      status: 'success',
      entityType: 'monday_item',
      entityId: result.item.id,
      conversationId,
      squadId,
      metadata: {
        client: parsed.command.client,
        task: parsed.command.task,
        description: parsed.command.description,
        dueDate: parsed.command.dueDate,
        personName: parsed.command.personName,
        level: parsed.command.level,
        groupPhone,
        groupName: origin.groupName,
        requesterName: origin.requesterName,
        mondayTargetSquadName: result.route.squadName,
        mondayResponsibleName: result.route.personName,
        mondayBoardId: result.board.id,
        mondayBoardName: result.board.name,
        mondayItemId: result.item.id,
        mondayDescriptionUpdateId: result.descriptionUpdateId,
        mondayOriginUpdateId: result.originUpdateId,
        mondayRealtimeWebhookStatus: realtimeWebhook.status,
        mondayRealtimeWebhookId: realtimeWebhook.webhookId,
        mondayRealtimeWebhookUrl: realtimeWebhook.url,
      },
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error('[monday-command] failed to create demand', {
      messageId: payload.messageId,
      groupPhone,
      groupName,
      reason,
    })

    await sendGroupReply(
      context,
      groupPhone,
      `Nao consegui criar a demanda no Monday: ${reason}`
    ).catch((replyError) => {
      console.error('[monday-command] failed to send error reply', replyError)
    })

    void recordIntegrationAuditEvent({
      action: MONDAY_AUDIT_ACTION,
      status: 'failure',
      entityType: 'zapi_message',
      entityId: payload.messageId,
      conversationId,
      squadId,
      metadata: {
        reason,
        client: parsed.command.client,
        task: parsed.command.task,
        description: parsed.command.description,
        dueDate: parsed.command.dueDate,
        personName: parsed.command.personName,
        level: parsed.command.level,
        groupPhone,
        groupName: origin.groupName,
        requesterName: origin.requesterName,
      },
    })
  }
}

export const mondayDemandCommandInternals = {
  buildMondayCommandTemplate,
  buildMondayOriginUpdateBody,
  buildMondayUsageReply,
  buildMondaySuccessReply,
  buildMondayLevelLabel,
  formatDueDateForReply,
  extractMondayCommandBody,
  extractPrefixedSenderName,
  parseMondayPriorityLevel,
  parseDueDate,
  parseMondayDemandCommand,
  resolveMondayDemandOrigin,
  isMondaySubitemsBoard,
  isCommandGroupAllowed,
  findResponsibleBoardRoute,
  pickUniqueBoardMatch,
  findTargetGroupId,
  buildDescriptionColumnValue,
  buildDueDateColumnValue,
  extractMondayClientBoardId,
  findTarefasRecebidasGroup,
}




