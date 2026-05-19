import { supabaseAdmin } from '../lib/supabase.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'

const MONDAY_API_URL = 'https://api.monday.com/v2'
const MONDAY_DEFAULT_API_VERSION = '2026-04'
const MONDAY_ITEM_PAGE_LIMIT = 250
const MONDAY_GRAPHQL_MAX_ATTEMPTS = 3
const MONDAY_GRAPHQL_RETRY_BASE_DELAY_MS = 1000
const SUPABASE_IN_FILTER_CHUNK_SIZE = 75
const SUPABASE_SELECT_PAGE_SIZE = 1000
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'
const MONDAY_TOUCH_WEEKDAYS = new Set([1, 3, 5])
const MONDAY_INTERACTION_AUDIT_ACTION = 'integration.monday.interaction_check' as const
const MONDAY_INTERACTION_RUN_AUDIT_ACTION = 'integration.monday.interaction_run' as const
const GROUP_MONDAY_INTERACTION_CONFIG_AUDIT_ACTION = 'group.monday_interaction.updated' as const
const DEFAULT_STATUS_COLUMN_ID = 'status'
const DEFAULT_DATE_COLUMN_ID = 'date4'
// Free-text column on the responsible boards used to store the WhatsApp group
// phone / JID (e.g. "120363405645818445-group"). Stable identifier matching is
// preferred over fuzzy name matching. Confirmed identical (`text_mm2xgjna`,
// type "text", empty) on all responsible boards except Jessica's
// (`18411032791`), which has no usable text column and keeps name matching.
const DEFAULT_GROUP_PHONE_COLUMN_ID = 'text_mm2xgjna'
const BOARDS_WITHOUT_GROUP_PHONE_COLUMN = new Set<string>(['18411032791'])
const DEFAULT_INTERACTION_TARGET_GROUP_TITLES = [
  'Interacao ativa',
  'Interacoes ativas',
  'Interacao',
  'Interacoes',
  'Tarefas cliente',
  'Clientes',
]
const DEFAULT_DONE_STATUS_LABEL = 'Interação feita'
const LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_PHONES = ['+55 51 9248-3433']
const LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_NAMES = ['Lucas Rosa']
let warnedMissingDynamicInteractionRoutes = false

type MondayGraphqlResponse<T> = {
  data?: T
  errors?: Array<{ message?: string }>
}

type MondayColumnValue = {
  id: string
  text: string | null
  type: string
}

