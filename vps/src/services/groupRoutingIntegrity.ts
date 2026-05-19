import { supabaseAdmin } from '../lib/supabase.js'
import { recordIntegrationAuditEvent } from './integrationAudit.js'

type Relation<T> = T | T[] | null | undefined

type SquadRelation = {
  id?: string | null
  name?: string | null
}

type SupportAccountRelation = {
  slug?: string | null
  name?: string | null
}

type ContactRelation = {
  id?: string | null
  name?: string | null
  phone?: string | null
  default_squad_id?: string | null
  support_account_id?: string | null
}

type ConversationRow = {
  id: string
  updated_at: string
  support_account_id: string | null
  contact?: Relation<ContactRelation>
  squad?: Relation<SquadRelation>
  support_account?: Relation<SupportAccountRelation>
}

type GroupLinkRow = {
  contact_id: string | null
  squad?: Relation<SquadRelation>
}

type SquadRow = {
  id: string
  name: string | null
}

type SquadMemberRow = {
  squad_id: string | null
  role: string | null
  profiles?: Relation<{
    role?: string | null
    full_name?: string | null
  }>
}

export type GroupRoutingFindingKind =
  | 'group_without_squad'
  | 'shopee_outside_jaguar'
  | 'tiktok_outside_fox'
  | 'adscale_outside_adscale'
  | 'meli_inside_shopee_or_fox'
  | 'squad_without_supervisor'

export type GroupRoutingFinding = {
  kind: GroupRoutingFindingKind
  contactName: string
  contactPhone: string | null
  squadName: string
  supportAccountName: string
  detail: string
  updatedAt: string
}

export type GroupRoutingIntegritySummary = {
  checkedAt: string
  checkedGroups: number
  checkedSquads: number
  issueCount: number
  groupWithoutSquad: number
  shopeeOutsideJaguar: number
  tiktokOutsideFox: number
  adscaleOutsideAdscale: number
  meliInsideShopeeOrFox: number
  squadWithoutSupervisor: number
  samples: GroupRoutingFinding[]
}

function firstRelation<T>(value: Relation<T>): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function cleanText(value: string | null | undefined, fallback: string): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  return text || fallback
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function isGroupPhone(value: string | null | undefined): boolean {
  const phone = (value ?? '').trim()
  return phone.endsWith('-group') || phone.endsWith('@g.us')
}

function looksLikeShopee(value: string | null | undefined): boolean {
  return /\bshopee\b/.test(normalizeText(value))
}

function looksLikeTikTok(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return /\btik\s*tok\b/.test(normalized) || normalized.includes('tiktok') || /\btts\b/.test(normalized) || /\bttk\b/.test(normalized)
}

function looksLikeAdscale(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return /\bad\s*scale\b/.test(normalized) || normalized.includes('adscale')
}

function looksLikeSharedGeneralGroup(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  const compact = normalized.replace(/[^a-z0-9]+/g, ' ').trim()
  return /\btodo mundo\b/.test(normalized) || /\bgrupo next geral\b/.test(compact)
}

function looksLikeInternalRoutingGroup(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  const compact = normalized.replace(/[^a-z0-9]+/g, ' ').trim()

  if (!compact) {
    return true
  }

  if (/^(black panther|sphynx|monkey|crow|jaguar|fox)( elevate)?$/.test(compact)) {
    return true
  }

  return (
    normalized.includes('onboarding') ||
    normalized.includes('vendedores marketplace') ||
    normalized.includes('mercado livre acelera') ||
    normalized.includes('embaixadores') ||
    normalized.includes('executiva') ||
    normalized.includes('gerente shopee') ||
    normalized.includes('boas praticas') ||
    normalized.includes('ads em marketplaces') ||
    normalized.includes('criadoras') ||
    normalized.includes('creators') ||
    normalized.includes('conteudos relevantes') ||
    normalized.includes('incubacao') ||
    normalized.includes('reta final') ||
    normalized === 'rafa maceno' ||
    normalized === 'avantia'
  )
}

