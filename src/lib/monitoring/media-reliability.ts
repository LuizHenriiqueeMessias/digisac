import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { getPeriodStart } from '@/lib/dashboard/queries'
import {
  buildMediaReliabilitySnapshot,
  type MediaReliabilityMessageRow,
  type MediaReliabilitySnapshot,
} from './media-reliability-core'

const MESSAGE_SELECT = `
  id,
  conversation_id,
  body,
  direction,
  status,
  created_at,
  media_type,
  media_url,
  support_account_id,
  support_account:support_accounts(slug, name),
  conversation:conversations(
    id,
    squad_id,
    support_account_id,
    contact:contacts(name, phone),
    squad:squads(name),
    support_account:support_accounts(slug, name)
  )
`

function firstRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

function filterRowsBySquad(
  rows: MediaReliabilityMessageRow[],
  squadId?: string | null
): MediaReliabilityMessageRow[] {
  if (!squadId) {
    return rows
  }

  return rows.filter((row) => firstRelation(row.conversation)?.squad_id === squadId)
}

export async function getMediaReliabilitySnapshot(
  supabase: SupabaseClient,
  options: { period?: string; squadId?: string | null; sampleLimit?: number } = {}
): Promise<MediaReliabilitySnapshot> {
  const period = options.period ?? 'day'
  const periodStart = getPeriodStart(period)

  const [failedOutboundResult, mediaWithoutUrlResult, documentResult] = await Promise.all([
    supabase
      .from('messages')
      .select(MESSAGE_SELECT)
      .eq('direction', 'outbound')
      .eq('status', 'failed')
      .gte('created_at', periodStart)
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('messages')
      .select(MESSAGE_SELECT)
      .not('media_type', 'is', null)
      .is('media_url', null)
      .gte('created_at', periodStart)
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('messages')
      .select(MESSAGE_SELECT)
      .eq('media_type', 'document')
      .gte('created_at', periodStart)
      .order('created_at', { ascending: false })
      .limit(300),
  ])

  if (failedOutboundResult.error) {
    throw failedOutboundResult.error
  }

  if (mediaWithoutUrlResult.error) {
    throw mediaWithoutUrlResult.error
  }

  if (documentResult.error) {
    throw documentResult.error
  }

  const failedOutboundRows = (failedOutboundResult.data ?? []) as unknown as MediaReliabilityMessageRow[]
  const mediaWithoutUrlRows = (mediaWithoutUrlResult.data ?? []) as unknown as MediaReliabilityMessageRow[]
  const documentRows = (documentResult.data ?? []) as unknown as MediaReliabilityMessageRow[]

  return buildMediaReliabilitySnapshot(
    {
      failedOutboundRows: filterRowsBySquad(failedOutboundRows, options.squadId),
      mediaWithoutUrlRows: filterRowsBySquad(mediaWithoutUrlRows, options.squadId),
      documentRows: filterRowsBySquad(documentRows, options.squadId),
    },
    {
      period,
      sampleLimit: options.sampleLimit,
    }
  )
}