type MondayItem = {
  id: string
  name: string
  url: string | null
  column_values: MondayColumnValue[]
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

type MondayBoardGroup = {
  id: string
  title: string
}

type MondayBoardGroupsResponse = {
  boards: Array<{
    id: string
    groups: MondayBoardGroup[]
  }>
}

type MondayNextItemsPageResponse = {
  next_items_page: MondayItemsPage | null
}

type MondayChangeItemResponse = {
  change_multiple_column_values: {
    id: string
  }
}

type MondayChangeSimpleColumnResponse = {
  change_simple_column_value: {
    id: string
  }
}

type MondayCreateInteractionItemResponse = {
  create_item: {
    id: string
    name: string
    url: string | null
  }
}

type MondayArchiveItemResponse = {
  archive_item: {
    id: string
  }
}

export type MondayInteractionRoute = {
  squadName: string
  personName: string
  boardId: string
  groups: string[]
  supportAccountSlug?: string
  contactGroupNameIncludes?: string[]
  allowedInboundActorPhones?: string[]
  allowedInboundActorNames?: string[]
}

type DynamicMondayInteractionRouteRow = {
  id: string
  contact_id: string
  squad_id: string
  group_name: string | null
  enabled: boolean
  contacts:
    | { name: string | null }
    | Array<{ name: string | null }>
    | null
  squads:
    | { name: string | null }
    | Array<{ name: string | null }>
    | null
  monday_interaction_responsible_boards:
    | {
        responsible_name: string | null
        monday_board_id: string | null
        enabled: boolean | null
      }
    | Array<{
        responsible_name: string | null
        monday_board_id: string | null
        enabled: boolean | null
      }>
    | null
}

type AuditMondayInteractionRouteRow = {
  entity_id: string | null
  squad_id: string | null
  metadata: unknown
  created_at: string
}

export type MondayInteractionContact = {
  id: string
  name: string | null
  phone: string
  supportAccountId?: string | null
  squadIds?: string[]
}

export type MondayInteractionOutboundJob = {
  id: string
  contact_phone: string
  source: 'outbound_job' | 'outbound_message' | 'allowed_inbound_message'
  actor_user_id: string | null
  actor_name: string | null
  processed_at: string | null
  squad_id?: string | null
  sender_phone?: string | null
}

export type MondayInteractionCheckCandidate = {
  route: MondayInteractionRoute
  groupName: string
  item: MondayItem
  contactPhones: string[]
  outboundJob: MondayInteractionOutboundJob
  needsStatusUpdate: boolean
  // When set, the item's phone/JID column is empty and should be backfilled
  // with this WhatsApp group phone so future runs match by stable id.
  backfillPhone?: string
}

type MondayInteractionJidBackfill = {
  route: MondayInteractionRoute
  groupName: string
  item: MondayItem
  phone: string
}

type MondayInteractionCheckPlan = {
  candidates: MondayInteractionCheckCandidate[]
  // Items that don't need a status update (and may already be audited) but whose
  // stable WhatsApp group JID column is empty — best-effort populated on the run.
  jidBackfills: MondayInteractionJidBackfill[]
  missingContacts: Array<{ route: MondayInteractionRoute; groupName: string }>
  missingItems: Array<{ route: MondayInteractionRoute; groupName: string }>
  scannedGroups: number
}

export type MondayInteractionCheckSummary = {
  enabled: boolean
  dryRun: boolean
  dateKey: string
  skippedReason: string | null
  scannedRoutes: number
  scannedGroups: number
  matchedInteractions: number
  updatedItems: number
  alreadyCheckedItems: number
  missingContacts: number
  missingItems: number
  failures: number
}

export type MondayInteractionCheckOptions = {
  now?: Date
  dateKey?: string
  force?: boolean
  dryRun?: boolean
  groupFilter?: string[]
}

export type MondayInteractionProvisionItem = {
  id: string
  name: string
  dateKey: string
  url: string | null
}

export type MondayInteractionProvisionSkippedItem = {
  itemId: string
  itemName: string
  dateKey: string
  reason: 'already_exists'
}

export type MondayInteractionRemovalItem = {
  id: string
  name: string
  dateKey: string
  url: string | null
}

export type MondayInteractionRemovalSkippedItem = {
  itemId: string | null
  itemName: string | null
  dateKey: string
  reason: 'not_found'
}

export type MondayInteractionScheduleProvisionSummary = {
  boardId: string
  groupName: string
  dryRun: boolean
  dateColumnId: string
  targetGroupId: string | null
  targetGroupTitle: string | null
  candidateDates: string[]
  createdItems: MondayInteractionProvisionItem[]
  skippedItems: MondayInteractionProvisionSkippedItem[]
  failures: number
  failureReasons: string[]
}

export type MondayInteractionScheduleRemovalSummary = {
  boardId: string
  groupName: string
  dryRun: boolean
  dateColumnId: string
  candidateDates: string[]
  archivedItems: MondayInteractionRemovalItem[]
  skippedItems: MondayInteractionRemovalSkippedItem[]
  failures: number
  failureReasons: string[]
}

type MondayInteractionProvisionPlan = {
  candidateDates: string[]
  createDates: string[]
  skippedItems: MondayInteractionProvisionSkippedItem[]
}

type MondayInteractionRemovalPlan = {
  candidateDates: string[]
  archiveItems: Array<{ item: MondayItem; dateKey: string }>
  skippedItems: MondayInteractionRemovalSkippedItem[]
}

const MONDAY_INTERACTION_ROUTES: MondayInteractionRoute[] = [
  {
    squadName: 'Black Panther',
    personName: 'Jessica',
    boardId: '18411032791',
    allowedInboundActorPhones: LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_PHONES,
    allowedInboundActorNames: LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_NAMES,
    groups: [
      'Livny - Mercado Livre',
      'Bela Blue - Mercado Livre',
      'Blumi - Elevate',
      'Compensados Fernandes - Mercado Livre',
      'Hilê / ClinicMais - Mercado Livre',
      'Daros Cosméticos - Mercado Livre',
      'Dust - Mercado Livre',
      'Fita UP - Elevate',
      'Guava - Elevate Meli',
      'Hábito Vida - Mercado Livre',
      'Pétala - Mercado Livre',
      'LV Store - Mercado Livre',
      'Pozze - Mercado Livre',
      'Prata Rara - Mercado Livre',
      'Risty - Mercado Livre',
      'Rizzy - Mercado Livre',
      'BioBone - Mercado Livre',
      'Avozon - Mercado Livre',
    ],
  },
  {
    squadName: 'Black Panther',
    personName: 'Maciel',
    boardId: '18411040891',
    allowedInboundActorPhones: LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_PHONES,
    allowedInboundActorNames: LUCAS_ROSA_ALLOWED_INBOUND_ACTOR_NAMES,
    groups: [
      'Utan - Mercado Livre',
      'Encanto Petit - Mercado Livre',
      'PetSkin - Mercado Livre',
      'Saves Semijoias - Mercado Livre',
      'Sleepo - Mercado Livre',
      'Stima Fashion - Mercado Livre',
      'TM dos Santos - Mercado Livre',
      'Couro e Cia - Mercado Livre',
      'MellowBody - Mercado Livre',
      '2Wave - Mercado Livre',
      'Nouf Cosméticos - Mercado Livre',
      'Potere - Mercado Livre',
      'Sumay - Elevate',
      'MedFlex - Mercado Livre',
      'Use Ative - Mercado Livre',
      'Vermonth - Mercado Livre Consultoria',
      'Pangeia 96 - Mercado Livre',
      'WiseHealth - Mercado Livre',
      'ARN (Foreli) / Vialli - Elevate Mercado Livre',
      'ThaBeauty - Mercado Livre',
    ],
  },
  {
    squadName: 'Sphynx',
    personName: 'Vinicius',
    boardId: '18411055202',
    groups: [
      'Not-me Shoes | AMZ e SHEIN',
      'Petala Beauty | AMZ, MAGALU e BELEZA NA WEB',
      'Filamentos | AMZ',
      'Potere Jóias | SHEIN',
      'The Dust Company | Amazon',
      'Manalinda | AMZ e SHEIN',
      'Javali | MAGALU',
      'Artelassê | AMZ',
      'Hiven | AMZ',
      'Popoki | AMZ',
      'Bella Enxovais | AMZ e MAGALU',
      'Nouf Cosméticos | AMZ',
      'LV Store | DAFITI',
      'Pangeia 96 | SHEIN',
      'Hilê Indústria | Amazon',
      'Flor de Carlota | SHEIN',
      'Biobone | AMZ',
      'Dermosec | AMZ',
      'ThaBeauty | AMZ',
      'MellowBody | AMZ',
      'WiseHealth | AMZ',
      'Meno é Mais | AMZ',
      'Guava | AMZ - Elevate',
      'Casa Encanto | AMZ',
      'Use Tricô | DAFITI',
      'Grupo Ser | SHEIN',
      'Petskin | AMZ',
      'Pure Shower | AMZ',
      'Silhouette Experts | AMZ e MAGALU',
      'D.E.A. Rosa Cosméticos | Amazon',
      'Blessy | AMZ',
    ],
  },
  {
    squadName: 'Monkey',
    personName: 'Bianca',
    boardId: '18411057214',
    groups: [
      'Mariana Amaral Acessórios - Elevate Mercado Livre',
      'Planeta Motos / Honda - Elevate Mercado Livre',
      'Javali - Mercado Livre',
      'Util em Casa - Mercado Livre',
      'Move & Co - Elevate Mercado Livre',
      'ColoriBaby - Elevate Mercado Livre',
      'My Modas - Mercado Livre',
      'Agrolove - Mercado Livre',
      'Personal Mix - Elevate Mercado Livre',
      'Mima e Nina - Mercado Livre',
      'Artelassê - Elevate Mercado Livre',
      'Bella Enxovais - Mercado Livre Elevate',
      'Áquila Baroni - Elevate Mercado Livre',
      'Flor de Carlota - Mercado Livre Elevate',
      'Dermosec - Mercado Livre',
      'Use Elizah - Mercado Livre',
      'Panda Pool - Mercado Livre Elevate',
      'Nanovit - Elevate Mercado Livre',
      'Balum Baby - Elevate Mercado Livre',
      'Daduart - Elevate Mercado Livre',
      'Acretextil - Mercado Livre Elevate',
      'Sorrikids - Mercado Livre',
      'Doce Opium - Elevate Mercado Livre',
      'Mariaa - Elevate Mercado Livre',
      'Santa Paz - Mercado Livre Elevate',
      'A3E - Elevate Mercado Livre',
      'Dani Decorações - Elevate Mercado Livre',
      'Lev Liz - Mercado Livre Elevate',
      'Brilhante Jóias - Mercado Livre Elevate',
      'Fit Urban - Elevate',
      'Óticas Evolve - Mercado Livre',
      'Ótica Batel - Elevate',
      'Urbanique - Meli Elevate',
      'Marfim Cosméticos - Meli Elevate',
      'D.E.A. Rosa Cosméticos - ML Elevate',
      'Carolina Luna - ML Elevate',
      'Blessy - ML Elevate',
      'Fala Comigo - Mercado Livre',
      'Zebra - Mercado Livre',
      'Reino das Aves - Elevate',
      'New Shoes - Mercado Livre',
      'Malibu Glasses - Mercado Livre',
      'Splash - Mercado Livre',
      'Visão Verbo - Mercado Livre Elevate',
    ],
  },
  {
    squadName: 'Crow',
    personName: 'Erick',
    boardId: '18411063064',
    groups: [
      'Pharmanectar - Mercado Livre',
      'Personalize MKTplace - Mercado Livre',
      'Hiven - Mercado Livre',
      'TinkBink - Mercado Livre',
      'Argennti - Mercado Livre',
      'Bondai - Mercado Livre',
      'ValleyArt - Mercado Livre',
      'Essenza Viva Velas - Mercado Livre Elevate',
      'Casa Lufi - Mercado Livre',
      'Power Gummy - Mercado Livre',
      'Casa Encanto - Mercado Livre',
      'StopKar Auto Peças - Mercado Livre',
      'Feel Cosméticos - Mercado Livre',
    ],
  },
  {
    squadName: 'Crow',
    personName: 'Alexandre',
    boardId: '18411634305',
    groups: [
      'Manalinda - Mercado Livre',
    ],
  },
  {
    squadName: 'Fox',
    personName: 'Yuri',
    boardId: '18411652701',
    groups: [],
    supportAccountSlug: 'tiktok',
    contactGroupNameIncludes: ['tiktok', 'tik tok', 'tts'],
  },
  {
    squadName: 'Jaguar',
    personName: 'Rafael',
    boardId: '18411064407',
    groups: [
      'Cattleya Moda - Shopee Elevate',
      'Flor de Lis - Shopee',
      'Harmonia Aromas - Shopee Elevate',
      'Argennti - Shopee',
      'Risty - Shopee',
      'Byelpe - Shopee Elevate',
      'Feita Mão - Shopee',
      'Stima Fashion - Shopee',
      'Foreli - Shopee - Elevate',
      'WiseHealth - Shopee',
      'Reino das Aves - Shopee',
      'Popoki - Shopee',
      'Fit Urban - Shopee',
      'Santa Paz - Shopee',
      'Petskin - Shopee',
      'Mizz - Shopee',
      'NFB - Shopee Elevate',
      'Meno É Mais - Shopee',
      'Dottie - Shopee Elevate',
      '2Wave - Shopee',
      'ThaBeauty - Shopee',
      'Javali - Shopee',
      'Tenqtê - Shopee',
      'Flor de Carlota - Shopee',
      'Malibu Glasses - Shopee',
      'A3E Lentes de Contato - Shopee',
      'Aize - Shopee Consultoria',
      'Not me Shoes - Shopee',
      'Foco Laser - Shopee Elevate',
      'TM dos Santos - Shopee',
      'Mima e Nina - Shopee',
      'Nouf - Shopee',
      'Livny - Shopee',
      'Potere - Shopee',
      'Prata Rara - Shopee',
      'Perfit - Shopee',
    ],
  },
  {
    squadName: 'Jaguar',
    personName: 'Gustavo',
    boardId: '18411087493',
    groups: [
      'Lev Liz - Shopee',
      'Rizzy - Shopee Elevate',
      'Razzavena - Shopee Elevate',
      'FUN Personalize - Shopee Elevate',
      'WT Personalizados - Shopee Elevate',
      'Sorrikids - Shopee Elevate',
      'Dust - Shopee',
      'ElaUp - Shopee Elevate',
      'Dani Decorações - Shopee Elevate',
      'LPK Utilidades - Shopee Elevate',
      'Afeto Self Care - Shopee',
      'TinkBink - Shopee',
      'ColoriBaby e Fitness - Shopee Elevate',
      'Pangeia 96 - Shopee Elevate',
      'Manalinda - Shopee Elevate',
      'My Modas - Shopee Elevate',
      'Áquila Baroni - Shopee Elevate',
      'Uma Roupinha Só - Shopee Elevate',
      'Sumay - Shopee Elevate',
      'Biobone - Shopee Elevate',
      'Grupo ser - Shopee Elevate',
      'Pétala Beauty - Shopee Elevate',
      'Filamentos - Shopee',
      'Vermonth - Shopee',
      'Dilla moda - Shopee',
    ],
  },
]

const MARKET_FAMILIES = [
  ['mercado livre', 'meli', 'ml'],
  ['shopee'],
  ['amazon', 'amz'],
  ['shein'],
  ['magalu'],
  ['dafiti'],
  ['beleza na web'],
  ['tiktok', 'tik tok', 'tts'],
]

const CORE_STOP_WORDS = new Set([
  'a',
  'e',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'na',
  'no',
  'em',
  'elevate',
  'mercado',
  'livre',
  'meli',
  'ml',
  'shopee',
  'amazon',
  'amz',
  'shein',
  'magalu',
  'dafiti',
  'beleza',
  'web',
  'consultoria',
  'shop',
  'shops',
  'tts',
  'conta',
  'criar',
  'comunicacao',
  'travada',
])

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim()
  return value || null
}

function readBooleanEnv(name: string): boolean {
  const normalized = readEnv(name)?.toLowerCase()
  return ['1', 'true', 'yes', 'on'].includes(normalized ?? '')
}

function readSemicolonListEnv(name: string): string[] {
  return (readEnv(name) ?? '')
    .split(/[;\n]+/)
    .map((value) => value.trim())
    .filter(Boolean)
}

export function isMondayInteractionChecksEnabled(): boolean {
  return readBooleanEnv('ENABLE_MONDAY_INTERACTION_CHECKS')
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

function asMetadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function readMetadataString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readMetadataStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
}

function normalizePhoneIdentifier(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/@g\.us$/i, '-group')
}

function normalizePersonPhoneIdentifier(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/@(s\.whatsapp\.net|c\.us|lid)$/i, '')
    .replace(/\D/g, '')
}

function collectAllowedInboundActorPhoneKeys(route: MondayInteractionRoute): Set<string> {
  return new Set(
    (route.allowedInboundActorPhones ?? [])
      .map(normalizePersonPhoneIdentifier)
      .filter(Boolean)
  )
}

function collectAllowedInboundActorNameKeys(route: MondayInteractionRoute): Set<string> {
  return new Set(
    (route.allowedInboundActorNames ?? [])
      .map(normalizeText)
      .filter(Boolean)
  )
}

function getMarketFamilies(value: string | null | undefined): Set<number> {
  const normalized = normalizeText(value)
  const families = new Set<number>()

  MARKET_FAMILIES.forEach((aliases, index) => {
    if (aliases.some((alias) => normalized.includes(alias))) {
      families.add(index)
    }
  })

  return families
}

