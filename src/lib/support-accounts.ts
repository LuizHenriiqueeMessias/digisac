import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_SLUG,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'

export type SupportAccountSlug = 'elevax' | 'tiktok' | 'adscale'

export type SupportAccountOption = {
  id: string
  slug: SupportAccountSlug
  name: string
  label: string
  description: string
}

export type SupportAccountAccessOption = SupportAccountOption & {
  accessLabel: string
  accessDescription: string
}

export const SUPPORT_ACCOUNT_STORAGE_KEY = 'digisac:selected-support-account-id'
export const SUPPORT_ACCOUNT_COOKIE_KEY = 'digisac-support-account-id'
const SUPPORT_ACCOUNT_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365

const SUPPORT_ACCOUNT_ACCESS_COPY: Record<
  SupportAccountSlug,
  { label: string; description: string }
> = {
  elevax: {
    label: 'Suporte Elevate',
    description: 'Operacao principal do atendimento',
  },
  tiktok: {
    label: 'Suporte TikTok',
    description: 'Fila dedicada ao numero TikTok',
  },
  adscale: {
    label: 'Suporte Adscale',
    description: 'Fila dedicada ao numero ADSCALE',
  },
}

export const SUPPORT_ACCOUNT_OPTIONS: SupportAccountOption[] = [
  {
    id: DEFAULT_SUPPORT_ACCOUNT_ID,
    slug: DEFAULT_SUPPORT_ACCOUNT_SLUG,
    name: 'Elevax',
    label: 'WhatsApp',
    description: 'Grupos e clientes da operacao normal',
  },
  {
    id: TIKTOK_SUPPORT_ACCOUNT_ID,
    slug: 'tiktok',
    name: 'TikTok',
    label: 'TikTok',
    description: 'Grupos e clientes da conta TikTok',
  },
  {
    id: ADSCALE_SUPPORT_ACCOUNT_ID,
    slug: 'adscale',
    name: 'ADSCALE',
    label: 'ADSCALE',
    description: 'Grupos e clientes da conta ADSCALE',
  },
]

export const SUPPORT_ACCOUNT_ACCESS_OPTIONS: SupportAccountAccessOption[] =
  SUPPORT_ACCOUNT_OPTIONS.map((account) => ({
    ...account,
    accessLabel: SUPPORT_ACCOUNT_ACCESS_COPY[account.slug].label,
    accessDescription: SUPPORT_ACCOUNT_ACCESS_COPY[account.slug].description,
  }))

export const SHARED_SUPPORT_GROUP_NAME_OR_FILTER =
  'name.ilike.%Todo Mundo%,name.ilike.%Grupo Next - Geral%'

export function normalizeSupportAccountSlug(value: string | null | undefined): SupportAccountSlug {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'tiktok') return 'tiktok'
  if (normalized === 'adscale') return 'adscale'
  return DEFAULT_SUPPORT_ACCOUNT_SLUG
}

export function getSupportAccountBySlug(
  value: string | null | undefined
): SupportAccountOption {
  const slug = normalizeSupportAccountSlug(value)
  return SUPPORT_ACCOUNT_OPTIONS.find((account) => account.slug === slug) ?? SUPPORT_ACCOUNT_OPTIONS[0]
}

export function getSupportAccountById(
  value: string | null | undefined
): SupportAccountOption {
  return SUPPORT_ACCOUNT_OPTIONS.find((account) => account.id === value) ?? SUPPORT_ACCOUNT_OPTIONS[0]
}

export function normalizeSupportAccountId(value: string | null | undefined): string {
  return getSupportAccountById(value).id
}

export function getSupportAccountAccessLabel(value: string | null | undefined): string {
  const account = getSupportAccountById(value)
  return SUPPORT_ACCOUNT_ACCESS_COPY[account.slug].label
}

export function getSupportAccountAccessDescription(value: string | null | undefined): string {
  const account = getSupportAccountById(value)
  return SUPPORT_ACCOUNT_ACCESS_COPY[account.slug].description
}

export function getStoredSupportAccountId(): string {
  if (typeof window === 'undefined') {
    return DEFAULT_SUPPORT_ACCOUNT_ID
  }

  try {
    const storedSupportAccountId = window.localStorage.getItem(SUPPORT_ACCOUNT_STORAGE_KEY)
    const cookieSupportAccountId = readSupportAccountCookie()
    return normalizeSupportAccountId(cookieSupportAccountId ?? storedSupportAccountId)
  } catch {
    return DEFAULT_SUPPORT_ACCOUNT_ID
  }
}

function readSupportAccountCookie(): string | null {
  if (typeof document === 'undefined') {
    return null
  }

  const prefix = `${SUPPORT_ACCOUNT_COOKIE_KEY}=`
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith(prefix))

  return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : null
}

