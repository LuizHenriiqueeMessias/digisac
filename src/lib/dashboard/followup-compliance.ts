import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  dedupeGroups,
  getGroupDisplayName,
  isGroupPhone,
  normalizeGroupPhone,
} from '@/lib/group-utils'

const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'
const FOLLOWUP_START_DATE = '2026-05-04'
const TOUCH_CUTOFF_HOUR = 18
const TOUCH_ENTRY_GRACE_HOUR = 12
const DETAIL_TOUCH_DATE_LIMIT = 12
const TOUCH_WEEKDAYS = new Set([1, 3, 5])
const WEEKDAY_LABELS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'] as const

type RawContactRow = {
  id: string
  name: string | null
  phone: string
  created_at: string
  default_squad_id: string | null
  support_account_id: string | null
}

type RawSquadMemberRow = {
  squad_id: string
  user_id: string
  profiles?: { full_name?: string | null } | Array<{ full_name?: string | null }> | null
}

type RawAuditEventRow = {
  action: string
  conversation_id: string | null
  created_at: string
  metadata: unknown
}

type RawConversationLookupRow = {
  id: string
  contact_id: string
}

type RawOutboundJobRow = {
  contact_phone: string
  squad_id: string | null
  actor_user_id: string | null
  actor_name: string | null
  processed_at: string | null
  status: string
  message_payload?: {
    sender_name?: string | null
  } | null
}

type RawDashboardQueryResult<T> = {
  data: T[] | null
  error: unknown
}

type RawDashboardQuery<T> = PromiseLike<RawDashboardQueryResult<T>> & {
  eq(column: string, value: unknown): RawDashboardQuery<T>
  gte(column: string, value: unknown): RawDashboardQuery<T>
  in(column: string, values: readonly unknown[]): RawDashboardQuery<T>
  or(filters: string): RawDashboardQuery<T>
  order(column: string, options?: { ascending?: boolean }): RawDashboardQuery<T>
}

type RawDashboardSelect<T> = {
  select(columns: string): RawDashboardQuery<T>
}

type RawDashboardClient = {
  from(table: 'contacts'): RawDashboardSelect<RawContactRow>
  from(table: 'audit_events'): RawDashboardSelect<RawAuditEventRow>
  from(table: 'outbound_message_jobs'): RawDashboardSelect<RawOutboundJobRow>
}
type SquadOption = {
  id: string
  name: string
}

type CanonicalGroupRow = RawContactRow & {
  relatedContactIds: string[]
}

type AssignmentEvent = {
  createdAt: string
  contactId: string
  fromSquadId: string | null
  toSquadId: string | null
}

type AssignmentInterval = {
  squadId: string
  startAt: string
  endAt: string | null
}

type TouchSuccess = {
  actorLabel: string
  processedAt: string
  processedTimeLabel: string
}

export type FollowupCellStatus = 'success' | 'missed' | 'na' | 'pending'

export type SquadFollowupCell = {
  dateKey: string
  label: string
  status: FollowupCellStatus
  actorLabel: string | null
  processedTimeLabel: string | null
}

export type SquadFollowupGroupRow = {
  contactId: string
  groupName: string
  groupPhone: string
  isCurrent: boolean
  expectedCount: number
  successCount: number
  missedCount: number
  successRate: number | null
  cells: SquadFollowupCell[]
}

export type SquadFollowupSummary = {
  squadId: string
  squadName: string
  trackedGroups: number
  currentGroups: number
  expectedTouches: number
  successfulTouches: number
  missedTouches: number
  successRate: number | null
  dueToday: number
  completedToday: number
}

export type SquadFollowupDetail = {
  squadId: string
  squadName: string
  touchDates: Array<{ dateKey: string; label: string }>
  rows: SquadFollowupGroupRow[]
  summary: SquadFollowupSummary
}

export type SquadFollowupDashboardSnapshot = {
  startDate: string
  startDateLabel: string
  isActive: boolean
  squadSummaries: SquadFollowupSummary[]
  selectedDetail: SquadFollowupDetail | null
}

function parseMetadataRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  return value as Record<string, unknown>
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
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

function toSaoPauloMinutes(value: Date | string | number): number {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: SAO_PAULO_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(new Date(value))
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return hour * 60 + minute
}

function buildUtcIsoForSaoPaulo(dateKey: string, hour: number, minute = 0): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, 0, 0)).toISOString()
}

