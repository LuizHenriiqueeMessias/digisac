import { getContactDisplayName } from '@/lib/group-utils'
import type { ConversationWithContact } from '@/types/inbox'

export const INTERNAL_WATCH_ALERT_THRESHOLD_MINUTES = 40
export const INTERNAL_LATE_ALERT_THRESHOLD_MINUTES = 50
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'
const BUSINESS_START_MINUTE = 9 * 60
const BUSINESS_END_MINUTE = 18 * 60
const BUSINESS_DAY_MINUTES = BUSINESS_END_MINUTE - BUSINESS_START_MINUTE
export const INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES = BUSINESS_DAY_MINUTES
const MINUTES_PER_DAY = 24 * 60
const MS_PER_DAY = 24 * 60 * 60 * 1000

const saoPauloFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

type BusinessPoint = {
  dayIndex: number
  weekday: number
  minuteOfDay: number
}

export type InternalLateAlertState = {
  count: number
  oldestConversationId: string | null
  oldestContactName: string | null
  oldestSquadName: string | null
  oldestWaitMinutes: number | null
  averageWaitMinutes: number | null
}

export type InternalLateAlertSnapshot = InternalLateAlertState & {
  conversations: ConversationWithContact[]
}

function readFormattedNumber(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  const value = parts.find((part) => part.type === type)?.value
  return value ? Number(value) : 0
}

function weekdayFromDayIndex(dayIndex: number): number {
  const weekday = (dayIndex + 4) % 7
  return weekday < 0 ? weekday + 7 : weekday
}

function isBusinessWeekday(weekday: number): boolean {
  return weekday >= 1 && weekday <= 5
}

function toBusinessPoint(timestamp: number): BusinessPoint {
  const parts = saoPauloFormatter.formatToParts(new Date(timestamp))
  const year = readFormattedNumber(parts, 'year')
  const month = readFormattedNumber(parts, 'month')
  const day = readFormattedNumber(parts, 'day')
  const hour = readFormattedNumber(parts, 'hour')
  const minute = readFormattedNumber(parts, 'minute')
  const dayIndex = Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY)

  return {
    dayIndex,
    weekday: weekdayFromDayIndex(dayIndex),
    minuteOfDay: hour * 60 + minute,
  }
}

function getBusinessMinutesInDay(
  dayIndex: number,
  startMinuteOfDay: number,
  endMinuteOfDay: number
): number {
  if (!isBusinessWeekday(weekdayFromDayIndex(dayIndex))) {
    return 0
  }

  const startMinute = Math.max(startMinuteOfDay, BUSINESS_START_MINUTE)
  const endMinute = Math.min(endMinuteOfDay, BUSINESS_END_MINUTE)

  return Math.max(0, endMinute - startMinute)
}

function getBusinessMinutesBetween(startTimestamp: number, endTimestamp: number): number {
  if (endTimestamp <= startTimestamp) {
    return 0
  }

  const startPoint = toBusinessPoint(startTimestamp)
  const endPoint = toBusinessPoint(endTimestamp)

  if (
    endPoint.dayIndex < startPoint.dayIndex ||
    (
      endPoint.dayIndex === startPoint.dayIndex &&
      endPoint.minuteOfDay <= startPoint.minuteOfDay
    )
  ) {
    return 0
  }

  if (startPoint.dayIndex === endPoint.dayIndex) {
    return getBusinessMinutesInDay(
      startPoint.dayIndex,
      startPoint.minuteOfDay,
      endPoint.minuteOfDay
    )
  }

  let totalMinutes = getBusinessMinutesInDay(
    startPoint.dayIndex,
    startPoint.minuteOfDay,
    MINUTES_PER_DAY
  )

  for (let dayIndex = startPoint.dayIndex + 1; dayIndex < endPoint.dayIndex; dayIndex += 1) {
    if (isBusinessWeekday(weekdayFromDayIndex(dayIndex))) {
      totalMinutes += BUSINESS_DAY_MINUTES
    }
  }

  totalMinutes += getBusinessMinutesInDay(
    endPoint.dayIndex,
    0,
    endPoint.minuteOfDay
  )

  return totalMinutes
}

export function isInternalLateAlertWindowActive(now = Date.now()): boolean {
  if (!Number.isFinite(now)) {
    return false
  }

  const point = toBusinessPoint(now)
  return (
    isBusinessWeekday(point.weekday) &&
    point.minuteOfDay >= BUSINESS_START_MINUTE &&
    point.minuteOfDay < BUSINESS_END_MINUTE
  )
}

