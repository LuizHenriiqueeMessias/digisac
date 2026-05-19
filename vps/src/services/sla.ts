import { addMinutes } from 'date-fns'
import { supabaseAdmin } from '../lib/supabase.js'
import { sendRealtimeBroadcast } from '../lib/realtimeBroadcast.js'
import { sendSlaAlertPush } from './pushNotification.js'

const BRT_OFFSET_HOURS = -3

function toBrtDate(utcDate: Date): Date {
  return new Date(utcDate.getTime() + BRT_OFFSET_HOURS * 60 * 60 * 1000)
}

function fromBrtDate(brtDate: Date): Date {
  return new Date(brtDate.getTime() - BRT_OFFSET_HOURS * 60 * 60 * 1000)
}

function getBrtDay(date: Date): number {
  return date.getUTCDay()
}

function getBrtHours(date: Date): number {
  return date.getUTCHours()
}

function getBrtMinutes(date: Date): number {
  return date.getUTCMinutes()
}

function makeBrtDate(
  year: number,
  month: number,
  day: number,
  hours: number,
  minutes: number
): Date {
  return new Date(Date.UTC(year, month, day, hours, minutes, 0, 0))
}

const WINDOWS = [
  { start: 9 * 60, end: 12 * 60 },
  { start: 13 * 60 + 30, end: 18 * 60 },
] as const

export function isBusinessMinute(utcDate: Date): boolean {
  const zoned = toBrtDate(utcDate)
  const dow = getBrtDay(zoned)
  if (dow === 0 || dow === 6) return false

  const totalMinutes = getBrtHours(zoned) * 60 + getBrtMinutes(zoned)
  return WINDOWS.some((window) => totalMinutes >= window.start && totalMinutes < window.end)
}

function nextBusinessMinute(utcCursor: Date): Date {
  const zoned = toBrtDate(utcCursor)
  const dow = getBrtDay(zoned)
  const totalMinutes = getBrtHours(zoned) * 60 + getBrtMinutes(zoned)

  if (dow === 0 || dow === 6) {
    const daysToMonday = dow === 0 ? 1 : 2
    const brtDate = makeBrtDate(
      zoned.getUTCFullYear(),
      zoned.getUTCMonth(),
      zoned.getUTCDate() + daysToMonday,
      9,
      0
    )
    return fromBrtDate(brtDate)
  }

  for (const window of WINDOWS) {
    if (totalMinutes < window.start) {
      const brtDate = makeBrtDate(
        zoned.getUTCFullYear(),
        zoned.getUTCMonth(),
        zoned.getUTCDate(),
        Math.floor(window.start / 60),
        window.start % 60
      )
      return fromBrtDate(brtDate)
    }
  }

  const daysToNextBusinessDay = dow === 5 ? 3 : 1
  const brtDate = makeBrtDate(
    zoned.getUTCFullYear(),
    zoned.getUTCMonth(),
    zoned.getUTCDate() + daysToNextBusinessDay,
    9,
    0
  )
  return fromBrtDate(brtDate)
}

export function calcBusinessMinutes(fromUtc: Date, toUtc: Date): number {
  if (fromUtc >= toUtc) return 0

  let count = 0
  let cursor = new Date(fromUtc)

  while (cursor < toUtc) {
    if (isBusinessMinute(cursor)) {
      count += 1
      cursor = addMinutes(cursor, 1)
    } else {
      cursor = nextBusinessMinute(addMinutes(cursor, 1))
    }
  }

  return count
}

async function broadcastSlaEvent(
  squadId: string,
  conversationId: string,
  event: 'sla_triggered' | 'sla_resolved'
): Promise<void> {
  const channel = supabaseAdmin.channel(`squad:${squadId}`)
  try {
    await sendRealtimeBroadcast(channel, event, { conversation_id: conversationId })
  } catch {
    // Non-critical: SLA state is persisted and clients can resync from the database.
  } finally {
    await supabaseAdmin.removeChannel(channel)
  }
}

export async function checkSlaAlerts(): Promise<void> {
  const now = new Date()

  const { data: candidates, error: rpcError } = await supabaseAdmin.rpc('get_sla_candidates')

  if (rpcError) {
    console.error('get_sla_candidates RPC error:', rpcError)
  } else if (candidates?.length) {
    for (const conv of candidates) {
      const elapsed = calcBusinessMinutes(new Date(conv.last_inbound_at), now)
      if (elapsed < 60) continue

      const { error: insertError } = await supabaseAdmin
        .from('sla_alerts')
        .insert({ conversation_id: conv.id })

      if (insertError) {
        if (insertError.code === '23505') continue
        console.error(`Failed to insert SLA alert for conversation ${conv.id}:`, insertError)
        continue
      }

      const { data: contact } = await supabaseAdmin
        .from('contacts')
        .select('name')
        .eq('id', conv.contact_id)
        .single()

      const contactName = contact?.name ?? 'Contato'

      broadcastSlaEvent(conv.squad_id, conv.id, 'sla_triggered').catch((err) =>
        console.error('Broadcast sla_triggered failed:', err)
      )

      sendSlaAlertPush(conv.squad_id, conv.id, contactName).catch((err) =>
        console.error('Push notification failed:', err)
      )
    }
  }
}

export async function resolveSlaAlert(
  conversationId: string,
  squadId: string
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('sla_alerts')
    .update({ resolved_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .is('resolved_at', null)
    .select('id')

  if (error) {
    console.error('Failed to resolve SLA alert:', error)
    return
  }

  if (data && data.length > 0) {
    await broadcastSlaEvent(squadId, conversationId, 'sla_resolved')
  }
}