function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function compareDateKeys(left: string, right: string): number {
  return left.localeCompare(right)
}

function getWeekday(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function formatDateLabel(dateKey: string): string {
  const weekday = WEEKDAY_LABELS[getWeekday(dateKey)] ?? ''
  const [, month, day] = dateKey.split('-')
  return `${weekday} ${day}/${month}`
}

function formatDateLabelLong(dateKey: string): string {
  const [year, month, day] = dateKey.split('-')
  return `${day}/${month}/${year}`
}

function formatTimeLabel(isoDateTime: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: SAO_PAULO_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(isoDateTime))
}

function formatSuccessRate(successCount: number, expectedCount: number): number | null {
  if (expectedCount <= 0) {
    return null
  }

  return Math.round((successCount / expectedCount) * 100)
}

function getEasterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1

  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
    .toString()
    .padStart(2, '0')}`
}

function isBrazilNationalHoliday(dateKey: string): boolean {
  const year = Number(dateKey.slice(0, 4))
  const fixedHolidays = new Set([
    `${year}-01-01`,
    `${year}-04-21`,
    `${year}-05-01`,
    `${year}-09-07`,
    `${year}-10-12`,
    `${year}-11-02`,
    `${year}-11-15`,
    `${year}-11-20`,
    `${year}-12-25`,
  ])

  if (fixedHolidays.has(dateKey)) {
    return true
  }

  const easterSunday = getEasterSunday(year)
  const goodFriday = addDays(easterSunday, -2)
  return dateKey === goodFriday
}

function isTouchDate(dateKey: string): boolean {
  return TOUCH_WEEKDAYS.has(getWeekday(dateKey)) && !isBrazilNationalHoliday(dateKey)
}

function buildTouchDateKeys(startDate: string, endDate: string): string[] {
  const dateKeys: string[] = []

  for (let cursor = startDate; compareDateKeys(cursor, endDate) <= 0; cursor = addDays(cursor, 1)) {
    if (isTouchDate(cursor)) {
      dateKeys.push(cursor)
    }
  }

  return dateKeys
}

function maxIsoDate(left: string, right: string): string {
  return new Date(left).getTime() >= new Date(right).getTime() ? left : right
}

function coversMoment(interval: AssignmentInterval, isoDateTime: string): boolean {
  const moment = new Date(isoDateTime).getTime()
  const start = new Date(interval.startAt).getTime()
  const end = interval.endAt ? new Date(interval.endAt).getTime() : Number.POSITIVE_INFINITY
  return moment >= start && moment < end
}

function findIntervalAtCutoff(
  intervals: AssignmentInterval[],
  dateKey: string
): AssignmentInterval | null {
  const cutoffIso = buildUtcIsoForSaoPaulo(dateKey, TOUCH_CUTOFF_HOUR)
  return intervals.find((interval) => coversMoment(interval, cutoffIso)) ?? null
}

function findCurrentInterval(
  intervals: AssignmentInterval[],
  nowIso: string
): AssignmentInterval | null {
  return intervals.find((interval) => coversMoment(interval, nowIso)) ?? null
}

function isGraceExempt(interval: AssignmentInterval, dateKey: string): boolean {
  const startedDateKey = toPlainDateKey(interval.startAt)
  if (startedDateKey !== dateKey) {
    return false
  }

  return toSaoPauloMinutes(interval.startAt) > TOUCH_ENTRY_GRACE_HOUR * 60
}

function getSuccessKey(squadId: string, groupPhone: string, dateKey: string): string {
  return `${squadId}::${normalizeGroupPhone(groupPhone)}::${dateKey}`
}

function getActorLabel(job: RawOutboundJobRow): string {
  const transportSenderName = readOptionalString(job.message_payload?.sender_name)
  const actorName = readOptionalString(job.actor_name)
  return transportSenderName ?? actorName ?? 'Conta oficial'
}

function getEarliestCreatedAt(rows: RawContactRow[]): string {
  return rows.reduce((earliest, row) => {
    if (!earliest) {
      return row.created_at
    }

    return new Date(row.created_at).getTime() < new Date(earliest).getTime()
      ? row.created_at
      : earliest
  }, rows[0]?.created_at ?? buildUtcIsoForSaoPaulo(FOLLOWUP_START_DATE, 0))
}

function buildCanonicalGroups(rawContacts: RawContactRow[]): {
  groups: CanonicalGroupRow[]
  canonicalByContactId: Map<string, CanonicalGroupRow>
} {
  const rowsByPhone = new Map<string, RawContactRow[]>()

  for (const row of rawContacts) {
    const current = rowsByPhone.get(row.phone) ?? []
    current.push(row)
    rowsByPhone.set(row.phone, current)
  }

  const groups = Array.from(rowsByPhone.values()).map((rows) => {
    const bestRow = dedupeGroups(rows)[0] ?? rows[0]

    return {
      ...bestRow,
      phone: normalizeGroupPhone(bestRow.phone),
      created_at: getEarliestCreatedAt(rows),
      relatedContactIds: rows.map((row) => row.id),
    }
  })

  const canonicalByContactId = new Map<string, CanonicalGroupRow>()

  for (const group of groups) {
    for (const relatedContactId of group.relatedContactIds) {
      canonicalByContactId.set(relatedContactId, group)
    }
  }

  return { groups, canonicalByContactId }
}

function buildAssignmentIntervals(
  contact: RawContactRow,
  events: AssignmentEvent[]
): AssignmentInterval[] {
  const normalizedEvents = [...events].sort((left, right) =>
    new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()
  )
  const followupStartAt = buildUtcIsoForSaoPaulo(FOLLOWUP_START_DATE, 0)
  const contactCreatedAt = readOptionalString(contact.created_at) ?? followupStartAt
  const baselineStartAt = maxIsoDate(followupStartAt, contactCreatedAt)

  let startSquadId = contact.default_squad_id

  for (const event of [...normalizedEvents].reverse()) {
    if (event.toSquadId === startSquadId) {
      startSquadId = event.fromSquadId
    }
  }

  const intervals: AssignmentInterval[] = []
  let currentSquadId = startSquadId
  let currentStartAt = baselineStartAt

  for (const event of normalizedEvents) {
    if (new Date(event.createdAt).getTime() < new Date(followupStartAt).getTime()) {
      continue
    }

    if (currentSquadId && currentSquadId !== event.toSquadId) {
      if (new Date(event.createdAt).getTime() > new Date(currentStartAt).getTime()) {
        intervals.push({
          squadId: currentSquadId,
          startAt: currentStartAt,
          endAt: event.createdAt,
        })
      }
    }

    currentSquadId = event.toSquadId
    currentStartAt = event.createdAt
  }

  if (currentSquadId) {
    intervals.push({
      squadId: currentSquadId,
      startAt: currentStartAt,
      endAt: null,
    })
  }

  return intervals.filter((interval) => interval.squadId)
}

function buildTouchCell(params: {
  groupPhone: string
  squadId: string
  dateKey: string
  label: string
  allIntervals: AssignmentInterval[]
  successByKey: Map<string, TouchSuccess>
  nowIso: string
  todayKey: string
  nowMinutes: number
}): SquadFollowupCell {
  const intervalAtCutoff = findIntervalAtCutoff(params.allIntervals, params.dateKey)
  const success = params.successByKey.get(
    getSuccessKey(params.squadId, params.groupPhone, params.dateKey)
  ) ?? null

  if (!intervalAtCutoff || isGraceExempt(intervalAtCutoff, params.dateKey)) {
    return {
      dateKey: params.dateKey,
      label: params.label,
      status: 'na',
      actorLabel: null,
      processedTimeLabel: null,
    }
  }

  if (success) {
    return {
      dateKey: params.dateKey,
      label: params.label,
      status: 'success',
      actorLabel: success.actorLabel,
      processedTimeLabel: success.processedTimeLabel,
    }
  }

  const isToday = params.dateKey === params.todayKey
  const isClosed = !isToday || params.nowMinutes >= TOUCH_CUTOFF_HOUR * 60

  return {
    dateKey: params.dateKey,
    label: params.label,
    status: isClosed ? 'missed' : 'pending',
    actorLabel: null,
    processedTimeLabel: null,
  }
}

function resolveOpenTouchState(params: {
  groupPhone: string
  squadId: string
  allIntervals: AssignmentInterval[]
  successByKey: Map<string, TouchSuccess>
  nowIso: string
  todayKey: string
  nowMinutes: number
}): 'na' | 'pending' | 'success' {
  if (!isTouchDate(params.todayKey) || params.nowMinutes >= TOUCH_CUTOFF_HOUR * 60) {
    return 'na'
  }

  const currentInterval = findCurrentInterval(params.allIntervals, params.nowIso)
  if (!currentInterval || currentInterval.squadId !== params.squadId || isGraceExempt(currentInterval, params.todayKey)) {
    return 'na'
  }

  return params.successByKey.has(getSuccessKey(params.squadId, params.groupPhone, params.todayKey))
    ? 'success'
    : 'pending'
}

export const followupComplianceInternals = {
  isBrazilNationalHoliday,
  buildTouchDateKeys,
  buildAssignmentIntervals,
  buildTouchCell,
  resolveOpenTouchState,
  formatDateLabel,
  formatDateLabelLong,
}

export async function getSquadFollowupDashboardSnapshot(
  supabase: SupabaseClient,
  params: {
    squads: SquadOption[]
    selectedSquadId?: string
    supportAccountId: string
    now?: Date
  }
): Promise<SquadFollowupDashboardSnapshot> {
  const now = params.now ?? new Date()
  const todayKey = toPlainDateKey(now)
  const nowIso = now.toISOString()
  const nowMinutes = toSaoPauloMinutes(now)
  const isActive = compareDateKeys(todayKey, FOLLOWUP_START_DATE) >= 0
  const squadIds = params.squads.map((squad) => squad.id)
  const squadNameById = new Map(params.squads.map((squad) => [squad.id, squad.name]))
  const rawClient = supabase as unknown as RawDashboardClient

  if (squadIds.length === 0) {
    return {
      startDate: FOLLOWUP_START_DATE,
      startDateLabel: formatDateLabelLong(FOLLOWUP_START_DATE),
      isActive,
      squadSummaries: [],
      selectedDetail: null,
    }
  }

  const [{ data: contactData, error: contactError }, { data: squadMemberData, error: squadMemberError }] =
    await Promise.all([
      rawClient
        .from('contacts')
        .select('id, name, phone, created_at, default_squad_id, support_account_id')
        .eq('support_account_id', params.supportAccountId)
        .or('phone.like.%-group,phone.like.%@g.us')
        .order('phone', { ascending: true }),
      supabase
        .from('squad_members')
        .select('squad_id, user_id, profiles!squad_members_profile_fkey(full_name)')
        .in('squad_id', squadIds),
    ])

  if (contactError) {
    throw contactError
  }

  if (squadMemberError) {
    throw squadMemberError
  }

  const rawContacts = ((contactData ?? []) as RawContactRow[])
    .filter((contact) => isGroupPhone(contact.phone))
    .map((contact) => ({
      ...contact,
      phone: normalizeGroupPhone(contact.phone),
    }))
  const { groups: contacts, canonicalByContactId } = buildCanonicalGroups(rawContacts)

  const memberIdsBySquad = new Map<string, Set<string>>()

  for (const row of (squadMemberData ?? []) as RawSquadMemberRow[]) {
    if (!row.squad_id || !row.user_id) {
      continue
    }

    const current = memberIdsBySquad.get(row.squad_id) ?? new Set<string>()
    current.add(row.user_id)
    memberIdsBySquad.set(row.squad_id, current)
  }

  const startAuditAt = buildUtcIsoForSaoPaulo(FOLLOWUP_START_DATE, 0)
  const { data: auditRows, error: auditError } = await rawClient
    .from('audit_events')
    .select('action, conversation_id, created_at, metadata')
    .in('action', ['conversation.transferred', 'group.assignment.updated'])
    .gte('created_at', startAuditAt)
    .order('created_at', { ascending: true })

  if (auditError) {
    throw auditError
  }

  const auditEvents = (auditRows ?? []) as RawAuditEventRow[]
  const conversationIds = Array.from(
    new Set(
      auditEvents
        .map((row) => row.conversation_id)
        .filter((conversationId): conversationId is string => Boolean(conversationId))
    )
  )

  const conversationContactMap = new Map<string, string>()

  if (conversationIds.length > 0) {
    const { data: conversationRows, error: conversationError } = await supabase
      .from('conversations')
      .select('id, contact_id')
      .in('id', conversationIds)

    if (conversationError) {
      throw conversationError
    }

    for (const row of (conversationRows ?? []) as RawConversationLookupRow[]) {
      conversationContactMap.set(row.id, row.contact_id)
    }
  }

  const eventsByContactId = new Map<string, AssignmentEvent[]>()

  for (const row of auditEvents) {
    const metadata = parseMetadataRecord(row.metadata)
    const contactId =
      readOptionalString(metadata.contactId) ??
      (row.conversation_id ? conversationContactMap.get(row.conversation_id) ?? null : null)
    if (!contactId) {
      continue
    }

    const contact = canonicalByContactId.get(contactId)
    if (!contact || contact.support_account_id !== params.supportAccountId) {
      continue
    }

    const fromSquadId =
      readOptionalString(metadata.fromSquadId) ??
      readOptionalString(metadata.previousSquadId) ??
      null
    const toSquadId =
      readOptionalString(metadata.toSquadId) ??
      readOptionalString(metadata.nextPrimarySquadId) ??
      readOptionalString(metadata.primarySquadId) ??
      null

    if (fromSquadId === toSquadId) {
      continue
    }

    const canonicalContactId = contact.id
    const current = eventsByContactId.get(canonicalContactId) ?? []
    current.push({
      createdAt: row.created_at,
      contactId: canonicalContactId,
      fromSquadId,
      toSquadId,
    })
    eventsByContactId.set(canonicalContactId, current)
  }

  const intervalByContactId = new Map<string, AssignmentInterval[]>()

  for (const contact of contacts) {
    intervalByContactId.set(
      contact.id,
      buildAssignmentIntervals(contact, eventsByContactId.get(contact.id) ?? [])
    )
  }

  const { data: outboundRows, error: outboundError } = await rawClient
    .from('outbound_message_jobs')
    .select('contact_phone, squad_id, actor_user_id, actor_name, processed_at, status, message_payload')
    .eq('support_account_id', params.supportAccountId)
    .eq('status', 'sent')
    .gte('created_at', startAuditAt)
    .in('squad_id', squadIds)
    .order('processed_at', { ascending: true })

  if (outboundError) {
    throw outboundError
  }

  const successByKey = new Map<string, TouchSuccess>()

  for (const row of (outboundRows ?? []) as RawOutboundJobRow[]) {
    if (!row.squad_id || !row.actor_user_id || !row.processed_at) {
      continue
    }

    if (!memberIdsBySquad.get(row.squad_id)?.has(row.actor_user_id)) {
      continue
    }

    const normalizedPhone = normalizeGroupPhone(row.contact_phone)
    if (!isGroupPhone(normalizedPhone)) {
      continue
    }

    const processedDateKey = toPlainDateKey(row.processed_at)
    if (!isTouchDate(processedDateKey)) {
      continue
    }

    if (toSaoPauloMinutes(row.processed_at) > TOUCH_CUTOFF_HOUR * 60) {
      continue
    }

    const key = getSuccessKey(row.squad_id, normalizedPhone, processedDateKey)
    const current = successByKey.get(key)
    if (current && new Date(current.processedAt).getTime() <= new Date(row.processed_at).getTime()) {
      continue
    }

    successByKey.set(key, {
      actorLabel: getActorLabel(row),
      processedAt: row.processed_at,
      processedTimeLabel: formatTimeLabel(row.processed_at),
    })
  }

  const detailEndDate = compareDateKeys(todayKey, FOLLOWUP_START_DATE) >= 0 ? todayKey : FOLLOWUP_START_DATE
  const detailTouchDates = buildTouchDateKeys(FOLLOWUP_START_DATE, detailEndDate).slice(-DETAIL_TOUCH_DATE_LIMIT)
  const detailTouchDateMeta = detailTouchDates.map((dateKey) => ({
    dateKey,
    label: formatDateLabel(dateKey),
  }))
  const closedTouchDates = isActive
    ? buildTouchDateKeys(FOLLOWUP_START_DATE, nowMinutes >= TOUCH_CUTOFF_HOUR * 60 ? todayKey : addDays(todayKey, -1))
    : []

  const squadSummaries: SquadFollowupSummary[] = []
  let selectedDetail: SquadFollowupDetail | null = null

  for (const squad of params.squads) {
    const relevantContacts = contacts
      .filter((contact) =>
        (intervalByContactId.get(contact.id) ?? []).some((interval) => interval.squadId === squad.id)
      )
      .sort((left, right) =>
        getGroupDisplayName(left.name, left.phone).localeCompare(
          getGroupDisplayName(right.name, right.phone),
          'pt-BR'
        )
      )

    let expectedTouches = 0
    let successfulTouches = 0
    let missedTouches = 0
    let dueToday = 0
    let completedToday = 0

    const detailRows: SquadFollowupGroupRow[] = relevantContacts.map((contact) => {
      const intervals = intervalByContactId.get(contact.id) ?? []
      const expectedCount = closedTouchDates.reduce((total, dateKey) => {
        const cell = buildTouchCell({
          groupPhone: contact.phone,
          squadId: squad.id,
          dateKey,
          label: formatDateLabel(dateKey),
          allIntervals: intervals,
          successByKey,
          nowIso,
          todayKey,
          nowMinutes: TOUCH_CUTOFF_HOUR * 60,
        })

        return total + (cell.status === 'success' || cell.status === 'missed' ? 1 : 0)
      }, 0)

      const successCount = closedTouchDates.reduce((total, dateKey) => {
        const key = getSuccessKey(squad.id, contact.phone, dateKey)
        const cell = buildTouchCell({
          groupPhone: contact.phone,
          squadId: squad.id,
          dateKey,
          label: formatDateLabel(dateKey),
          allIntervals: intervals,
          successByKey,
          nowIso,
          todayKey,
          nowMinutes: TOUCH_CUTOFF_HOUR * 60,
        })

        return total + (cell.status === 'success' && successByKey.has(key) ? 1 : 0)
      }, 0)

      const openTouchState = resolveOpenTouchState({
        groupPhone: contact.phone,
        squadId: squad.id,
        allIntervals: intervals,
        successByKey,
        nowIso,
        todayKey,
        nowMinutes,
      })

      if (openTouchState === 'pending' || openTouchState === 'success') {
        dueToday += 1
      }

      if (openTouchState === 'success') {
        completedToday += 1
      }

      expectedTouches += expectedCount
      successfulTouches += successCount
      missedTouches += expectedCount - successCount

      return {
        contactId: contact.id,
        groupName: getGroupDisplayName(contact.name, contact.phone),
        groupPhone: contact.phone,
        isCurrent: contact.default_squad_id === squad.id,
        expectedCount,
        successCount,
        missedCount: expectedCount - successCount,
        successRate: formatSuccessRate(successCount, expectedCount),
        cells: detailTouchDateMeta.map((touchDate) =>
          buildTouchCell({
            groupPhone: contact.phone,
            squadId: squad.id,
            dateKey: touchDate.dateKey,
            label: touchDate.label,
            allIntervals: intervals,
            successByKey,
            nowIso,
            todayKey,
            nowMinutes,
          })
        ),
      }
    })

    const summary: SquadFollowupSummary = {
      squadId: squad.id,
      squadName: squad.name,
      trackedGroups: relevantContacts.length,
      currentGroups: relevantContacts.filter((contact) => contact.default_squad_id === squad.id).length,
      expectedTouches,
      successfulTouches,
      missedTouches,
      successRate: formatSuccessRate(successfulTouches, expectedTouches),
      dueToday,
      completedToday,
    }

    squadSummaries.push(summary)

    if (params.selectedSquadId && params.selectedSquadId === squad.id) {
      selectedDetail = {
        squadId: squad.id,
        squadName: squad.name,
        touchDates: detailTouchDateMeta,
        rows: detailRows,
        summary,
      }
    }
  }

  squadSummaries.sort((left, right) => {
    const leftRate = left.successRate ?? -1
    const rightRate = right.successRate ?? -1
    return (
      leftRate - rightRate ||
      right.missedTouches - left.missedTouches ||
      right.dueToday - left.dueToday ||
      left.squadName.localeCompare(right.squadName)
    )
  })

  if (params.selectedSquadId && !selectedDetail) {
    const selectedSquadName = squadNameById.get(params.selectedSquadId) ?? 'Squad'
    selectedDetail = {
      squadId: params.selectedSquadId,
      squadName: selectedSquadName,
      touchDates: detailTouchDateMeta,
      rows: [],
      summary: {
        squadId: params.selectedSquadId,
        squadName: selectedSquadName,
        trackedGroups: 0,
        currentGroups: 0,
        expectedTouches: 0,
        successfulTouches: 0,
        missedTouches: 0,
        successRate: null,
        dueToday: 0,
        completedToday: 0,
      },
    }
  }

  return {
    startDate: FOLLOWUP_START_DATE,
    startDateLabel: formatDateLabelLong(FOLLOWUP_START_DATE),
    isActive,
    squadSummaries,
    selectedDetail,
  }
}