export function getInternalAlertBusinessWaitMinutes(
  conversation: ConversationWithContact,
  now = Date.now()
): number | null {
  if (!conversation.last_inbound_at || !Number.isFinite(now)) {
    return null
  }

  const inboundAt = new Date(conversation.last_inbound_at).getTime()
  const outboundAt = conversation.last_outbound_at
    ? new Date(conversation.last_outbound_at).getTime()
    : 0

  if (
    Number.isNaN(inboundAt) ||
    (!Number.isNaN(outboundAt) && outboundAt >= inboundAt)
  ) {
    return null
  }

  const businessMinutes = getBusinessMinutesBetween(inboundAt, now)
  return businessMinutes > 0 ? businessMinutes : null
}

export function isInternalLateAlertConversation(
  conversation: ConversationWithContact,
  now = Date.now(),
  thresholdMinutes = INTERNAL_LATE_ALERT_THRESHOLD_MINUTES
): boolean {
  if (!isInternalLateAlertWindowActive(now)) {
    return false
  }

  const businessMinutes = getInternalAlertBusinessWaitMinutes(conversation, now)
  return (
    businessMinutes !== null &&
    businessMinutes >= thresholdMinutes &&
    businessMinutes < INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES
  )
}

export function isInternalBacklogConversation(
  conversation: ConversationWithContact,
  now = Date.now()
): boolean {
  const businessMinutes = getInternalAlertBusinessWaitMinutes(conversation, now)
  return businessMinutes !== null && businessMinutes >= INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES
}

export function buildInternalLateAlert(
  conversations: ConversationWithContact[],
  now = Date.now(),
  thresholdMinutes = INTERNAL_LATE_ALERT_THRESHOLD_MINUTES
): InternalLateAlertState {
  const snapshot = buildInternalLateAlertSnapshot(
    conversations,
    now,
    thresholdMinutes
  )

  return {
    count: snapshot.count,
    oldestConversationId: snapshot.oldestConversationId,
    oldestContactName: snapshot.oldestContactName,
    oldestSquadName: snapshot.oldestSquadName,
    oldestWaitMinutes: snapshot.oldestWaitMinutes,
    averageWaitMinutes: snapshot.averageWaitMinutes,
  }
}

export function buildInternalLateAlertSnapshot(
  conversations: ConversationWithContact[],
  now = Date.now(),
  thresholdMinutes = INTERNAL_LATE_ALERT_THRESHOLD_MINUTES
): InternalLateAlertSnapshot {
  if (!isInternalLateAlertWindowActive(now)) {
    return {
      conversations: [],
      count: 0,
      oldestConversationId: null,
      oldestContactName: null,
      oldestSquadName: null,
      oldestWaitMinutes: null,
      averageWaitMinutes: null,
    }
  }

  let count = 0
  let totalWaitMinutes = 0
  let oldestConversation: ConversationWithContact | null = null
  let oldestWaitMinutes = -1
  const lateConversations: ConversationWithContact[] = []

  for (const conversation of conversations) {
    const waitMinutes = getInternalAlertBusinessWaitMinutes(conversation, now)
    if (
      waitMinutes === null ||
      waitMinutes < thresholdMinutes ||
      waitMinutes >= INTERNAL_BACKLOG_ALERT_THRESHOLD_MINUTES
    ) {
      continue
    }

    lateConversations.push(conversation)
    count += 1
    totalWaitMinutes += waitMinutes

    if (waitMinutes > oldestWaitMinutes) {
      oldestWaitMinutes = waitMinutes
      oldestConversation = conversation
    }
  }

  if (!oldestConversation) {
    return {
      conversations: [],
      count: 0,
      oldestConversationId: null,
      oldestContactName: null,
      oldestSquadName: null,
      oldestWaitMinutes: null,
      averageWaitMinutes: null,
    }
  }

  return {
    conversations: lateConversations,
    count,
    oldestConversationId: oldestConversation.id,
    oldestContactName: getContactDisplayName(
      oldestConversation.contact?.name,
      oldestConversation.contact?.phone
    ),
    oldestSquadName: oldestConversation.squad?.name?.trim() || null,
    oldestWaitMinutes,
    averageWaitMinutes: Math.round(totalWaitMinutes / count),
  }
}
