import { getGroupDisplayName, isGroupPhone, isOpaqueGroupIdentifier, normalizeGroupPhone } from '@/lib/group-utils'
import {
  DEFAULT_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
  getZapiBaseUrl,
  getZapiHeaders,
  type ZapiAccountConfig,
} from '@/lib/zapi/accounts'
import { isSharedSupportGroupName } from '@/lib/support-accounts'

export type ZapiGroupCatalogItem = {
  phone?: string | null
  name?: string | null
  isGroup?: boolean | null
}

export type GroupCatalogEntry = {
  phone: string
  name: string | null
  support_account_id?: string
}

type ExistingGroupCatalogRow = {
  phone: string
  name: string | null
}

export type GroupCatalogSyncClient = {
  from: (table: 'contacts') => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => {
        eq: (column: string, value: string) => PromiseLike<{
          data: ExistingGroupCatalogRow[] | null
          error: { message?: string } | null
        }>
      }
    }
    upsert: (
      rows: GroupCatalogEntry[],
      options: { onConflict: string; ignoreDuplicates: boolean }
    ) => PromiseLike<{ error: { message?: string } | null }>
  }
}

export type GroupCatalogSyncOptions = {
  supportAccountId?: string
  supportAccountSlug?: string
}

const GENERIC_GROUP_LABEL = 'grupo'
const ZAPI_GROUP_PAGE_LIMIT = 120
const DATABASE_BATCH_SIZE = 200
const AUTO_SYNC_TTL_MS = 5 * 60 * 1000
const recentGroupCatalogSyncAtByAccount = new Map<string, number>()
const inFlightGroupCatalogSyncByAccount = new Map<string, Promise<void>>()

function resolveGroupCatalogAccount(
  options: GroupCatalogSyncOptions = {}
): { account: ZapiAccountConfig; supportAccountId: string } | null {
  const account = getZapiAccountConfig(options.supportAccountSlug ?? DEFAULT_SUPPORT_ACCOUNT_SLUG)

  if (!account) {
    return null
  }

  return {
    account,
    supportAccountId: options.supportAccountId ?? DEFAULT_SUPPORT_ACCOUNT_ID,
  }
}

function getHeaders(account: ZapiAccountConfig): Record<string, string> {
  return {
    ...getZapiHeaders(account),
    ...(account.token ? { 'z-api-token': account.token } : {}),
  }
}

function chunk<T>(values: T[], size: number): T[][] {
  const batches: T[][] = []

  for (let index = 0; index < values.length; index += size) {
    batches.push(values.slice(index, index + size))
  }

  return batches
}

function hasSemanticGroupName(name: string | null | undefined, phone: string): boolean {
  const trimmed = name?.trim()
  if (!trimmed) return false
  if (trimmed.toLowerCase() === GENERIC_GROUP_LABEL) return false
  return !isOpaqueGroupIdentifier(trimmed, phone)
}

export function normalizeZapiGroupCatalogItem(
  item: ZapiGroupCatalogItem
): GroupCatalogEntry | null {
  const phone = normalizeGroupPhone(item.phone)

  if (!isGroupPhone(phone)) {
    return null
  }

  return {
    phone,
    name: item.name?.trim() ?? null,
  }
}

export function buildGroupCatalogUpsert(
  existingName: string | null | undefined,
  incomingName: string | null | undefined,
  phone: string
): GroupCatalogEntry | null {
  const currentName = existingName?.trim() ?? null

  if (hasSemanticGroupName(currentName, phone)) {
    return null
  }

  const resolvedName = hasSemanticGroupName(incomingName, phone)
    ? getGroupDisplayName(incomingName, phone)
    : getGroupDisplayName(currentName, phone)

  if (resolvedName === currentName) {
    return null
  }

  return {
    phone,
    name: resolvedName,
  }
}

export async function fetchAllGroupsFromZapi(
  fetchImpl: typeof fetch = fetch,
  options: GroupCatalogSyncOptions = {}
): Promise<GroupCatalogEntry[]> {
  const resolvedAccount = resolveGroupCatalogAccount(options)
  if (!resolvedAccount) {
    return []
  }

  const zapiBaseUrl = getZapiBaseUrl(resolvedAccount.account)
  const groupsByPhone = new Map<string, GroupCatalogEntry>()

  for (let page = 1; page <= ZAPI_GROUP_PAGE_LIMIT; page += 1) {
    const response = await fetchZapiWithClientTokenFallback(`${zapiBaseUrl}/groups?page=${page}`, {
      headers: getHeaders(resolvedAccount.account),
      cache: 'no-store',
    }, fetchImpl)

    if (!response.ok) {
      throw new Error(`Falha ao consultar grupos na Z-API (pagina ${page}).`)
    }

    const json = await response.json() as ZapiGroupCatalogItem[]
    const rows = Array.isArray(json) ? json : []

    if (rows.length === 0) {
      break
    }

    let insertedOnPage = 0

    for (const row of rows) {
      const normalized = normalizeZapiGroupCatalogItem(row)
      if (!normalized || groupsByPhone.has(normalized.phone)) continue

      groupsByPhone.set(normalized.phone, normalized)
      insertedOnPage += 1
    }

    if (insertedOnPage === 0) {
      break
    }
  }

  return Array.from(groupsByPhone.values())
}

