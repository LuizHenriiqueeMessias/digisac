import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { getPeriodStart } from '@/lib/dashboard/queries'

type SupportAccountRelation =
  | { slug?: string | null; name?: string | null }
  | Array<{ slug?: string | null; name?: string | null }>
  | null
  | undefined

type ContactRelation =
  | { name?: string | null; phone?: string | null; support_account_id?: string | null }
  | Array<{ name?: string | null; phone?: string | null; support_account_id?: string | null }>
  | null
  | undefined

type SquadRelation =
  | { name?: string | null }
  | Array<{ name?: string | null }>
  | null
  | undefined

type SeparationConversationRow = {
  id: string
  status: string
  updated_at: string
  support_account_id: string | null
  contact?: ContactRelation
  squad?: SquadRelation
  support_account?: SupportAccountRelation
}

type SeparationMessageRow = {
  id: string
  conversation_id: string | null
  created_at: string
  support_account_id: string | null
  conversation?: Array<{
    id?: string | null
    support_account_id?: string | null
    contact?: ContactRelation
    squad?: SquadRelation
    support_account?: SupportAccountRelation
  }> | {
    id?: string | null
    support_account_id?: string | null
    contact?: ContactRelation
    squad?: SquadRelation
    support_account?: SupportAccountRelation
  } | null
}

export type SupportAccountSeparationSample = {
  id: string
  kind:
    | 'conversation_contact_account'
    | 'message_account'
    | 'support_account_name_mismatch'
    | 'tiktok_in_whatsapp'
  contactName: string
  contactPhone: string | null
  squadName: string
  supportAccountName: string
  updatedAt: string
}