function shouldSkipRoutingAuditGroup(value: string | null | undefined): boolean {
  return looksLikeSharedGeneralGroup(value) || looksLikeInternalRoutingGroup(value)
}

function looksLikeUnassignedSquad(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return !normalized || normalized.includes('sem squad') || normalized.includes('triagem')
}

function looksLikeMeli(value: string | null | undefined): boolean {
  const normalized = normalizeText(value)
  return /\bmercado\s*livre\b/.test(normalized) || /\bmeli\b/.test(normalized) || /\bml\b/.test(normalized)
}

function looksLikeSquad(value: string | null | undefined, expected: string): boolean {
  return normalizeText(value).split(/\s+/).includes(expected)
}

function hasSquadName(squadNames: Set<string>, expected: string): boolean {
  return Array.from(squadNames).some((squadName) => looksLikeSquad(squadName, expected))
}

function hasAdscaleSquadName(squadNames: Set<string>): boolean {
  return Array.from(squadNames).some((squadName) => looksLikeAdscale(squadName))
}

function getEffectiveSquadNames(params: {
  row: ConversationRow
  linkedSquadsByContactId: Map<string, Set<string>>
  squadNameById: Map<string, string>
}): Set<string> {
  const contact = getContact(params.row)
  const conversationSquad = getSquad(params.row)
  const squadNames = new Set<string>()
  const addSquadName = (squadName: string | null | undefined) => {
    const cleaned = cleanText(squadName, '')
    if (!cleaned || looksLikeUnassignedSquad(cleaned)) {
      return
    }

    squadNames.add(cleaned)
  }

  addSquadName(conversationSquad?.name)

  if (contact?.default_squad_id) {
    addSquadName(params.squadNameById.get(contact.default_squad_id))
  }

  if (contact?.id) {
    for (const linkedSquadName of params.linkedSquadsByContactId.get(contact.id) ?? []) {
      addSquadName(linkedSquadName)
    }
  }

  return squadNames
}

function getContact(row: ConversationRow): ContactRelation | null {
  return firstRelation(row.contact)
}

function getSquad(row: ConversationRow): SquadRelation | null {
  return firstRelation(row.squad)
}

function getSupportAccount(row: ConversationRow): SupportAccountRelation | null {
  return firstRelation(row.support_account)
}

function makeFinding(
  row: ConversationRow,
  kind: GroupRoutingFindingKind,
  detail: string
): GroupRoutingFinding {
  const contact = getContact(row)
  const squad = getSquad(row)
  const supportAccount = getSupportAccount(row)

  return {
    kind,
    contactName: cleanText(contact?.name, 'Grupo sem nome'),
    contactPhone: cleanText(contact?.phone, '') || null,
    squadName: cleanText(squad?.name, 'Sem squad'),
    supportAccountName: cleanText(supportAccount?.name, 'Conta sem nome'),
    detail,
    updatedAt: row.updated_at,
  }
}

function countByKind(
  findings: GroupRoutingFinding[],
  kind: GroupRoutingFindingKind
): number {
  return findings.filter((finding) => finding.kind === kind).length
}

function hasSquadSupervisor(
  squadId: string,
  members: SquadMemberRow[]
): boolean {
  return members.some((member) => {
    if (member.squad_id !== squadId) {
      return false
    }

    const profile = firstRelation(member.profiles)
    const memberRole = normalizeText(member.role)
    const profileRole = normalizeText(profile?.role)
    return (
      memberRole === 'leader' ||
      profileRole === 'admin' ||
      profileRole === 'leader' ||
      profileRole === 'supervisor'
    )
  })
}

