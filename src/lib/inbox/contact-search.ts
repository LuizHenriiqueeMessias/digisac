import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { compactSearchValue, normalizeSearchValue } from '@/lib/inbox/conversation-search'
import {
  getSupportAccountSharedLookupIds,
  isAllowedForSelectedSupportAccount,
  normalizeSupportAccountId,
} from '@/lib/support-accounts'

const CONTACT_SEARCH_RESULT_LIMIT = 500
const COMPACT_SEARCH_HINTS = [
  'elevate',
  'ecom',
  'adscale',
  'tiktok',
  'mercado',
  'livre',
  'shopee',
  'amazon',
  'todo',
  'mundo',
  'next',
  'geral',
]

type ContactSearchClient = SupabaseClient<Database>

type ContactSearchRow = {
  id: string
  name: string | null
  phone: string | null
  support_account_id: string | null
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

function buildAccentLooseLikePattern(value: string): string | null {
  if (value.length < 3) {
    return null
  }

  let replacedVowel = false
  const pattern = Array.from(value)
    .map((character) => {
      const normalizedCharacter = character
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()

      if (/^[aeiou]$/.test(normalizedCharacter)) {
        replacedVowel = true
        return '_'
      }

      return escapeLikePattern(character)
    })
    .join('')

  return replacedVowel ? pattern : null
}

function buildCandidateLikePatterns(term: string): string[] {
  const patterns = new Set<string>([`%${escapeLikePattern(term)}%`])
  const accentLoosePattern = buildAccentLooseLikePattern(term)

  if (accentLoosePattern) {
    patterns.add(`%${accentLoosePattern}%`)
  }

  return Array.from(patterns)
}

function buildCandidateSearchTerms(search: string): string[] {
  const normalizedSearch = normalizeSearchValue(search)
  const compactSearch = compactSearchValue(search)
  const terms = new Set<string>()

  if (normalizedSearch) {
    terms.add(normalizedSearch)
  }

  if (compactSearch.length >= 3) {
    terms.add(compactSearch)
  }

  for (const token of normalizedSearch.split(/[^\p{L}\p{N}]+/gu)) {
    if (token.length >= 2) {
      terms.add(token)
    }
  }

  if (compactSearch.length >= 6 && !normalizedSearch.includes(' ')) {
    for (const hint of COMPACT_SEARCH_HINTS) {
      if (compactSearch.includes(hint)) {
        terms.add(hint)
      }
    }
  }

  return Array.from(terms).slice(0, 10)
}

function contactMatchesSearch(
  contact: ContactSearchRow,
  normalizedSearch: string,
  compactSearch: string
): boolean {
  const normalizedName = normalizeSearchValue(contact.name)
  const normalizedPhone = normalizeSearchValue(contact.phone)
  const compactName = compactSearchValue(contact.name)
  const compactPhone = compactSearchValue(contact.phone)

  return (
    normalizedName.includes(normalizedSearch) ||
    normalizedPhone.includes(normalizedSearch) ||
    (
      compactSearch.length >= 3 &&
      (
        compactName.includes(compactSearch) ||
        compactPhone.includes(compactSearch)
      )
    )
  )
}

async function fetchContactCandidates(
  supabase: ContactSearchClient,
  column: 'name' | 'phone',
  term: string,
  supportAccountIds: string[] | null
): Promise<ContactSearchRow[]> {
  const candidatesById = new Map<string, ContactSearchRow>()

  for (const pattern of buildCandidateLikePatterns(term)) {
    let query = supabase
      .from('contacts')
      .select('id, name, phone, support_account_id')

    if (supportAccountIds?.length === 1) {
      query = query.eq('support_account_id', supportAccountIds[0])
    } else if (supportAccountIds && supportAccountIds.length > 1) {
      query = query.in('support_account_id', supportAccountIds)
    }

    const { data, error } = await query
      .ilike(column, pattern)
      .limit(CONTACT_SEARCH_RESULT_LIMIT)

    if (error) {
      throw error
    }

    for (const contact of (data ?? []) as ContactSearchRow[]) {
      candidatesById.set(contact.id, contact)
    }
  }

  return Array.from(candidatesById.values())
}

function collectMatchingContactIds(
  candidates: Iterable<ContactSearchRow>,
  normalizedSearch: string,
  compactSearch: string,
  selectedSupportAccountId: string | null
): string[] {
  const matchedContactIds = new Set<string>()

  for (const contact of candidates) {
    if (
      selectedSupportAccountId &&
      !isAllowedForSelectedSupportAccount(
        contact.support_account_id,
        contact.name,
        selectedSupportAccountId
      )
    ) {
      continue
    }

    if (contactMatchesSearch(contact, normalizedSearch, compactSearch)) {
      matchedContactIds.add(contact.id)
    }
  }

  return Array.from(matchedContactIds)
}

export async function findMatchingContactIds(
  supabase: ContactSearchClient,
  search: string,
  supportAccountId?: string | null
): Promise<string[]> {
  const normalizedSearch = normalizeSearchValue(search)
  if (!normalizedSearch) {
    return []
  }

  const compactSearch = compactSearchValue(search)
  const selectedSupportAccountId = supportAccountId
    ? normalizeSupportAccountId(supportAccountId)
    : null
  const supportAccountIds = selectedSupportAccountId
    ? getSupportAccountSharedLookupIds(selectedSupportAccountId)
    : null
  const candidatesById = new Map<string, ContactSearchRow>()

  for (const term of buildCandidateSearchTerms(search)) {
    const [nameMatches, phoneMatches] = await Promise.all([
      fetchContactCandidates(supabase, 'name', term, supportAccountIds),
      fetchContactCandidates(supabase, 'phone', term, supportAccountIds),
    ])

    for (const contact of [...nameMatches, ...phoneMatches]) {
      candidatesById.set(contact.id, contact)
    }

    const matchedContactIds = collectMatchingContactIds(
      candidatesById.values(),
      normalizedSearch,
      compactSearch,
      selectedSupportAccountId
    )

    if (matchedContactIds.length > 0) {
      return matchedContactIds
    }
  }

  return []
}
