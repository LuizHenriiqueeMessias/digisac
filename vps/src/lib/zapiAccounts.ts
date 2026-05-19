import { supabaseAdmin } from './supabase.js'
import type { ZApiMessagePayload, ZApiStatusPayload } from '../types/zapi.js'

export const DEFAULT_SUPPORT_ACCOUNT_SLUG = 'elevax'
export const DEFAULT_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000001'
export const TIKTOK_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000002'
export const ADSCALE_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000003'

export type ZapiRuntimeAccount = {
  slug: string
  name: string
  instanceId: string
  token: string
  clientToken: string | null
  defaultSquadId: string | null
}

const supportAccountIdCache = new Map<string, string | null>()

function normalizeSlug(value: string | null | undefined): string {
  const normalized = value?.trim().toLowerCase()
  return normalized || DEFAULT_SUPPORT_ACCOUNT_SLUG
}

function sanitizeEnvValue(value: string | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null

  const quote = trimmed[0]
  const withoutWrappingQuotes =
    (quote === '"' || quote === "'") && trimmed[trimmed.length - 1] === quote
      ? trimmed.slice(1, -1)
      : trimmed
  const cleaned = withoutWrappingQuotes.replace(/\\r|\\n/g, '').trim()
  return cleaned || null
}

function readEnv(primaryName: string, fallbackName?: string): string | null {
  const primary = sanitizeEnvValue(process.env[primaryName])
  if (primary) return primary

  if (!fallbackName) return null

  return sanitizeEnvValue(process.env[fallbackName])
}

function looksLikeTikTokPayload(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload>
): boolean {
  const searchableText = [
    'chatName' in payload ? payload.chatName : null,
    'groupName' in payload ? payload.groupName : null,
    'senderName' in payload ? payload.senderName : null,
    'message' in payload ? payload.message : null,
    'body' in payload ? payload.body : null,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return (
    /\btik\s*tok\b/.test(searchableText) ||
    searchableText.includes('tiktok') ||
    /\bttk\b/.test(searchableText) ||
    /\btts\b/.test(searchableText)
  )
}

function looksLikeTikTokConversation(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload>
): boolean {
  const searchableText = [
    'chatName' in payload ? payload.chatName : null,
    'groupName' in payload ? payload.groupName : null,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return (
    /\btik\s*tok\b/.test(searchableText) ||
    searchableText.includes('tiktok') ||
    /\bttk\b/.test(searchableText) ||
    /\btts\b/.test(searchableText)
  )
}

function looksLikeSharedConversation(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload>
): boolean {
  const searchableText = [
    'chatName' in payload ? payload.chatName : null,
    'groupName' in payload ? payload.groupName : null,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const compactText = searchableText.replace(/[^a-z0-9]+/g, ' ').trim()

  return /\btodo mundo\b/.test(searchableText) || /\bgrupo next geral\b/.test(compactText)
}

function looksLikeAdscalePayload(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload>
): boolean {
  const searchableText = [
    'chatName' in payload ? payload.chatName : null,
    'groupName' in payload ? payload.groupName : null,
    'senderName' in payload ? payload.senderName : null,
    'message' in payload ? payload.message : null,
    'body' in payload ? payload.body : null,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return /\bad\s*scale\b/.test(searchableText) || searchableText.includes('adscale')
}

function looksLikeAdscaleConversation(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload>
): boolean {
  const searchableText = [
    'chatName' in payload ? payload.chatName : null,
    'groupName' in payload ? payload.groupName : null,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return /\bad\s*scale\b/.test(searchableText) || searchableText.includes('adscale')
}

function buildAccount(rawSlug: string, name: string, fallbackToLegacyEnv: boolean): ZapiRuntimeAccount | null {
  const slug = normalizeSlug(rawSlug)
  const envPrefix = slug === DEFAULT_SUPPORT_ACCOUNT_SLUG
    ? 'ZAPI_ELEVAX'
    : `ZAPI_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`

  const instanceId = readEnv(`${envPrefix}_INSTANCE_ID`, fallbackToLegacyEnv ? 'ZAPI_INSTANCE_ID' : undefined)
  const token = readEnv(`${envPrefix}_TOKEN`, fallbackToLegacyEnv ? 'ZAPI_TOKEN' : undefined)
  const clientToken = readEnv(`${envPrefix}_CLIENT_TOKEN`, fallbackToLegacyEnv ? 'ZAPI_CLIENT_TOKEN' : undefined)
  const defaultSquadId = readEnv(
    `DEFAULT_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_SQUAD_ID`,
    fallbackToLegacyEnv ? 'DEFAULT_SQUAD_ID' : undefined
  )

  if (!instanceId || !token) {
    return null
  }

  return {
    slug,
    name,
    instanceId,
    token,
    clientToken,
    defaultSquadId,
  }
}

export function getConfiguredZapiAccounts(): ZapiRuntimeAccount[] {
  return [
    buildAccount(DEFAULT_SUPPORT_ACCOUNT_SLUG, 'Elevax', true),
    buildAccount('tiktok', 'TikTok', false),
    buildAccount('adscale', 'ADSCALE', false),
  ].filter((account): account is ZapiRuntimeAccount => Boolean(account))
}

export function getZapiBaseUrl(account: ZapiRuntimeAccount): string {
  return `https://api.z-api.io/instances/${account.instanceId}/token/${account.token}`
}

export function getZapiHeaders(account: ZapiRuntimeAccount): Record<string, string> {
  return {
    ...(account.clientToken ? { 'Client-Token': account.clientToken } : {}),
    ...(account.token ? { 'z-api-token': account.token } : {}),
  }
}

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {}

  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const normalized: Record<string, string> = {}
    headers.forEach((value, key) => {
      normalized[key] = value
    })
    return normalized
  }

  if (Array.isArray(headers)) {
    return headers.reduce<Record<string, string>>((acc, [key, value]) => {
      acc[key] = value
      return acc
    }, {})
  }

  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key, String(value)])
  )
}

function hasClientTokenHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === 'client-token')
}

function removeClientTokenHeader(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== 'client-token')
  )
}

async function readResponseBodyForRetry(response: Response): Promise<unknown> {
  try {
    const responseForRead = typeof response.clone === 'function' ? response.clone() : response
    const rawBody = await responseForRead.text()
    try {
      return rawBody ? JSON.parse(rawBody) : null
    } catch {
      return rawBody
    }
  } catch {
    return null
  }
}

function looksLikeClientTokenForbidden(status: number, body: unknown): boolean {
  if (status !== 400 && status !== 401 && status !== 403) {
    return false
  }

  const searchableBody =
    typeof body === 'string'
      ? body
      : body && typeof body === 'object'
        ? JSON.stringify(body)
        : ''

  return /client-token/i.test(searchableBody) && /(not allowed|not configured)/i.test(searchableBody)
}

export async function fetchZapiWithClientTokenFallback(
  input: Parameters<typeof fetch>[0],
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const headers = normalizeHeaders(init.headers)
  let response = await fetchImpl(input, { ...init, headers })

  if (
    hasClientTokenHeader(headers) &&
    (response.status === 400 || response.status === 401 || response.status === 403)
  ) {
    const body = await readResponseBodyForRetry(response)
    if (looksLikeClientTokenForbidden(response.status, body)) {
      response = await fetchImpl(input, {
        ...init,
        headers: removeClientTokenHeader(headers),
      })
    }
  }

  return response
}

export function isKnownZapiToken(clientToken?: string, zapiToken?: string): boolean {
  return getConfiguredZapiAccounts().some((account) =>
    (clientToken && account.clientToken === clientToken) ||
    (zapiToken && account.token === zapiToken)
  )
}

export function resolveZapiAccountFromWebhook(
  payload: Partial<ZApiMessagePayload | ZApiStatusPayload> & { instanceId?: string },
  headers: { clientToken?: string; zapiToken?: string }
): ZapiRuntimeAccount | null {
  const accounts = getConfiguredZapiAccounts()
  const instanceId = payload.instanceId?.trim()
  const defaultAccount = accounts.find((account) => account.slug === DEFAULT_SUPPORT_ACCOUNT_SLUG) ?? null
  const tiktokAccount = accounts.find((account) => account.slug === 'tiktok') ?? null
  const adscaleAccount = accounts.find((account) => account.slug === 'adscale') ?? null

  if (defaultAccount && looksLikeSharedConversation(payload)) {
    return defaultAccount
  }

  const conversationScopedAccount =
    (adscaleAccount && looksLikeAdscaleConversation(payload) ? adscaleAccount : null) ??
    (tiktokAccount && looksLikeTikTokConversation(payload) ? tiktokAccount : null)

  if (conversationScopedAccount) {
    return conversationScopedAccount
  }

  if (headers.clientToken) {
    const accountByClientToken = accounts.find((account) => account.clientToken === headers.clientToken)
    if (accountByClientToken) return accountByClientToken
  }

  if (headers.zapiToken) {
    const accountByToken = accounts.find((account) => account.token === headers.zapiToken)
    if (accountByToken) return accountByToken
  }

  if (instanceId) {
    const accountByInstance = accounts.find((account) => account.instanceId === instanceId)
    if (accountByInstance) {
      if (accountByInstance.slug === DEFAULT_SUPPORT_ACCOUNT_SLUG) {
        if (tiktokAccount && looksLikeTikTokConversation(payload)) {
          return tiktokAccount
        }

        if (adscaleAccount && looksLikeAdscaleConversation(payload)) {
          return adscaleAccount
        }
      }

      return accountByInstance
    }
  }

  if (looksLikeTikTokPayload(payload)) {
    return tiktokAccount
  }

  if (looksLikeAdscalePayload(payload)) {
    return adscaleAccount
  }

  return accounts.length === 1 ? accounts[0] : null
}

export async function getSupportAccountId(slug: string): Promise<string | null> {
  const normalizedSlug = normalizeSlug(slug)

  if (supportAccountIdCache.has(normalizedSlug)) {
    return supportAccountIdCache.get(normalizedSlug) ?? null
  }

  const { data, error } = await supabaseAdmin
    .from('support_accounts')
    .select('id')
    .eq('slug', normalizedSlug)
    .maybeSingle()

  if (error) {
    if (/relation .*support_accounts/i.test(error.message ?? '')) {
      supportAccountIdCache.set(normalizedSlug, null)
      return null
    }

    throw error
  }

  const id = typeof data?.id === 'string' ? data.id : null
  supportAccountIdCache.set(normalizedSlug, id)
  return id
}
