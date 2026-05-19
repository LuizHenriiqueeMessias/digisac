export const DEFAULT_SUPPORT_ACCOUNT_SLUG = 'elevax'
export const DEFAULT_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000001'
export const TIKTOK_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000002'
export const ADSCALE_SUPPORT_ACCOUNT_ID = '00000000-0000-0000-0000-000000000003'

export type ZapiAccountConfig = {
  slug: string
  name: string
  instanceId: string
  token: string
  clientToken: string | null
}

export type SupportAccountRelation =
  | {
      slug?: string | null
      name?: string | null
    }
  | Array<{
      slug?: string | null
      name?: string | null
    }>
  | null
  | undefined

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

export function getSupportAccountSlugFromRelation(
  relation: SupportAccountRelation
): string {
  const account = Array.isArray(relation) ? relation[0] : relation
  return normalizeSlug(account?.slug)
}

function getZapiAccountName(slug: string): string {
  if (slug === 'tiktok') return 'TikTok'
  if (slug === 'adscale') return 'ADSCALE'
  return 'Elevax'
}

export function getZapiAccountConfig(
  rawSlug: string | null | undefined = DEFAULT_SUPPORT_ACCOUNT_SLUG
): ZapiAccountConfig | null {
  const slug = normalizeSlug(rawSlug)

  const envPrefix = slug === DEFAULT_SUPPORT_ACCOUNT_SLUG
    ? 'ZAPI_ELEVAX'
    : `ZAPI_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`

  const instanceId = readEnv(
    `${envPrefix}_INSTANCE_ID`,
    slug === DEFAULT_SUPPORT_ACCOUNT_SLUG ? 'ZAPI_INSTANCE_ID' : undefined
  )
  const token = readEnv(
    `${envPrefix}_TOKEN`,
    slug === DEFAULT_SUPPORT_ACCOUNT_SLUG ? 'ZAPI_TOKEN' : undefined
  )
  const clientToken = readEnv(
    `${envPrefix}_CLIENT_TOKEN`,
    slug === DEFAULT_SUPPORT_ACCOUNT_SLUG ? 'ZAPI_CLIENT_TOKEN' : undefined
  )

  if (!instanceId || !token) {
    return null
  }

  return {
    slug,
    name: getZapiAccountName(slug),
    instanceId,
    token,
    clientToken,
  }
}

export function getZapiBaseUrl(config: ZapiAccountConfig): string {
  return `https://api.z-api.io/instances/${config.instanceId}/token/${config.token}`
}

export function getZapiHeaders(config: ZapiAccountConfig): Record<string, string> {
  return {
    ...(config.clientToken ? { 'Client-Token': config.clientToken } : {}),
    ...(config.token ? { 'z-api-token': config.token } : {}),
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
  if (status !== 401 && status !== 403) {
    return false
  }

  const searchableBody =
    typeof body === 'string'
      ? body
      : body && typeof body === 'object'
        ? JSON.stringify(body)
        : ''

  return /client-token/i.test(searchableBody) && /not allowed/i.test(searchableBody)
}

export async function fetchZapiWithClientTokenFallback(
  input: Parameters<typeof fetch>[0],
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const headers = normalizeHeaders(init.headers)
  let response = await fetchImpl(input, { ...init, headers })

  if (hasClientTokenHeader(headers) && (response.status === 401 || response.status === 403)) {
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