function buildGroupRoutingIntegritySummary(params: {
  conversations: ConversationRow[]
  links: GroupLinkRow[]
  squads: SquadRow[]
  members: SquadMemberRow[]
  now?: Date
  sampleLimit?: number
}): GroupRoutingIntegritySummary {
  const now = params.now ?? new Date()
  const sampleLimit = params.sampleLimit ?? 8
  const linkedSquadsByContactId = new Map<string, Set<string>>()
  const squadNameById = new Map(
    params.squads.map((squad) => [squad.id, cleanText(squad.name, '')])
  )
  const activeSquadIds = new Set<string>()
  const findings: GroupRoutingFinding[] = []

  for (const link of params.links) {
    if (!link.contact_id) {
      continue
    }

    const squad = firstRelation(link.squad)
    const squadName = cleanText(squad?.name, '')
    const current = linkedSquadsByContactId.get(link.contact_id) ?? new Set<string>()
    if (squadName && !looksLikeUnassignedSquad(squadName)) {
      current.add(squadName)
    }
    linkedSquadsByContactId.set(link.contact_id, current)

    if (squad?.id && !looksLikeUnassignedSquad(squadName)) {
      activeSquadIds.add(squad.id)
    }
  }

  for (const row of params.conversations) {
    const contact = getContact(row)
    const squad = getSquad(row)
    const supportAccount = getSupportAccount(row)
    const contactName = contact?.name ?? ''
    const squadName = squad?.name ?? ''
    const accountSlug = normalizeText(supportAccount?.slug)
    const effectiveSquadNames = getEffectiveSquadNames({
      row,
      linkedSquadsByContactId,
      squadNameById,
    })

    if (squad?.id && !looksLikeUnassignedSquad(squadName)) {
      activeSquadIds.add(squad.id)
    }

    if (contact?.default_squad_id) {
      const defaultSquadName = squadNameById.get(contact.default_squad_id)
      if (!looksLikeUnassignedSquad(defaultSquadName)) {
        activeSquadIds.add(contact.default_squad_id)
      }
    }

    if (!isGroupPhone(contact?.phone)) {
      continue
    }

    if (shouldSkipRoutingAuditGroup(contactName)) {
      continue
    }

    if (effectiveSquadNames.size === 0) {
      findings.push(makeFinding(
        row,
        'group_without_squad',
        'Grupo sem squad operacional efetivo.'
      ))
    }

    if (looksLikeShopee(contactName) && !hasSquadName(effectiveSquadNames, 'jaguar')) {
      findings.push(makeFinding(
        row,
        'shopee_outside_jaguar',
        'Grupo Shopee fora do squad Jaguar.'
      ))
    }

    if ((accountSlug === 'tiktok' || looksLikeTikTok(contactName)) && !hasSquadName(effectiveSquadNames, 'fox')) {
      findings.push(makeFinding(
        row,
        'tiktok_outside_fox',
        'Grupo TikTok fora do squad Fox.'
      ))
    }

    if ((accountSlug === 'adscale' || looksLikeAdscale(contactName)) && !hasAdscaleSquadName(effectiveSquadNames)) {
      findings.push(makeFinding(
        row,
        'adscale_outside_adscale',
        'Grupo ADSCALE fora do squad ADSCALE.'
      ))
    }

    if (
      looksLikeMeli(contactName) &&
      accountSlug !== 'tiktok' &&
      !looksLikeTikTok(contactName) &&
      (hasSquadName(effectiveSquadNames, 'jaguar') || hasSquadName(effectiveSquadNames, 'fox'))
    ) {
      findings.push(makeFinding(
        row,
        'meli_inside_shopee_or_fox',
        'Grupo Mercado Livre/Meli em squad reservado para Shopee ou TikTok.'
      ))
    }
  }

  for (const squad of params.squads) {
    if (!activeSquadIds.has(squad.id)) {
      continue
    }

    if (hasSquadSupervisor(squad.id, params.members)) {
      continue
    }

    findings.push({
      kind: 'squad_without_supervisor',
      contactName: 'Squad sem supervisor',
      contactPhone: null,
      squadName: cleanText(squad.name, 'Squad sem nome'),
      supportAccountName: 'Estrutura interna',
      detail: 'Squad ativo sem membro lider/supervisor/admin vinculado.',
      updatedAt: now.toISOString(),
    })
  }

  const uniqueFindings = Array.from(
    new Map(
      findings.map((finding) => [
        `${finding.kind}:${finding.contactPhone ?? finding.squadName}:${finding.squadName}`,
        finding,
      ])
    ).values()
  )

  return {
    checkedAt: now.toISOString(),
    checkedGroups: params.conversations.filter((row) => isGroupPhone(getContact(row)?.phone)).length,
    checkedSquads: activeSquadIds.size,
    issueCount: uniqueFindings.length,
    groupWithoutSquad: countByKind(uniqueFindings, 'group_without_squad'),
    shopeeOutsideJaguar: countByKind(uniqueFindings, 'shopee_outside_jaguar'),
    tiktokOutsideFox: countByKind(uniqueFindings, 'tiktok_outside_fox'),
    adscaleOutsideAdscale: countByKind(uniqueFindings, 'adscale_outside_adscale'),
    meliInsideShopeeOrFox: countByKind(uniqueFindings, 'meli_inside_shopee_or_fox'),
    squadWithoutSupervisor: countByKind(uniqueFindings, 'squad_without_supervisor'),
    samples: uniqueFindings.slice(0, sampleLimit),
  }
}