export async function syncGroupCatalogFromZapi(
  admin: GroupCatalogSyncClient,
  fetchImpl: typeof fetch = fetch,
  options: GroupCatalogSyncOptions = {}
): Promise<{
  totalFromZapi: number
  insertedCount: number
  updatedCount: number
  skippedCount: number
}> {
  const resolvedAccount = resolveGroupCatalogAccount(options)
  if (!resolvedAccount) {
    return {
      totalFromZapi: 0,
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
    }
  }

  const zapiGroups = await fetchAllGroupsFromZapi(fetchImpl, options)
  if (zapiGroups.length === 0) {
    return {
      totalFromZapi: 0,
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
    }
  }

  const existingByPhone = new Map<string, ExistingGroupCatalogRow>()

  for (const phoneBatch of chunk(
    zapiGroups.map((group) => group.phone),
    DATABASE_BATCH_SIZE
  )) {
    const { data, error } = await admin
      .from('contacts')
      .select('phone, name')
      .in('phone', phoneBatch)
      .eq('support_account_id', resolvedAccount.supportAccountId)

    if (error) {
      throw new Error(error.message)
    }

    for (const row of data ?? []) {
      existingByPhone.set(row.phone, row)
    }
  }

  const rowsToUpsert: GroupCatalogEntry[] = []
  let insertedCount = 0
  let updatedCount = 0
  let skippedCount = 0

  for (const group of zapiGroups) {
    const existing = existingByPhone.get(group.phone)
    const upsertRow = buildGroupCatalogUpsert(existing?.name ?? null, group.name, group.phone)
    const targetSupportAccountId = isSharedSupportGroupName(group.name)
      ? DEFAULT_SUPPORT_ACCOUNT_ID
      : resolvedAccount.supportAccountId

    if (!existing && !upsertRow) {
      rowsToUpsert.push({
        phone: group.phone,
        name: group.name,
        support_account_id: targetSupportAccountId,
      })
      insertedCount += 1
      continue
    }

    if (!upsertRow) {
      skippedCount += 1
      continue
    }

    rowsToUpsert.push({
      ...upsertRow,
      support_account_id: targetSupportAccountId,
    })

    if (existing) {
      updatedCount += 1
    } else {
      insertedCount += 1
    }
  }

  for (const upsertBatch of chunk(rowsToUpsert, DATABASE_BATCH_SIZE)) {
    const { error } = await admin
      .from('contacts')
      .upsert(upsertBatch, { onConflict: 'support_account_id,phone', ignoreDuplicates: false })

    if (error) {
      throw new Error(error.message)
    }
  }

  return {
    totalFromZapi: zapiGroups.length,
    insertedCount,
    updatedCount,
    skippedCount,
  }
}

export async function ensureRecentGroupCatalogSync(
  admin: GroupCatalogSyncClient,
  ttlMs = AUTO_SYNC_TTL_MS,
  options: GroupCatalogSyncOptions = {}
): Promise<void> {
  const now = Date.now()
  const accountKey = options.supportAccountId ?? options.supportAccountSlug ?? DEFAULT_SUPPORT_ACCOUNT_ID
  const recentGroupCatalogSyncAt = recentGroupCatalogSyncAtByAccount.get(accountKey) ?? 0

  if (now - recentGroupCatalogSyncAt < ttlMs) {
    return
  }

  const inFlightGroupCatalogSync = inFlightGroupCatalogSyncByAccount.get(accountKey)
  if (inFlightGroupCatalogSync) {
    return inFlightGroupCatalogSync
  }

  const nextSync = (async () => {
    try {
      await syncGroupCatalogFromZapi(admin, fetch, options)
      recentGroupCatalogSyncAtByAccount.set(accountKey, Date.now())
    } finally {
      inFlightGroupCatalogSyncByAccount.delete(accountKey)
    }
  })()

  inFlightGroupCatalogSyncByAccount.set(accountKey, nextSync)

  return nextSync
}