export type SupportAccountSeparationSnapshot = {
  generatedAt: string
  openByAccount: Array<{ slug: string; name: string; count: number }>
  conversationContactAccountMismatches: number
  messageAccountMismatches: number
  namedAccountMismatches: number
  tiktokNamedInWhatsapp: number
  samples: SupportAccountSeparationSample[]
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

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function looksLikeTikTokName(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return /\btik\s*tok\b/.test(normalized) || normalized.includes('tiktok') || /\btts\b/.test(normalized) || /\bttk\b/.test(normalized)
}

function looksLikeAdscaleName(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return /\bad\s*scale\b/.test(normalized) || normalized.includes('adscale')
}

const NAMED_SUPPORT_ACCOUNT_RULES = [
  { slug: 'tiktok', matches: looksLikeTikTokName },
  { slug: 'adscale', matches: looksLikeAdscaleName },
] as const

function hasNamedAccountMismatch(
  accountSlug: string,
  contactName: string | null | undefined
): boolean {
  return NAMED_SUPPORT_ACCOUNT_RULES.some((rule) =>
    accountSlug !== rule.slug && rule.matches(contactName)
  )
}

function getAccountSlug(account: SupportAccountRelation): string {
  return cleanText(firstRelation(account)?.slug, 'sem-conta')
}

function getAccountName(account: SupportAccountRelation): string {
  return cleanText(firstRelation(account)?.name, 'Conta sem nome')
}

function getContact(contact: ContactRelation) {
  return firstRelation(contact)
}

function getSquadName(squad: SquadRelation): string {
  return cleanText(firstRelation(squad)?.name, 'Squad desconhecido')
}

function buildConversationSample(
  row: SeparationConversationRow,
  kind: SupportAccountSeparationSample['kind']
): SupportAccountSeparationSample {
  const contact = getContact(row.contact)

  return {
    id: row.id,
    kind,
    contactName: cleanText(contact?.name, 'Contato sem nome'),
    contactPhone: cleanText(contact?.phone, '') || null,
    squadName: getSquadName(row.squad),
    supportAccountName: getAccountName(row.support_account),
    updatedAt: row.updated_at,
  }
}

function buildMessageSample(
  row: SeparationMessageRow,
  kind: SupportAccountSeparationSample['kind']
): SupportAccountSeparationSample {
  const conversation = firstRelation(row.conversation)
  const contact = getContact(conversation?.contact)

  return {
    id: row.id,
    kind,
    contactName: cleanText(contact?.name, 'Contato sem nome'),
    contactPhone: cleanText(contact?.phone, '') || null,
    squadName: getSquadName(conversation?.squad),
    supportAccountName: getAccountName(conversation?.support_account),
    updatedAt: row.created_at,
  }
}

export async function getSupportAccountSeparationSnapshot(
  supabase: SupabaseClient,
  options: { period?: string; sampleLimit?: number } = {}
): Promise<SupportAccountSeparationSnapshot> {
  const periodStart = getPeriodStart(options.period ?? 'day')
  const sampleLimit = options.sampleLimit ?? 6

  const [conversationResult, messageResult] = await Promise.all([
    supabase
      .from('conversations')
      .select('id, status, updated_at, support_account_id, contact:contacts(name, phone, support_account_id), squad:squads(name), support_account:support_accounts(slug, name)')
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .limit(1200),
    supabase
      .from('messages')
      .select('id, conversation_id, created_at, support_account_id, conversation:conversations(id, support_account_id, contact:contacts(name, phone), squad:squads(name), support_account:support_accounts(slug, name))')
      .gte('created_at', periodStart)
      .order('created_at', { ascending: false })
      .limit(1500),
  ])

  if (conversationResult.error) {
    throw conversationResult.error
  }

  if (messageResult.error) {
    throw messageResult.error
  }

  const conversations = (conversationResult.data ?? []) as unknown as SeparationConversationRow[]
  const messages = (messageResult.data ?? []) as unknown as SeparationMessageRow[]
  const openByAccountMap = new Map<string, { slug: string; name: string; count: number }>()
  const samples: SupportAccountSeparationSample[] = []

  for (const row of conversations) {
    const slug = getAccountSlug(row.support_account)
    const current = openByAccountMap.get(slug) ?? {
      slug,
      name: getAccountName(row.support_account),
      count: 0,
    }
    current.count += 1
    openByAccountMap.set(slug, current)

    const contact = getContact(row.contact)
    if (contact?.support_account_id && row.support_account_id && contact.support_account_id !== row.support_account_id) {
      samples.push(buildConversationSample(row, 'conversation_contact_account'))
    }

    if (hasNamedAccountMismatch(slug, contact?.name)) {
      samples.push(buildConversationSample(row, 'support_account_name_mismatch'))
    }
  }

  for (const row of messages) {
    const conversation = firstRelation(row.conversation)
    if (row.support_account_id && conversation?.support_account_id && row.support_account_id !== conversation.support_account_id) {
      samples.push(buildMessageSample(row, 'message_account'))
    }
  }

  const conversationContactAccountMismatches = conversations.filter((row) => {
    const contact = getContact(row.contact)
    return Boolean(contact?.support_account_id && row.support_account_id && contact.support_account_id !== row.support_account_id)
  }).length
  const tiktokNamedInWhatsapp = conversations.filter((row) => {
    const contact = getContact(row.contact)
    return getAccountSlug(row.support_account) !== 'tiktok' && looksLikeTikTokName(contact?.name)
  }).length
  const namedAccountMismatches = conversations.filter((row) => {
    const contact = getContact(row.contact)
    return hasNamedAccountMismatch(getAccountSlug(row.support_account), contact?.name)
  }).length
  const messageAccountMismatches = messages.filter((row) => {
    const conversation = firstRelation(row.conversation)
    return Boolean(row.support_account_id && conversation?.support_account_id && row.support_account_id !== conversation.support_account_id)
  }).length

  return {
    generatedAt: new Date().toISOString(),
    openByAccount: Array.from(openByAccountMap.values()).sort((left, right) => right.count - left.count),
    conversationContactAccountMismatches,
    messageAccountMismatches,
    namedAccountMismatches,
    tiktokNamedInWhatsapp,
    samples: samples.slice(0, sampleLimit),
  }
}