export async function collectGroupRoutingIntegritySummary(
  now = new Date()
): Promise<GroupRoutingIntegritySummary> {
  const [conversationResult, linkResult, squadResult, memberResult] = await Promise.all([
    supabaseAdmin
      .from('conversations')
      .select('id, updated_at, support_account_id, contact:contacts(id, name, phone, default_squad_id, support_account_id), squad:squads(id, name), support_account:support_accounts(slug, name)')
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .limit(1800),
    supabaseAdmin
      .from('group_squad_links')
      .select('contact_id, squad:squads(id, name)')
      .limit(3000),
    supabaseAdmin
      .from('squads')
      .select('id, name')
      .limit(300),
    supabaseAdmin
      .from('squad_members')
      .select('squad_id, role, profiles!squad_members_profile_fkey(role, full_name)')
      .limit(3000),
  ])

  if (conversationResult.error) throw conversationResult.error
  if (linkResult.error) throw linkResult.error
  if (squadResult.error) throw squadResult.error
  if (memberResult.error) throw memberResult.error

  return buildGroupRoutingIntegritySummary({
    conversations: (conversationResult.data ?? []) as unknown as ConversationRow[],
    links: (linkResult.data ?? []) as unknown as GroupLinkRow[],
    squads: (squadResult.data ?? []) as unknown as SquadRow[],
    members: (memberResult.data ?? []) as unknown as SquadMemberRow[],
    now,
  })
}

export async function processGroupRoutingIntegrityAudit(
  now = new Date()
): Promise<GroupRoutingIntegritySummary> {
  const summary = await collectGroupRoutingIntegritySummary(now)

  await recordIntegrationAuditEvent({
    action: 'integration.routing_integrity.audit',
    status: summary.issueCount > 0 ? 'failure' : 'success',
    entityType: 'group_routing_integrity',
    entityId: 'daily',
    metadata: {
      checkedAt: summary.checkedAt,
      checkedGroups: summary.checkedGroups,
      checkedSquads: summary.checkedSquads,
      issueCount: summary.issueCount,
      groupWithoutSquad: summary.groupWithoutSquad,
      shopeeOutsideJaguar: summary.shopeeOutsideJaguar,
      tiktokOutsideFox: summary.tiktokOutsideFox,
      adscaleOutsideAdscale: summary.adscaleOutsideAdscale,
      meliInsideShopeeOrFox: summary.meliInsideShopeeOrFox,
      squadWithoutSupervisor: summary.squadWithoutSupervisor,
      samples: summary.samples,
    },
  })

  return summary
}

export const groupRoutingIntegrityInternals = {
  buildGroupRoutingIntegritySummary,
  getEffectiveSquadNames,
  shouldSkipRoutingAuditGroup,
  looksLikeUnassignedSquad,
}