function hasCompatibleMarket(routeName: string, candidateName: string): boolean {
  const routeFamilies = getMarketFamilies(routeName)
  if (routeFamilies.size === 0) {
    return true
  }

  const candidateFamilies = getMarketFamilies(candidateName)
  if (candidateFamilies.size === 0) {
    return true
  }

  return Array.from(routeFamilies).some((family) => candidateFamilies.has(family))
}

function buildCoreKey(value: string | null | undefined): string {
  return normalizeText(value)
    .split(' ')
    .filter((token) => token && !CORE_STOP_WORDS.has(token))
    .join(' ')
}

function namesMatch(routeName: string, candidateName: string, options: { strictMarket: boolean }): boolean {
  const normalizedRoute = normalizeText(routeName)
  const normalizedCandidate = normalizeText(candidateName)

  if (!normalizedRoute || !normalizedCandidate) {
    return false
  }

  if (normalizedRoute === normalizedCandidate) {
    return true
  }

  if (
    (normalizedRoute.includes(normalizedCandidate) || normalizedCandidate.includes(normalizedRoute)) &&
    (!options.strictMarket || hasCompatibleMarket(routeName, candidateName))
  ) {
    return true
  }

  // Space-collapsed fallback: handles inconsistent spacing between the
  // configured name and the real WhatsApp group / Monday item name, e.g.
  // "Pangeia 96 | SHEIN" vs "Pangeia96 | SHEIN", "2 Wave" vs "2Wave".
  const tightRoute = normalizedRoute.replace(/\s+/g, '')
  const tightCandidate = normalizedCandidate.replace(/\s+/g, '')
  if (
    tightRoute &&
    tightCandidate &&
    (tightRoute === tightCandidate || tightRoute.includes(tightCandidate) || tightCandidate.includes(tightRoute)) &&
    (!options.strictMarket || hasCompatibleMarket(routeName, candidateName))
  ) {
    return true
  }

  const routeCore = buildCoreKey(routeName)
  const candidateCore = buildCoreKey(candidateName)

  return Boolean(
    routeCore &&
      candidateCore &&
      (routeCore === candidateCore || routeCore.includes(candidateCore) || candidateCore.includes(routeCore)) &&
      (!options.strictMarket || hasCompatibleMarket(routeName, candidateName))
  )
}

type MondayInteractionRouteFilterOptions = {
  preserveEmptyRoutes?: boolean
}

function passesGroupFilter(groupName: string, groupFilter: string[]): boolean {
  if (groupFilter.length === 0) {
    return true
  }

  return groupFilter.some((filterName) => {
    const normalizedFilter = normalizeText(filterName)
    const normalizedGroup = normalizeText(groupName)

    return Boolean(
      normalizedFilter &&
        normalizedGroup &&
        (normalizedFilter === normalizedGroup ||
          namesMatch(filterName, groupName, { strictMarket: true }) ||
          namesMatch(groupName, filterName, { strictMarket: true }))
    )
  })
}

function filterMondayInteractionRoutesByGroupFilter(
  routes: MondayInteractionRoute[],
  groupFilter: string[],
  options: MondayInteractionRouteFilterOptions = {}
): MondayInteractionRoute[] {
  if (groupFilter.length === 0) {
    return routes
  }

  const filteredRoutes = routes.map((route) => ({
    ...route,
    groups: route.groups.filter((groupName) => passesGroupFilter(groupName, groupFilter)),
  }))

  if (options.preserveEmptyRoutes) {
    return filteredRoutes
  }

  return filteredRoutes.filter((route) => route.groups.length > 0)
}

function getConfiguredInteractionRoutes(
  groupFilter = readSemicolonListEnv('MONDAY_INTERACTION_GROUP_FILTER'),
  options: MondayInteractionRouteFilterOptions = {}
): MondayInteractionRoute[] {
  return filterMondayInteractionRoutesByGroupFilter(MONDAY_INTERACTION_ROUTES, groupFilter, options)
}

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null
}

function mergeMondayInteractionRoutes(routes: MondayInteractionRoute[]): MondayInteractionRoute[] {
  const routesByKey = new Map<string, MondayInteractionRoute>()

  for (const route of routes) {
    const key = [
      normalizeText(route.squadName),
      normalizeText(route.personName),
      route.boardId,
      route.supportAccountSlug ? normalizeText(route.supportAccountSlug) : '',
    ].join('|')
    const current = routesByKey.get(key)

    if (!current) {
      routesByKey.set(key, {
        ...route,
        groups: [...route.groups],
      })
      continue
    }

    const currentGroups = new Set(current.groups.map(normalizeText))
    for (const groupName of route.groups) {
      const normalizedGroupName = normalizeText(groupName)
      if (!normalizedGroupName || currentGroups.has(normalizedGroupName)) {
        continue
      }

      current.groups.push(groupName)
      currentGroups.add(normalizedGroupName)
    }

    current.contactGroupNameIncludes = [
      ...(current.contactGroupNameIncludes ?? []),
      ...(route.contactGroupNameIncludes ?? []),
    ]
    current.allowedInboundActorPhones = [
      ...(current.allowedInboundActorPhones ?? []),
      ...(route.allowedInboundActorPhones ?? []),
    ]
    current.allowedInboundActorNames = [
      ...(current.allowedInboundActorNames ?? []),
      ...(route.allowedInboundActorNames ?? []),
    ]
  }

  return Array.from(routesByKey.values())
}

async function fetchDynamicInteractionRoutes(): Promise<MondayInteractionRoute[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any)
    .from('monday_interaction_group_links')
    .select(`
      id,
      contact_id,
      squad_id,
      group_name,
      enabled,
      contacts!inner(name),
      squads!inner(name),
      monday_interaction_responsible_boards!inner(responsible_name, monday_board_id, enabled)
    `)
    .eq('enabled', true)
    .eq('monday_interaction_responsible_boards.enabled', true)

  if (error) {
    if (/monday_interaction_group_links|schema cache|does not exist/i.test(error.message ?? '')) {
      if (!warnedMissingDynamicInteractionRoutes) {
        warnedMissingDynamicInteractionRoutes = true
        console.warn('[monday-interaction-check] dynamic routes unavailable', {
          reason: error.message,
        })
      }
      return []
    }

    throw error
  }

  const routesByKey = new Map<string, MondayInteractionRoute>()
  for (const row of ((data ?? []) as DynamicMondayInteractionRouteRow[])) {
    const contact = firstRelation(row.contacts)
    const squad = firstRelation(row.squads)
    const responsibleBoard = firstRelation(row.monday_interaction_responsible_boards)
    const groupName = row.group_name?.trim() || contact?.name?.trim() || ''
    const squadName = squad?.name?.trim() || ''
    const personName = responsibleBoard?.responsible_name?.trim() || ''
    const boardId = responsibleBoard?.monday_board_id?.trim() || ''

    if (!groupName || !squadName || !personName || !boardId) {
      continue
    }

    const key = [normalizeText(squadName), normalizeText(personName), boardId].join('|')
    const current = routesByKey.get(key)
    if (current) {
      if (!current.groups.some((candidate) => normalizeText(candidate) === normalizeText(groupName))) {
        current.groups.push(groupName)
      }
      continue
    }

    routesByKey.set(key, {
      squadName,
      personName,
      boardId,
      groups: [groupName],
    })
  }

  return Array.from(routesByKey.values())
}

async function fetchAuditEventInteractionRoutes(): Promise<MondayInteractionRoute[]> {
  const rows: AuditMondayInteractionRouteRow[] = []

  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('audit_events')
      .select('entity_id, squad_id, metadata, created_at')
      .eq('action', GROUP_MONDAY_INTERACTION_CONFIG_AUDIT_ACTION)
      .eq('entity_type', 'group')
      .eq('status', 'success')
      .order('created_at', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    rows.push(...((data ?? []) as AuditMondayInteractionRouteRow[]))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  if (rows.length === 0) {
    return []
  }

  const activeLinksByContactAndSquad = new Map<string, {
    contactId: string
    squadId: string
    squadName: string | null
    groupName: string
    personName: string
    boardId: string
  }>()

  for (const row of rows) {
    const metadata = asMetadataRecord(row.metadata)
    const squadId = row.squad_id ?? readMetadataString(metadata.squadId)
    const groupName = readMetadataString(metadata.groupName)
    const squadName = readMetadataString(metadata.squadName)
    const personName = readMetadataString(metadata.responsibleName)
    const boardId = readMetadataString(metadata.mondayBoardId)
    const relatedContactIds = readMetadataStringArray(metadata.relatedContactIds)
    const contactIds = relatedContactIds.length > 0
      ? relatedContactIds
      : [readMetadataString(metadata.contactId) ?? row.entity_id].filter((value): value is string => Boolean(value))

    if (!squadId || contactIds.length === 0) {
      continue
    }

    if (!personName || !boardId) {
      for (const contactId of contactIds) {
        activeLinksByContactAndSquad.delete(`${contactId}|${squadId}`)
      }
      continue
    }

    for (const contactId of contactIds) {
      activeLinksByContactAndSquad.set(`${contactId}|${squadId}`, {
        contactId,
        squadId,
        squadName,
        groupName: groupName ?? '',
        personName,
        boardId,
      })
    }
  }

  const activeLinks = Array.from(activeLinksByContactAndSquad.values())
    .filter((link) => link.groupName)
  const missingSquadNameIds = activeLinks
    .filter((link) => !link.squadName)
    .map((link) => link.squadId)
  const squadNameById = await fetchSquadNamesById(missingSquadNameIds)
  const routesByKey = new Map<string, MondayInteractionRoute>()

  for (const link of activeLinks) {
    const squadName = link.squadName ?? squadNameById.get(link.squadId) ?? ''
    if (!squadName) {
      continue
    }

    const key = [normalizeText(squadName), normalizeText(link.personName), link.boardId].join('|')
    const current = routesByKey.get(key)
    if (current) {
      if (!current.groups.some((candidate) => normalizeText(candidate) === normalizeText(link.groupName))) {
        current.groups.push(link.groupName)
      }
      continue
    }

    routesByKey.set(key, {
      squadName,
      personName: link.personName,
      boardId: link.boardId,
      groups: [link.groupName],
    })
  }

  return Array.from(routesByKey.values())
}

async function getConfiguredAndDynamicInteractionRoutes(
  groupFilter: string[],
  options: MondayInteractionRouteFilterOptions = {}
): Promise<MondayInteractionRoute[]> {
  const staticRoutes = getConfiguredInteractionRoutes(groupFilter, options)
  const [tableDynamicRoutes, auditRoutes] = await Promise.all([
    fetchDynamicInteractionRoutes(),
    fetchAuditEventInteractionRoutes(),
  ])
  const dynamicAndAuditRoutes = filterMondayInteractionRoutesByGroupFilter(
    [...tableDynamicRoutes, ...auditRoutes],
    groupFilter
  )

  return mergeMondayInteractionRoutes([...staticRoutes, ...dynamicAndAuditRoutes])
}

function isMondayInteractionBoardDiscoveryEnabled(): boolean {
  const normalized = readEnv('MONDAY_INTERACTION_DISCOVER_BOARD_ITEMS')?.toLowerCase()
  if (!normalized) {
    return true
  }

  return !['0', 'false', 'no', 'off'].includes(normalized)
}

function isBeforeInteractionStartDate(dateKey: string, startDateKey: string | null | undefined): boolean {
  const normalizedStartDateKey = startDateKey?.trim()
  if (!normalizedStartDateKey || !/^\d{4}-\d{2}-\d{2}$/.test(normalizedStartDateKey)) {
    return false
  }

  return dateKey < normalizedStartDateKey
}

function normalizeDateKey(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return null
  }

  const [year, month, day] = normalized.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }

  return normalized
}