export function persistSupportAccountPreference(value: string | null | undefined): string {
  const supportAccountId = normalizeSupportAccountId(value)

  if (typeof window === 'undefined') {
    return supportAccountId
  }

  try {
    window.localStorage.setItem(SUPPORT_ACCOUNT_STORAGE_KEY, supportAccountId)
  } catch {
    // Local storage can be blocked in private/restricted browsers; the in-memory state still works.
  }

  try {
    document.cookie = [
      `${SUPPORT_ACCOUNT_COOKIE_KEY}=${encodeURIComponent(supportAccountId)}`,
      'Path=/',
      `Max-Age=${SUPPORT_ACCOUNT_COOKIE_MAX_AGE_SECONDS}`,
      'SameSite=Lax',
    ].join('; ')
  } catch {
    // Cookie persistence is a server-rendering bridge; the client state above remains authoritative.
  }

  return supportAccountId
}

export function getSupportAccountQueryIds(value: string | null | undefined): string[] {
  return [normalizeSupportAccountId(value)]
}

export function getSupportAccountSharedLookupIds(value: string | null | undefined): string[] {
  const selectedId = normalizeSupportAccountId(value)
  return Array.from(new Set([
    selectedId,
    DEFAULT_SUPPORT_ACCOUNT_ID,
    TIKTOK_SUPPORT_ACCOUNT_ID,
    ADSCALE_SUPPORT_ACCOUNT_ID,
  ]))
}

export function looksLikeTikTokSupportName(value: string | null | undefined): boolean {
  const normalized = (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return (
    /\btik\s*tok\b/.test(normalized) ||
    normalized.includes('tiktok') ||
    /\bttk\b/.test(normalized) ||
    /\btts\b/.test(normalized)
  )
}

export function looksLikeAdscaleSupportName(value: string | null | undefined): boolean {
  const normalized = (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return /\bad\s*scale\b/.test(normalized) || normalized.includes('adscale')
}

export function looksLikeNormalMarketplaceName(value: string | null | undefined): boolean {
  const normalized = (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return (
    /\bmercado\s*livre\b/.test(normalized) ||
    /\bshopee\b/.test(normalized) ||
    /\bamazon\b/.test(normalized) ||
    /\bamz\b/.test(normalized) ||
    /\bmagalu\b/.test(normalized) ||
    /\bbeleza\s*na\s*web\b/.test(normalized)
  )
}

function normalizeSupportScopeName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function looksLikeFoxSupportSquadName(value: string | null | undefined): boolean {
  const normalized = normalizeSupportScopeName(value)
  return normalized === 'fox' || /\bfox\b/.test(normalized)
}

export function isSharedSupportGroupName(value: string | null | undefined): boolean {
  const normalized = normalizeSupportScopeName(value)
  const compact = normalized.replace(/[^a-z0-9]+/g, ' ').trim()
  return /\btodo mundo\b/.test(normalized) || /\bgrupo next geral\b/.test(compact)
}

export function isSquadAllowedForSelectedSupportAccount(
  squadName: string | null | undefined,
  selectedSupportAccountId: string | null | undefined
): boolean {
  const selectedId = normalizeSupportAccountId(selectedSupportAccountId)

  if (selectedId === TIKTOK_SUPPORT_ACCOUNT_ID) {
    return looksLikeTikTokSupportName(squadName) || looksLikeFoxSupportSquadName(squadName)
  }

  if (selectedId === ADSCALE_SUPPORT_ACCOUNT_ID) {
    return looksLikeAdscaleSupportName(squadName)
  }

  return (
    !looksLikeTikTokSupportName(squadName) &&
    !looksLikeFoxSupportSquadName(squadName) &&
    !looksLikeAdscaleSupportName(squadName)
  )
}

export function getSupportScopedSquads<T extends { name: string | null | undefined }>(
  squads: T[],
  selectedSupportAccountId: string | null | undefined
): T[] {
  return squads.filter((squad) =>
    isSquadAllowedForSelectedSupportAccount(squad.name, selectedSupportAccountId)
  )
}

export function isAllowedForSelectedSupportAccount(
  supportAccountId: string | null | undefined,
  contactName: string | null | undefined,
  selectedSupportAccountId: string | null | undefined
): boolean {
  const selectedId = normalizeSupportAccountId(selectedSupportAccountId)

  if (isSharedSupportGroupName(contactName)) {
    return true
  }

  if (supportAccountId !== selectedId) {
    return false
  }

  if (selectedId === TIKTOK_SUPPORT_ACCOUNT_ID) {
    return !looksLikeAdscaleSupportName(contactName)
  }

  if (selectedId === DEFAULT_SUPPORT_ACCOUNT_ID) {
    return (
      !looksLikeTikTokSupportName(contactName) &&
      !looksLikeFoxSupportSquadName(contactName) &&
      !looksLikeAdscaleSupportName(contactName)
    )
  }

  return true
}