function toPlainDateKey(value: Date | string | number): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: SAO_PAULO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })

  return formatter.format(new Date(value))
}

function getWeekday(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function buildUtcIsoForSaoPaulo(dateKey: string, hour: number, minute = 0): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, 0, 0)).toISOString()
}

function isTouchDateKey(dateKey: string): boolean {
  return MONDAY_TOUCH_WEEKDAYS.has(getWeekday(dateKey))
}

function getMonthEndDateKey(dateKey: string): string {
  const [year, month] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

function listRemainingInteractionDateKeys(now = new Date()): string[] {
  const todayDateKey = toPlainDateKey(now)
  const configuredStartDateKey = normalizeDateKey(readEnv('MONDAY_INTERACTION_START_DATE'))
  const firstDateKey = configuredStartDateKey && configuredStartDateKey > todayDateKey
    ? configuredStartDateKey
    : todayDateKey
  const monthEndDateKey = getMonthEndDateKey(todayDateKey)

  if (firstDateKey > monthEndDateKey) {
    return []
  }

  const dates: string[] = []
  for (let dateKey = firstDateKey; dateKey <= monthEndDateKey; dateKey = addDays(dateKey, 1)) {
    if (isTouchDateKey(dateKey)) {
      dates.push(dateKey)
    }
  }

  return dates
}

function getColumnValueText(item: MondayItem, columnId: string | null | undefined): string | null {
  if (!columnId) {
    return null
  }
  const value = item.column_values.find((columnValue) => columnValue.id === columnId)?.text?.trim()
  return value || null
}

function getConfiguredGroupPhoneColumnId(): string {
  return readEnv('MONDAY_INTERACTION_GROUP_PHONE_COLUMN_ID') ?? DEFAULT_GROUP_PHONE_COLUMN_ID
}

// Resolves the phone/JID column id for a given board, or null when the board
// has no usable text column (matching falls back to fuzzy name comparison).
function resolveGroupPhoneColumnId(
  boardId: string,
  phoneColumnId?: string | ((boardId: string) => string | null) | null
): string | null {
  if (typeof phoneColumnId === 'function') {
    return phoneColumnId(boardId) || null
  }
  const columnId = phoneColumnId ?? getConfiguredGroupPhoneColumnId()
  if (!columnId || BOARDS_WITHOUT_GROUP_PHONE_COLUMN.has(boardId)) {
    return null
  }
  return columnId
}

function contactBelongsToSquad(contact: MondayInteractionContact, squadId: string | null | undefined): boolean {
  if (!squadId || !contact.squadIds || contact.squadIds.length === 0) {
    return true
  }

  return contact.squadIds.includes(squadId)
}

function contactBelongsToSupportAccount(
  contact: MondayInteractionContact,
  supportAccountId: string | null | undefined
): boolean {
  if (!supportAccountId || !contact.supportAccountId) {
    return true
  }

  return contact.supportAccountId === supportAccountId
}

function findMatchingContacts(
  groupName: string,
  contacts: MondayInteractionContact[],
  options: { squadId?: string | null } = {}
): MondayInteractionContact[] {
  return contacts.filter((contact) =>
    contact.name &&
      contactBelongsToSquad(contact, options.squadId) &&
      namesMatch(groupName, contact.name, { strictMarket: true })
  )
}

type FindMatchingItemsOptions = {
  groupPhones?: string[]
  phoneColumnId?: string | null
}

function findMatchingItems(
  groupName: string,
  items: MondayItem[],
  opts: FindMatchingItemsOptions = {}
): MondayItem[] {
  const phoneColumnId = opts.phoneColumnId ?? null
  const targetPhoneKeys = new Set(
    (opts.groupPhones ?? [])
      .map(normalizePhoneIdentifier)
      .filter(Boolean)
  )
  return items
    .map((item) => {
      const normalizedGroup = normalizeText(groupName)
      const normalizedItem = normalizeText(item.name)
      const groupCore = buildCoreKey(groupName)
      const itemCore = buildCoreKey(item.name)
      let score = 0

      // Highest priority: exact match on the stable WhatsApp group JID stored in
      // the item's phone column. Only when both the column id is known and the
      // item actually has a non-empty value there.
      if (phoneColumnId && targetPhoneKeys.size > 0) {
        const itemPhoneKey = normalizePhoneIdentifier(getColumnValueText(item, phoneColumnId))
        if (itemPhoneKey && targetPhoneKeys.has(itemPhoneKey)) {
          return { item, score: 1000 }
        }
      }

      if (normalizedGroup === normalizedItem) {
        score = 100
      } else if (groupCore && itemCore && groupCore === itemCore) {
        score = 80
      } else if (normalizedGroup.includes(normalizedItem) || normalizedItem.includes(normalizedGroup)) {
        score = 70
      } else if (groupCore && itemCore && (groupCore.includes(itemCore) || itemCore.includes(groupCore))) {
        score = 60
      } else {
        // Space-collapsed fallback for inconsistent spacing
        // ("Pangeia 96" vs "Pangeia96", "2 Wave" vs "2Wave").
        const tightGroup = normalizedGroup.replace(/\s+/g, '')
        const tightItem = normalizedItem.replace(/\s+/g, '')
        if (tightGroup && tightItem && (tightGroup === tightItem || tightGroup.includes(tightItem) || tightItem.includes(tightGroup))) {
          score = 50
        }
      }

      return { item, score }
    })
    .filter((match) => match.score > 0)
    .sort((left, right) => right.score - left.score || left.item.name.length - right.item.name.length)
    .map((match) => match.item)
}

function findMatchingItem(
  groupName: string,
  items: MondayItem[],
  opts: FindMatchingItemsOptions = {}
): MondayItem | null {
  return findMatchingItems(groupName, items, opts)[0] ?? null
}

function buildMondayInteractionProvisionPlan(params: {
  groupName: string
  items: MondayItem[]
  candidateDates: string[]
  dateColumnId?: string
  groupPhones?: string[]
  phoneColumnId?: string | null
}): MondayInteractionProvisionPlan {
  const dateColumnId = params.dateColumnId ?? DEFAULT_DATE_COLUMN_ID
  const createDates: string[] = []
  const skippedItems: MondayInteractionProvisionSkippedItem[] = []

  for (const dateKey of params.candidateDates) {
    const itemsForDate = params.items.filter((item) => getColumnValueText(item, dateColumnId) === dateKey)
    const existingItem = findMatchingItem(params.groupName, itemsForDate, {
      groupPhones: params.groupPhones,
      phoneColumnId: params.phoneColumnId,
    })

    if (existingItem) {
      skippedItems.push({
        itemId: existingItem.id,
        itemName: existingItem.name,
        dateKey,
        reason: 'already_exists',
      })
      continue
    }

    createDates.push(dateKey)
  }

  return {
    candidateDates: [...params.candidateDates],
    createDates,
    skippedItems,
  }
}

function buildMondayInteractionRemovalPlan(params: {
  groupName: string
  items: MondayItem[]
  candidateDates: string[]
  dateColumnId?: string
}): MondayInteractionRemovalPlan {
  const dateColumnId = params.dateColumnId ?? DEFAULT_DATE_COLUMN_ID
  const archiveItems: Array<{ item: MondayItem; dateKey: string }> = []
  const skippedItems: MondayInteractionRemovalSkippedItem[] = []
  const archivedItemIds = new Set<string>()

  for (const dateKey of params.candidateDates) {
    const itemsForDate = params.items.filter((item) => getColumnValueText(item, dateColumnId) === dateKey)
    const matchingItems = findMatchingItems(params.groupName, itemsForDate)

    if (matchingItems.length === 0) {
      skippedItems.push({
        itemId: null,
        itemName: null,
        dateKey,
        reason: 'not_found',
      })
      continue
    }

    for (const item of matchingItems) {
      if (archivedItemIds.has(item.id)) {
        continue
      }

      archivedItemIds.add(item.id)
      archiveItems.push({ item, dateKey })
    }
  }

  return {
    candidateDates: [...params.candidateDates],
    archiveItems,
    skippedItems,
  }
}

function outboundJobBelongsToSquad(job: MondayInteractionOutboundJob, squadId: string | null | undefined): boolean {
  if (!squadId || !job.squad_id) {
    return true
  }

  return job.squad_id === squadId
}

function routeAllowsInboundActor(route: MondayInteractionRoute | null | undefined, job: MondayInteractionOutboundJob): boolean {
  if (job.source !== 'allowed_inbound_message' || !route) {
    return job.source !== 'allowed_inbound_message'
  }

  const allowedPhones = collectAllowedInboundActorPhoneKeys(route)
  const allowedNames = collectAllowedInboundActorNameKeys(route)
  if (allowedPhones.size === 0 && allowedNames.size === 0) {
    return false
  }

  const senderPhone = normalizePersonPhoneIdentifier(job.sender_phone)
  if (senderPhone && allowedPhones.has(senderPhone)) {
    return true
  }

  const senderName = normalizeText(job.actor_name)
  return Boolean(senderName && allowedNames.has(senderName))
}

function getEarliestOutboundJob(
  jobs: MondayInteractionOutboundJob[],
  contactPhones: string[],
  options: { squadId?: string | null; route?: MondayInteractionRoute } = {}
): MondayInteractionOutboundJob | null {
  const phoneSet = new Set(contactPhones.map(normalizePhoneIdentifier))
  const candidates = jobs
    .filter((job) => {
      if (!job.processed_at) {
        return false
      }

      if (job.source === 'allowed_inbound_message') {
        return routeAllowsInboundActor(options.route, job)
      }

      return job.source === 'outbound_message' || Boolean(job.actor_user_id)
    })
    .filter(
      (job) =>
        outboundJobBelongsToSquad(job, options.squadId) &&
        phoneSet.has(normalizePhoneIdentifier(job.contact_phone))
    )
    .sort((left, right) =>
      new Date(left.processed_at ?? 0).getTime() - new Date(right.processed_at ?? 0).getTime()
    )

  return candidates[0] ?? null
}

function contactNameMatchesDynamicFilter(contactName: string, filters: string[]): boolean {
  if (filters.length === 0) {
    return true
  }

  const normalizedContactName = normalizeText(contactName)
  return filters.some((filter) => {
    const normalizedFilter = normalizeText(filter)
    return Boolean(
      normalizedFilter &&
        (normalizedContactName.includes(normalizedFilter) ||
          namesMatch(filter, contactName, { strictMarket: false }))
    )
  })
}

function collectDynamicRouteContactGroupNames(
  route: MondayInteractionRoute,
  contacts: MondayInteractionContact[],
  options: {
    squadId?: string | null
    supportAccountIdBySlug?: Map<string, string>
  } = {}
): string[] {
  if (!route.supportAccountSlug && !route.contactGroupNameIncludes?.length) {
    return []
  }

  const supportAccountId = route.supportAccountSlug
    ? options.supportAccountIdBySlug?.get(normalizeText(route.supportAccountSlug)) ?? null
    : null
  const filters = route.contactGroupNameIncludes ?? []

  return contacts
    .filter((contact) =>
      contact.name &&
        contactBelongsToSquad(contact, options.squadId) &&
        contactBelongsToSupportAccount(contact, supportAccountId) &&
        contactNameMatchesDynamicFilter(contact.name, filters)
    )
    .map((contact) => contact.name ?? '')
}

function collectRouteGroupNames(
  route: MondayInteractionRoute,
  boardItemsForDate: MondayItem[],
  options: { discoverBoardItems: boolean; groupFilter: string[]; dynamicGroupNames?: string[] }
): string[] {
  const groupNames: string[] = []
  const seen = new Set<string>()
  const addGroupName = (groupName: string | null | undefined) => {
    const normalized = normalizeText(groupName)
    if (!normalized || seen.has(normalized) || !passesGroupFilter(groupName ?? '', options.groupFilter)) {
      return
    }

    seen.add(normalized)
    groupNames.push(groupName ?? '')
  }

  route.groups.forEach(addGroupName)
  options.dynamicGroupNames?.forEach(addGroupName)

  if (options.discoverBoardItems) {
    boardItemsForDate.forEach((item) => addGroupName(item.name))
  }

  return groupNames
}

export function buildMondayInteractionCheckPlan(params: {
  routes: MondayInteractionRoute[]
  contacts: MondayInteractionContact[]
  outboundJobs: MondayInteractionOutboundJob[]
  mondayItemsByBoardId: Map<string, MondayItem[]>
  checkedItemIds: Set<string>
  dateKey: string
  dateColumnId?: string
  statusColumnId?: string
  doneStatusLabel?: string
  discoverBoardItems?: boolean
  groupFilter?: string[]
  squadIdByName?: Map<string, string>
  supportAccountIdBySlug?: Map<string, string>
  // Resolves the per-board phone/JID column id (null when a board has no usable
  // text column). Defaults to the configured group-phone column constant.
  phoneColumnIdForBoard?: (boardId: string) => string | null
}): MondayInteractionCheckPlan {
  const candidates: MondayInteractionCheckCandidate[] = []
  const jidBackfills: MondayInteractionJidBackfill[] = []
  const jidBackfillItemIds = new Set<string>()
  const missingContacts: Array<{ route: MondayInteractionRoute; groupName: string }> = []
  const missingItems: Array<{ route: MondayInteractionRoute; groupName: string }> = []
  const dateColumnId = params.dateColumnId ?? DEFAULT_DATE_COLUMN_ID
  const statusColumnId = params.statusColumnId ?? DEFAULT_STATUS_COLUMN_ID
  const doneStatusLabel = params.doneStatusLabel ?? DEFAULT_DONE_STATUS_LABEL
  const discoverBoardItems = params.discoverBoardItems ?? false
  const groupFilter = params.groupFilter ?? []
  const phoneColumnIdForBoard = params.phoneColumnIdForBoard ?? ((boardId: string) => resolveGroupPhoneColumnId(boardId))
  const plannedItemIds = new Set<string>()
  let scannedGroups = 0

  for (const route of params.routes) {
    const routeSquadId = params.squadIdByName?.get(normalizeText(route.squadName)) ?? null
    const phoneColumnId = phoneColumnIdForBoard(route.boardId)
    const boardItemsForDate = (params.mondayItemsByBoardId.get(route.boardId) ?? [])
      .filter((item) => getColumnValueText(item, dateColumnId) === params.dateKey)
    const dynamicGroupNames = collectDynamicRouteContactGroupNames(route, params.contacts, {
      squadId: routeSquadId,
      supportAccountIdBySlug: params.supportAccountIdBySlug,
    })
    const groupNames = collectRouteGroupNames(route, boardItemsForDate, {
      discoverBoardItems,
      groupFilter,
      dynamicGroupNames,
    })
    scannedGroups += groupNames.length

    for (const groupName of groupNames) {
      const matchingContacts = findMatchingContacts(groupName, params.contacts, { squadId: routeSquadId })
      const contactPhones = Array.from(new Set(matchingContacts.map((contact) => contact.phone)))

      if (contactPhones.length === 0) {
        missingContacts.push({ route, groupName })
        continue
      }

      const outboundJob = getEarliestOutboundJob(params.outboundJobs, contactPhones, {
        squadId: routeSquadId,
        route,
      })
      if (!outboundJob) {
        continue
      }

      const item = findMatchingItem(groupName, boardItemsForDate, {
        groupPhones: contactPhones,
        phoneColumnId,
      })
      if (!item) {
        missingItems.push({ route, groupName })
        continue
      }

      const needsStatusUpdate =
        normalizeText(getColumnValueText(item, statusColumnId)) !== normalizeText(doneStatusLabel)

      // Backfill the item's JID column when it's empty and we know the group's
      // phone. Prefer the phone that matches the resolved outbound job; else the
      // first contact phone.
      let backfillPhone: string | undefined
      if (
        phoneColumnId &&
        contactPhones.length >= 1 &&
        !getColumnValueText(item, phoneColumnId)
      ) {
        const jobPhoneKey = normalizePhoneIdentifier(outboundJob.contact_phone)
        backfillPhone =
          contactPhones.find((phone) => normalizePhoneIdentifier(phone) === jobPhoneKey) ??
          contactPhones[0]
      }

      if (plannedItemIds.has(item.id)) {
        continue
      }

      if (params.checkedItemIds.has(item.id) && !needsStatusUpdate) {
        // The item is already done and audited — no candidate needed, but if its
        // stable JID column is still empty, queue a one-time best-effort backfill.
        if (backfillPhone && !jidBackfillItemIds.has(item.id)) {
          jidBackfillItemIds.add(item.id)
          jidBackfills.push({ route, groupName, item, phone: backfillPhone })
        }
        continue
      }

      plannedItemIds.add(item.id)
      jidBackfillItemIds.add(item.id)
      candidates.push({
        route,
        groupName,
        item,
        contactPhones,
        outboundJob,
        needsStatusUpdate,
        ...(backfillPhone ? { backfillPhone } : {}),
      })
    }
  }

  return { candidates, jidBackfills, missingContacts, missingItems, scannedGroups }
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
  fetchImpl: typeof fetch = fetch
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
          'API-Version': readEnv('MONDAY_INTERACTION_API_VERSION') ?? readEnv('MONDAY_API_VERSION') ?? MONDAY_DEFAULT_API_VERSION,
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
async function fetchMondayBoardItems(boardId: string, columnIds: string[]): Promise<MondayItem[]> {
  const firstPage = await mondayGraphql<MondayBoardItemsResponse>(
    `
      query InteractionBoardItems($boardId: ID!, $limit: Int!, $columnIds: [String!]) {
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
      boardId,
      limit: MONDAY_ITEM_PAGE_LIMIT,
      columnIds,
    }
  )

  const page = firstPage.boards[0]?.items_page
  const items = [...(page?.items ?? [])]
  let cursor = page?.cursor ?? null

  while (cursor) {
    const nextPage = await mondayGraphql<MondayNextItemsPageResponse>(
      `
        query NextInteractionBoardItems($cursor: String!, $limit: Int!, $columnIds: [String!]) {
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

async function fetchMondayBoardGroups(boardId: string): Promise<MondayBoardGroup[]> {
  const data = await mondayGraphql<MondayBoardGroupsResponse>(
    `
      query InteractionBoardGroups($boardId: ID!) {
        boards(ids: [$boardId]) {
          id
          groups {
            id
            title
          }
        }
      }
    `,
    {
      boardId,
    }
  )

  return data.boards[0]?.groups ?? []
}

function getInteractionTargetGroupTitles(): string[] {
  const configuredTitles = readSemicolonListEnv('MONDAY_INTERACTION_TARGET_GROUP_TITLES')
  return configuredTitles.length > 0
    ? configuredTitles
    : DEFAULT_INTERACTION_TARGET_GROUP_TITLES
}

function findInteractionTargetGroup(groups: MondayBoardGroup[]): MondayBoardGroup | null {
  if (groups.length === 0) {
    return null
  }

  const targetTitles = getInteractionTargetGroupTitles().map(normalizeText).filter(Boolean)
  const configuredGroup = groups.find((group) => targetTitles.includes(normalizeText(group.title)))

  return configuredGroup ?? groups[0] ?? null
}

async function createMondayInteractionItem(params: {
  boardId: string
  targetGroupId: string
  itemName: string
  dateColumnId: string
  dateKey: string
  groupPhone?: string | null
  groupPhoneColumnId?: string | null
}): Promise<MondayInteractionProvisionItem> {
  const columnValues: Record<string, unknown> = {
    [params.dateColumnId]: {
      date: params.dateKey,
    },
  }
  // Provision new items with the stable WhatsApp group JID set when known and
  // the board has a usable text column for it.
  if (params.groupPhone && params.groupPhoneColumnId) {
    columnValues[params.groupPhoneColumnId] = params.groupPhone
  }
  const data = await mondayGraphql<MondayCreateInteractionItemResponse>(
    `
      mutation CreateInteractionItem($boardId: ID!, $groupId: String!, $itemName: String!, $columnValues: JSON!) {
        create_item(board_id: $boardId, group_id: $groupId, item_name: $itemName, column_values: $columnValues) {
          id
          name
          url
        }
      }
    `,
    {
      boardId: params.boardId,
      groupId: params.targetGroupId,
      itemName: params.itemName,
      columnValues: JSON.stringify(columnValues),
    }
  )

  return {
    id: data.create_item.id,
    name: data.create_item.name,
    dateKey: params.dateKey,
    url: data.create_item.url ?? null,
  }
}

async function archiveMondayInteractionItem(itemId: string): Promise<void> {
  await mondayGraphql<MondayArchiveItemResponse>(
    `
      mutation ArchiveInteractionItem($itemId: ID!) {
        archive_item(item_id: $itemId) {
          id
        }
      }
    `,
    {
      itemId,
    }
  )
}

async function changeMondayItemStatus(params: {
  boardId: string
  itemId: string
  statusColumnId: string
  doneStatusLabel: string
}): Promise<void> {
  await mondayGraphql<MondayChangeItemResponse>(
    `
      mutation MarkInteractionDone($boardId: ID!, $itemId: ID!, $columnValues: JSON!) {
        change_multiple_column_values(
          board_id: $boardId,
          item_id: $itemId,
          column_values: $columnValues
        ) {
          id
        }
      }
    `,
    {
      boardId: params.boardId,
      itemId: params.itemId,
      columnValues: JSON.stringify({
        [params.statusColumnId]: {
          label: params.doneStatusLabel,
        },
      }),
    }
  )
}

async function changeMondaySimpleColumnValue(params: {
  boardId: string
  itemId: string
  columnId: string
  value: string
}): Promise<void> {
  await mondayGraphql<MondayChangeSimpleColumnResponse>(
    `
      mutation SetInteractionColumnValue($boardId: ID!, $itemId: ID!, $columnId: String!, $value: String!) {
        change_simple_column_value(
          board_id: $boardId,
          item_id: $itemId,
          column_id: $columnId,
          value: $value
        ) {
          id
        }
      }
    `,
    {
      boardId: params.boardId,
      itemId: params.itemId,
      columnId: params.columnId,
      value: params.value,
    }
  )
}

function chunkItems<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }

  return chunks
}

async function fetchSquadIdsByName(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin
    .from('squads')
    .select('id, name')

  if (error) {
    throw error
  }

  return new Map(
    (data ?? [])
      .map((squad) => [normalizeText(squad.name), squad.id] as const)
      .filter(([name]) => Boolean(name))
  )
}

async function fetchSquadNamesById(squadIds: string[]): Promise<Map<string, string>> {
  const uniqueSquadIds = Array.from(new Set(squadIds.filter(Boolean)))
  if (uniqueSquadIds.length === 0) {
    return new Map()
  }

  const rows: Array<{ id: string; name: string | null }> = []
  for (const squadIdChunk of chunkItems(uniqueSquadIds, SUPABASE_IN_FILTER_CHUNK_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from('squads')
      .select('id, name')
      .in('id', squadIdChunk)

    if (error) {
      throw error
    }

    rows.push(...((data ?? []) as Array<{ id: string; name: string | null }>))
  }

  return new Map(
    rows
      .filter((squad): squad is { id: string; name: string } => Boolean(squad.id && squad.name))
      .map((squad) => [squad.id, squad.name])
  )
}

async function fetchSupportAccountIdsBySlug(): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin
    .from('support_accounts')
    .select('id, slug')

  if (error) {
    throw error
  }

  return new Map(
    (data ?? [])
      .map((account) => [normalizeText(account.slug), account.id] as const)
      .filter(([slug]) => Boolean(slug))
  )
}

async function fetchGroupContacts(): Promise<MondayInteractionContact[]> {
  const rows: Array<{
    id: string
    name: string | null
    phone: string | null
    default_squad_id: string | null
    support_account_id: string | null
  }> = []

  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('contacts')
      .select('id, name, phone, default_squad_id, support_account_id')
      .or('phone.like.%-group,phone.like.%@g.us')
      .order('id', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    rows.push(...(data ?? []))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  const groupContacts = rows
    .filter((contact) => typeof contact.phone === 'string')
    .map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: normalizePhoneIdentifier(contact.phone),
      supportAccountId: contact.support_account_id,
      defaultSquadId: contact.default_squad_id,
    }))

  const squadIdsByContactId = new Map<string, Set<string>>()
  const addContactSquad = (contactId: string, squadId: string | null | undefined) => {
    if (!squadId) {
      return
    }

    const current = squadIdsByContactId.get(contactId) ?? new Set<string>()
    current.add(squadId)
    squadIdsByContactId.set(contactId, current)
  }

  groupContacts.forEach((contact) => addContactSquad(contact.id, contact.defaultSquadId))

  const contactIds = groupContacts.map((contact) => contact.id)
  for (const contactIdChunk of chunkItems(contactIds, SUPABASE_IN_FILTER_CHUNK_SIZE)) {
    const { data: links, error: linksError } = await supabaseAdmin
      .from('group_squad_links')
      .select('contact_id, squad_id')
      .in('contact_id', contactIdChunk)

    if (linksError) {
      throw linksError
    }

    ;(links ?? []).forEach((link) => addContactSquad(link.contact_id, link.squad_id))

    const { data: conversations, error: conversationsError } = await supabaseAdmin
      .from('conversations')
      .select('contact_id, squad_id, status')
      .in('contact_id', contactIdChunk)
      .neq('status', 'closed')

    if (conversationsError) {
      throw conversationsError
    }

    ;(conversations ?? []).forEach((conversation) =>
      addContactSquad(conversation.contact_id, conversation.squad_id)
    )
  }

  return groupContacts.map((contact) => ({
    id: contact.id,
    name: contact.name,
    phone: contact.phone,
    supportAccountId: contact.supportAccountId,
    squadIds: Array.from(squadIdsByContactId.get(contact.id) ?? []),
  }))
}

async function fetchOutboundJobsForDate(dateKey: string): Promise<MondayInteractionOutboundJob[]> {
  const startIso = buildUtcIsoForSaoPaulo(dateKey, 0)
  const endIso = buildUtcIsoForSaoPaulo(addDays(dateKey, 1), 0)

  const rows: MondayInteractionOutboundJob[] = []
  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('outbound_message_jobs')
      .select('id, contact_phone, actor_user_id, actor_name, processed_at, squad_id')
      .eq('status', 'sent')
      .gte('processed_at', startIso)
      .lt('processed_at', endIso)
      .order('processed_at', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    rows.push(...((data ?? []) as MondayInteractionOutboundJob[]))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  return rows
    .filter((job) => job.actor_user_id && job.processed_at)
    .map((job) => ({
      ...job,
      source: 'outbound_job',
      contact_phone: normalizePhoneIdentifier(job.contact_phone),
    }))
}

type MondayInteractionMessageRow = {
  id: string
  conversation_id: string
  sender_name: string | null
  created_at: string
  status?: string | null
}

async function buildMessageConversationContext(
  messageRows: MondayInteractionMessageRow[]
): Promise<{
  phoneByConversationId: Map<string, string | null>
  squadIdByConversationId: Map<string, string | null>
}> {
  const conversationIds = Array.from(new Set(
    messageRows
      .map((message) => message.conversation_id)
      .filter((conversationId): conversationId is string => typeof conversationId === 'string')
  ))

  if (conversationIds.length === 0) {
    return {
      phoneByConversationId: new Map(),
      squadIdByConversationId: new Map(),
    }
  }

  const conversations: Array<{ id: string; contact_id: string | null; squad_id: string | null }> = []
  for (const conversationIdChunk of chunkItems(conversationIds, SUPABASE_IN_FILTER_CHUNK_SIZE)) {
    const { data: conversationRows, error: conversationsError } = await supabaseAdmin
      .from('conversations')
      .select('id, contact_id, squad_id')
      .in('id', conversationIdChunk)

    if (conversationsError) {
      throw conversationsError
    }

    conversations.push(...(conversationRows ?? []))
  }

  const contactIds = Array.from(new Set(
    conversations
      .map((conversation) => conversation.contact_id)
      .filter((contactId): contactId is string => typeof contactId === 'string')
  ))

  if (contactIds.length === 0) {
    return {
      phoneByConversationId: new Map(),
      squadIdByConversationId: new Map(
        conversations.map((conversation) => [conversation.id, conversation.squad_id])
      ),
    }
  }

  const contacts: Array<{ id: string; phone: string | null }> = []
  for (const contactIdChunk of chunkItems(contactIds, SUPABASE_IN_FILTER_CHUNK_SIZE)) {
    const { data: contactRows, error: contactsError } = await supabaseAdmin
      .from('contacts')
      .select('id, phone')
      .in('id', contactIdChunk)

    if (contactsError) {
      throw contactsError
    }

    contacts.push(...(contactRows ?? []))
  }

  const phoneByContactId = new Map((contacts ?? []).map((contact) => [contact.id, contact.phone]))
  const phoneByConversationId = new Map<string, string | null>()
  const squadIdByConversationId = new Map<string, string | null>()

  for (const conversation of conversations) {
    const phone = conversation.contact_id ? phoneByContactId.get(conversation.contact_id) ?? null : null
    phoneByConversationId.set(conversation.id, phone)
    squadIdByConversationId.set(conversation.id, conversation.squad_id)
  }

  return {
    phoneByConversationId,
    squadIdByConversationId,
  }
}

async function fetchOutboundMessagesForDate(dateKey: string): Promise<MondayInteractionOutboundJob[]> {
  const startIso = buildUtcIsoForSaoPaulo(dateKey, 0)
  const endIso = buildUtcIsoForSaoPaulo(addDays(dateKey, 1), 0)

  const messages: MondayInteractionMessageRow[] = []
  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('messages')
      .select('id, conversation_id, sender_name, created_at, status')
      .eq('direction', 'outbound')
      .neq('status', 'failed')
      .gte('created_at', startIso)
      .lt('created_at', endIso)
      .order('created_at', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    messages.push(...((data ?? []) as MondayInteractionMessageRow[]))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  const messageRows = messages
  if (messageRows.length === 0) {
    return []
  }

  const {
    phoneByConversationId,
    squadIdByConversationId,
  } = await buildMessageConversationContext(messageRows)

  const outboundMessages: Array<MondayInteractionOutboundJob | null> = messageRows
    .map((message) => {
      const phone = phoneByConversationId.get(message.conversation_id)
      if (!phone) {
        return null
      }

      return {
        id: message.id,
        contact_phone: normalizePhoneIdentifier(phone),
        source: 'outbound_message' as const,
        actor_user_id: null,
        actor_name: message.sender_name,
        processed_at: message.created_at,
        squad_id: squadIdByConversationId.get(message.conversation_id) ?? null,
      }
    })

  return outboundMessages.filter((job): job is MondayInteractionOutboundJob => job !== null)
}

function collectAllowedInboundActorNames(routes: MondayInteractionRoute[]): Set<string> {
  return new Set(
    routes
      .flatMap((route) => route.allowedInboundActorNames ?? [])
      .map(normalizeText)
      .filter(Boolean)
  )
}

async function fetchAllowedInboundMessagesForDate(
  dateKey: string,
  routes: MondayInteractionRoute[]
): Promise<MondayInteractionOutboundJob[]> {
  const allowedActorNames = collectAllowedInboundActorNames(routes)
  if (allowedActorNames.size === 0) {
    return []
  }

  const startIso = buildUtcIsoForSaoPaulo(dateKey, 0)
  const endIso = buildUtcIsoForSaoPaulo(addDays(dateKey, 1), 0)

  const messages: MondayInteractionMessageRow[] = []
  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('messages')
      .select('id, conversation_id, sender_name, created_at, status')
      .eq('direction', 'inbound')
      .not('sender_name', 'is', null)
      .gte('created_at', startIso)
      .lt('created_at', endIso)
      .order('created_at', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    messages.push(...((data ?? []) as MondayInteractionMessageRow[]))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  const messageRows = messages
    .filter((message) => allowedActorNames.has(normalizeText(message.sender_name)))
  if (messageRows.length === 0) {
    return []
  }

  const {
    phoneByConversationId,
    squadIdByConversationId,
  } = await buildMessageConversationContext(messageRows)

  const inboundMessages: Array<MondayInteractionOutboundJob | null> = messageRows
    .map((message) => {
      const phone = phoneByConversationId.get(message.conversation_id)
      if (!phone) {
        return null
      }

      return {
        id: message.id,
        contact_phone: normalizePhoneIdentifier(phone),
        source: 'allowed_inbound_message' as const,
        actor_user_id: null,
        actor_name: message.sender_name,
        processed_at: message.created_at,
        squad_id: squadIdByConversationId.get(message.conversation_id) ?? null,
        sender_phone: null,
      }
    })

  return inboundMessages.filter((job): job is MondayInteractionOutboundJob => job !== null)
}

async function fetchValidInteractionsForDate(
  dateKey: string,
  routes: MondayInteractionRoute[]
): Promise<MondayInteractionOutboundJob[]> {
  const [outboundJobs, outboundMessages, allowedInboundMessages] = await Promise.all([
    fetchOutboundJobsForDate(dateKey),
    fetchOutboundMessagesForDate(dateKey),
    fetchAllowedInboundMessagesForDate(dateKey, routes),
  ])

  return [...outboundJobs, ...outboundMessages, ...allowedInboundMessages]
}

async function fetchCheckedItemIds(dateKey: string): Promise<Set<string>> {
  const startIso = buildUtcIsoForSaoPaulo(dateKey, 0)
  const rows: Array<{ entity_id: string | null; metadata: unknown }> = []

  for (let from = 0; ; from += SUPABASE_SELECT_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('audit_events')
      .select('entity_id, metadata')
      .eq('action', MONDAY_INTERACTION_AUDIT_ACTION)
      .eq('status', 'success')
      .gte('created_at', startIso)
      .order('created_at', { ascending: true })
      .range(from, from + SUPABASE_SELECT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    rows.push(...((data ?? []) as Array<{ entity_id: string | null; metadata: unknown }>))
    if ((data ?? []).length < SUPABASE_SELECT_PAGE_SIZE) {
      break
    }
  }

  const checked = new Set<string>()
  for (const row of rows) {
    const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {}
    if (metadata.dateKey === dateKey && typeof row.entity_id === 'string' && row.entity_id) {
      checked.add(row.entity_id)
    }
  }

  return checked
}

async function recordInteractionCheckAudit(
  candidate: MondayInteractionCheckCandidate,
  dateKey: string,
  status: 'success' | 'failure',
  reason?: string
): Promise<void> {
  await recordIntegrationAuditEvent({
    action: MONDAY_INTERACTION_AUDIT_ACTION,
    status,
    entityType: 'monday_item',
    entityId: candidate.item.id,
    metadata: {
      reason,
      dateKey,
      squadName: candidate.route.squadName,
      personName: candidate.route.personName,
      groupName: candidate.groupName,
      mondayBoardId: candidate.route.boardId,
      mondayItemId: candidate.item.id,
      mondayItemName: candidate.item.name,
      mondayItemUrl: candidate.item.url ?? null,
      contactPhones: candidate.contactPhones,
      interactionSource: candidate.outboundJob.source,
      interactionSourceId: candidate.outboundJob.id,
      outboundJobId: candidate.outboundJob.source === 'outbound_job' ? candidate.outboundJob.id : undefined,
      outboundMessageId: candidate.outboundJob.source === 'outbound_message' ? candidate.outboundJob.id : undefined,
      outboundProcessedAt: candidate.outboundJob.processed_at,
      outboundActorName: candidate.outboundJob.actor_name,
    },
  })
}

async function recordInteractionRunAudit(
  summary: MondayInteractionCheckSummary,
  options: {
    failedBoardIds: string[]
    groupFilter: string[]
  }
): Promise<void> {
  await recordIntegrationAuditEvent({
    action: MONDAY_INTERACTION_RUN_AUDIT_ACTION,
    status: summary.failures > 0 ? 'failure' : 'success',
    entityType: 'monday_interaction_run',
    entityId: summary.dateKey,
    metadata: {
      dateKey: summary.dateKey,
      dryRun: summary.dryRun,
      skippedReason: summary.skippedReason,
      scannedRoutes: summary.scannedRoutes,
      scannedGroups: summary.scannedGroups,
      matchedInteractions: summary.matchedInteractions,
      updatedItems: summary.updatedItems,
      alreadyCheckedItems: summary.alreadyCheckedItems,
      missingContacts: summary.missingContacts,
      missingItems: summary.missingItems,
      failures: summary.failures,
      failedBoardIds: options.failedBoardIds,
      groupFilter: options.groupFilter,
    },
  })
}

export async function provisionMondayInteractionSchedule(options: {
  boardId: string
  groupName: string
  groupPhone?: string | null
  now?: Date
  dryRun?: boolean
}): Promise<MondayInteractionScheduleProvisionSummary> {
  const boardId = options.boardId.trim()
  const groupName = options.groupName.trim()
  const groupPhone = options.groupPhone ? normalizePhoneIdentifier(options.groupPhone) || null : null
  const dryRun = options.dryRun ?? false
  const dateColumnId = readEnv('MONDAY_INTERACTION_DATE_COLUMN_ID') ?? DEFAULT_DATE_COLUMN_ID
  const groupPhoneColumnId = resolveGroupPhoneColumnId(boardId, getConfiguredGroupPhoneColumnId())
  const fetchColumnIds = groupPhoneColumnId ? [dateColumnId, groupPhoneColumnId] : [dateColumnId]
  const candidateDates = listRemainingInteractionDateKeys(options.now)
  const [groups, items] = await Promise.all([
    fetchMondayBoardGroups(boardId),
    fetchMondayBoardItems(boardId, fetchColumnIds),
  ])
  const targetGroup = findInteractionTargetGroup(groups)
  const plan = buildMondayInteractionProvisionPlan({
    groupName,
    items,
    candidateDates,
    dateColumnId,
    groupPhones: groupPhone ? [groupPhone] : undefined,
    phoneColumnId: groupPhoneColumnId,
  })
  const createdItems: MondayInteractionProvisionItem[] = []
  const failureReasons: string[] = []

  if (!targetGroup && plan.createDates.length > 0) {
    failureReasons.push('Nao encontrei nenhum grupo no quadro do Monday para criar os itens.')
  }

  for (const dateKey of plan.createDates) {
    if (dryRun || !targetGroup) {
      continue
    }

    try {
      createdItems.push(await createMondayInteractionItem({
        boardId,
        targetGroupId: targetGroup.id,
        itemName: groupName,
        dateColumnId,
        dateKey,
        groupPhone,
        groupPhoneColumnId,
      }))
    } catch (error) {
      failureReasons.push(error instanceof Error ? error.message : String(error))
    }
  }

  return {
    boardId,
    groupName,
    dryRun,
    dateColumnId,
    targetGroupId: targetGroup?.id ?? null,
    targetGroupTitle: targetGroup?.title ?? null,
    candidateDates: plan.candidateDates,
    createdItems,
    skippedItems: plan.skippedItems,
    failures: failureReasons.length,
    failureReasons,
  }
}

export async function removeMondayInteractionSchedule(options: {
  boardId: string
  groupName: string
  now?: Date
  dryRun?: boolean
}): Promise<MondayInteractionScheduleRemovalSummary> {
  const boardId = options.boardId.trim()
  const groupName = options.groupName.trim()
  const dryRun = options.dryRun ?? false
  const dateColumnId = readEnv('MONDAY_INTERACTION_DATE_COLUMN_ID') ?? DEFAULT_DATE_COLUMN_ID
  const candidateDates = listRemainingInteractionDateKeys(options.now)
  const items = await fetchMondayBoardItems(boardId, [dateColumnId])
  const plan = buildMondayInteractionRemovalPlan({
    groupName,
    items,
    candidateDates,
    dateColumnId,
  })
  const archivedItems: MondayInteractionRemovalItem[] = []
  const failureReasons: string[] = []

  for (const candidate of plan.archiveItems) {
    if (dryRun) {
      archivedItems.push({
        id: candidate.item.id,
        name: candidate.item.name,
        dateKey: candidate.dateKey,
        url: candidate.item.url ?? null,
      })
      continue
    }

    try {
      await archiveMondayInteractionItem(candidate.item.id)
      archivedItems.push({
        id: candidate.item.id,
        name: candidate.item.name,
        dateKey: candidate.dateKey,
        url: candidate.item.url ?? null,
      })
    } catch (error) {
      failureReasons.push(error instanceof Error ? error.message : String(error))
    }
  }

  return {
    boardId,
    groupName,
    dryRun,
    dateColumnId,
    candidateDates: plan.candidateDates,
    archivedItems,
    skippedItems: plan.skippedItems,
    failures: failureReasons.length,
    failureReasons,
  }
}

export async function processMondayInteractionChecks(options: MondayInteractionCheckOptions = {}): Promise<MondayInteractionCheckSummary> {
  const now = options.now ?? new Date()
  const dateKey = normalizeDateKey(options.dateKey) ?? toPlainDateKey(now)
  const dryRun = options.dryRun ?? readBooleanEnv('MONDAY_INTERACTION_CHECK_DRY_RUN')
  const enabled = isMondayInteractionChecksEnabled()

  if (!enabled && !options.force) {
    return {
      enabled,
      dryRun,
      dateKey,
      skippedReason: 'disabled',
      scannedRoutes: 0,
      scannedGroups: 0,
      matchedInteractions: 0,
      updatedItems: 0,
      alreadyCheckedItems: 0,
      missingContacts: 0,
      missingItems: 0,
      failures: 0,
    }
  }

  if (!options.force && isBeforeInteractionStartDate(dateKey, readEnv('MONDAY_INTERACTION_START_DATE'))) {
    return {
      enabled,
      dryRun,
      dateKey,
      skippedReason: 'before_start_date',
      scannedRoutes: 0,
      scannedGroups: 0,
      matchedInteractions: 0,
      updatedItems: 0,
      alreadyCheckedItems: 0,
      missingContacts: 0,
      missingItems: 0,
      failures: 0,
    }
  }

  if (!options.force && !isTouchDateKey(dateKey)) {
    return {
      enabled,
      dryRun,
      dateKey,
      skippedReason: 'not_touch_day',
      scannedRoutes: 0,
      scannedGroups: 0,
      matchedInteractions: 0,
      updatedItems: 0,
      alreadyCheckedItems: 0,
      missingContacts: 0,
      missingItems: 0,
      failures: 0,
    }
  }

  const statusColumnId = readEnv('MONDAY_INTERACTION_STATUS_COLUMN_ID') ?? DEFAULT_STATUS_COLUMN_ID
  const dateColumnId = readEnv('MONDAY_INTERACTION_DATE_COLUMN_ID') ?? DEFAULT_DATE_COLUMN_ID
  const groupPhoneColumnId = getConfiguredGroupPhoneColumnId()
  const phoneColumnIdForBoard = (boardId: string) => resolveGroupPhoneColumnId(boardId, groupPhoneColumnId)
  const doneStatusLabel = readEnv('MONDAY_INTERACTION_DONE_LABEL') ?? DEFAULT_DONE_STATUS_LABEL
  const groupFilter = options.groupFilter ?? readSemicolonListEnv('MONDAY_INTERACTION_GROUP_FILTER')
  const discoverBoardItems = isMondayInteractionBoardDiscoveryEnabled()
  const routes = await getConfiguredAndDynamicInteractionRoutes(
    groupFilter,
    { preserveEmptyRoutes: discoverBoardItems }
  )
  const boardIds = Array.from(new Set(routes.map((route) => route.boardId)))
  const failedBoardIds = new Set<string>()
  const [contacts, outboundJobs, checkedItemIds, squadIdByName, supportAccountIdBySlug, boardEntries] = await Promise.all([
    fetchGroupContacts(),
    fetchValidInteractionsForDate(dateKey, routes),
    fetchCheckedItemIds(dateKey),
    fetchSquadIdsByName(),
    fetchSupportAccountIdsBySlug(),
    Promise.all(
      boardIds.map(async (boardId) => {
        try {
          const boardPhoneColumnId = phoneColumnIdForBoard(boardId)
          const columnIds = boardPhoneColumnId
            ? [statusColumnId, dateColumnId, boardPhoneColumnId]
            : [statusColumnId, dateColumnId]
          return [
            boardId,
            await fetchMondayBoardItems(boardId, columnIds),
          ] as const
        } catch (error) {
          failedBoardIds.add(boardId)
          console.error('[monday-interaction-check] failed to fetch board items', {
            dateKey,
            boardId,
            reason: error instanceof Error ? error.message : String(error),
          })
          return [boardId, [] as MondayItem[]] as const
        }
      })
    ),
  ])
  const itemsByBoard = new Map<string, MondayItem[]>(boardEntries)
  const routesWithAvailableBoards = routes.filter((route) => !failedBoardIds.has(route.boardId))
  const plan = buildMondayInteractionCheckPlan({
    routes: routesWithAvailableBoards,
    contacts,
    outboundJobs,
    mondayItemsByBoardId: itemsByBoard,
    checkedItemIds,
    dateKey,
    dateColumnId,
    statusColumnId,
    doneStatusLabel,
    discoverBoardItems,
    groupFilter,
    squadIdByName,
    supportAccountIdBySlug,
    phoneColumnIdForBoard,
  })
  let updatedItems = 0
  let failures = failedBoardIds.size

  // Best-effort backfill of the stable WhatsApp group JID so future runs match
  // by id instead of fuzzy name. Never fails the run; skipped in dry-run.
  const backfillGroupJid = async (params: {
    boardId: string
    itemId: string
    groupName: string
    phone: string
  }): Promise<void> => {
    if (dryRun) {
      return
    }
    const backfillColumnId = phoneColumnIdForBoard(params.boardId)
    if (!backfillColumnId) {
      return
    }
    try {
      await changeMondaySimpleColumnValue({
        boardId: params.boardId,
        itemId: params.itemId,
        columnId: backfillColumnId,
        value: params.phone,
      })
    } catch (backfillError) {
      console.error('[monday-interaction-check] failed to backfill group JID', {
        dateKey,
        boardId: params.boardId,
        itemId: params.itemId,
        groupName: params.groupName,
        reason: backfillError instanceof Error ? backfillError.message : String(backfillError),
      })
    }
  }

  for (const candidate of plan.candidates) {
    try {
      if (dryRun) {
        continue
      }

      if (candidate.needsStatusUpdate) {
        await changeMondayItemStatus({
          boardId: candidate.route.boardId,
          itemId: candidate.item.id,
          statusColumnId,
          doneStatusLabel,
        })
        updatedItems += 1
      }

      if (candidate.backfillPhone) {
        await backfillGroupJid({
          boardId: candidate.route.boardId,
          itemId: candidate.item.id,
          groupName: candidate.groupName,
          phone: candidate.backfillPhone,
        })
      }

      await recordInteractionCheckAudit(
        candidate,
        dateKey,
        'success',
        candidate.needsStatusUpdate ? undefined : 'monday_item_already_done'
      )
    } catch (error) {
      failures += 1
      const reason = error instanceof Error ? error.message : String(error)
      console.error('[monday-interaction-check] failed to process item', {
        dateKey,
        boardId: candidate.route.boardId,
        itemId: candidate.item.id,
        groupName: candidate.groupName,
        needsStatusUpdate: candidate.needsStatusUpdate,
        reason,
      })
      await recordInteractionCheckAudit(candidate, dateKey, 'failure', reason)
    }
  }

  // Already-done, already-audited items whose JID column is still empty: write
  // the stable id so name matching becomes irrelevant on future runs.
  for (const backfill of plan.jidBackfills) {
    await backfillGroupJid({
      boardId: backfill.route.boardId,
      itemId: backfill.item.id,
      groupName: backfill.groupName,
      phone: backfill.phone,
    })
  }

  const scannedGroups = plan.scannedGroups
  const summary: MondayInteractionCheckSummary = {
    enabled,
    dryRun,
    dateKey,
    skippedReason: null,
    scannedRoutes: routesWithAvailableBoards.length,
    scannedGroups,
    matchedInteractions: plan.candidates.length,
    updatedItems,
    alreadyCheckedItems: checkedItemIds.size,
    missingContacts: plan.missingContacts.length,
    missingItems: plan.missingItems.length,
    failures,
  }

  if (!dryRun) {
    await recordInteractionRunAudit(summary, {
      failedBoardIds: Array.from(failedBoardIds),
      groupFilter,
    })
  }

  return summary
}

export const mondayInteractionCheckInternals = {
  MONDAY_INTERACTION_ROUTES,
  buildCoreKey,
  buildMondayInteractionRemovalPlan,
  buildMondayInteractionProvisionPlan,
  buildMondayInteractionCheckPlan,
  findMatchingItem,
  findMatchingItems,
  filterMondayInteractionRoutesByGroupFilter,
  mergeMondayInteractionRoutes,
  hasCompatibleMarket,
  isBeforeInteractionStartDate,
  isTouchDateKey,
  listRemainingInteractionDateKeys,
  namesMatch,
  normalizeDateKey,
  normalizePhoneIdentifier,
  normalizeText,
  toPlainDateKey,
}
