import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import type { Database, Json } from '../types/database.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '.env') })
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing Supabase env vars for operational data cleanup.')
}

const supabase = createClient<Database>(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
})

type ConversationAuditRow = {
  id: string
  contact_id: string
  squad_id: string
  status: string
  updated_at: string
  created_at: string
  last_inbound_at: string | null
  last_outbound_at: string | null
  contact: { id: string; name: string; phone: string | null } | null
  squad: { id: string; name: string } | null
}

type DuplicateGroup = {
  contactId: string
  squadId: string
  contactName: string
  contactPhone: string | null
  squadName: string
  count: number
  keepConversationId: string
  duplicateConversationIds: string[]
}

type CleanupArgs = {
  apply: boolean
  includeEmpty: boolean
  emptyMinAgeHours: number
}

function parseArgs(): CleanupArgs {
  const args = process.argv.slice(2)
  const minAgeIndex = args.findIndex((arg) => arg === '--empty-min-age-hours')
  const parsedMinAge = minAgeIndex >= 0 ? Number(args[minAgeIndex + 1]) : 24

  return {
    apply: args.includes('--apply'),
    includeEmpty: args.includes('--include-empty'),
    emptyMinAgeHours: Number.isFinite(parsedMinAge) && parsedMinAge >= 0 ? parsedMinAge : 24,
  }
}

async function fetchOpenConversations(): Promise<ConversationAuditRow[]> {
  const { data, error } = await supabase
    .from('conversations')
    .select(
      'id, contact_id, squad_id, status, updated_at, created_at, last_inbound_at, last_outbound_at, contact:contacts(id, name, phone), squad:squads(id, name)'
    )
    .eq('status', 'open')
    .order('updated_at', { ascending: false })

  if (error) {
    throw error
  }

  return (data ?? []) as unknown as ConversationAuditRow[]
}

async function countMessagesByConversation(conversationIds: string[]): Promise<Map<string, number>> {
  const messageCountByConversationId = new Map<string, number>()
  const chunkSize = 100
  const pageSize = 1000

  for (const conversationId of conversationIds) {
    messageCountByConversationId.set(conversationId, 0)
  }

  for (let index = 0; index < conversationIds.length; index += chunkSize) {
    const chunk = conversationIds.slice(index, index + chunkSize)
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from('messages')
        .select('conversation_id')
        .in('conversation_id', chunk)
        .range(from, from + pageSize - 1)

      if (error) {
        throw error
      }

      for (const row of data ?? []) {
        messageCountByConversationId.set(
          row.conversation_id,
          (messageCountByConversationId.get(row.conversation_id) ?? 0) + 1
        )
      }

      if (!data || data.length < pageSize) {
        break
      }

      from += pageSize
    }
  }

  return messageCountByConversationId
}

function getConversationTime(row: ConversationAuditRow): number {
  const updatedTime = new Date(row.updated_at ?? row.created_at).getTime()
  if (!Number.isNaN(updatedTime)) {
    return updatedTime
  }

  const createdTime = new Date(row.created_at).getTime()
  return Number.isNaN(createdTime) ? 0 : createdTime
}

function findDuplicateOpenConversations(rows: ConversationAuditRow[]): DuplicateGroup[] {
  const groups = new Map<string, ConversationAuditRow[]>()

  for (const row of rows) {
    const key = `${row.contact_id}:${row.squad_id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }

  return Array.from(groups.values())
    .filter((group) => group.length > 1)
    .map((group) => {
      const sorted = [...group].sort((left, right) => getConversationTime(right) - getConversationTime(left))
      const keep = sorted[0]

      return {
        contactId: keep.contact_id,
        squadId: keep.squad_id,
        contactName: keep.contact?.name ?? 'Contato sem nome',
        contactPhone: keep.contact?.phone ?? null,
        squadName: keep.squad?.name ?? 'Squad desconhecido',
        count: sorted.length,
        keepConversationId: keep.id,
        duplicateConversationIds: sorted.slice(1).map((row) => row.id),
      }
    })
    .sort((left, right) => right.count - left.count || left.contactName.localeCompare(right.contactName))
}

async function writeMaintenanceAudit(event: {
  action: 'conversation.cleanup_duplicate' | 'conversation.cleanup_empty'
  entityId: string
  conversationId: string
  squadId: string | null
  metadata: Record<string, Json | undefined>
}): Promise<void> {
  const { error } = await supabase.from('audit_events').insert({
    actor_name: 'operational-maintenance',
    actor_role: 'system',
    action: event.action,
    entity_type: 'conversation',
    entity_id: event.entityId,
    conversation_id: event.conversationId,
    squad_id: event.squadId,
    status: 'success',
    metadata: Object.fromEntries(
      Object.entries(event.metadata).filter((entry): entry is [string, Json] => entry[1] !== undefined)
    ),
  })

  if (error) {
    throw error
  }
}

async function closeDuplicateGroups(groups: DuplicateGroup[]): Promise<{ groupsClosed: number; rowsClosed: number }> {
  let groupsClosed = 0
  let rowsClosed = 0

  for (const group of groups) {
    const { data, error } = await supabase
      .from('conversations')
      .update({ status: 'closed' })
      .in('id', group.duplicateConversationIds)
      .eq('status', 'open')
      .select('id')

    if (error) {
      throw error
    }

    const closedConversationIds = (data ?? []).map((row) => row.id)
    if (closedConversationIds.length === 0) {
      continue
    }

    await writeMaintenanceAudit({
      action: 'conversation.cleanup_duplicate',
      entityId: group.keepConversationId,
      conversationId: group.keepConversationId,
      squadId: group.squadId,
      metadata: {
        contactId: group.contactId,
        contactName: group.contactName,
        contactPhone: group.contactPhone,
        squadName: group.squadName,
        keepConversationId: group.keepConversationId,
        closedConversationIds,
      },
    })

    groupsClosed += 1
    rowsClosed += closedConversationIds.length
  }

  return { groupsClosed, rowsClosed }
}

function isOlderThan(row: ConversationAuditRow, minAgeHours: number, now: Date): boolean {
  const updatedAt = new Date(row.updated_at).getTime()
  if (Number.isNaN(updatedAt)) {
    return false
  }

  return now.getTime() - updatedAt >= minAgeHours * 60 * 60 * 1000
}

async function closeStaleEmptyConversations(
  rows: ConversationAuditRow[],
  messageCounts: Map<string, number>,
  minAgeHours: number
): Promise<{ rowsClosed: number; candidateIds: string[] }> {
  const now = new Date()
  const candidates = rows.filter(
    (row) =>
      (messageCounts.get(row.id) ?? 0) === 0 &&
      !row.last_inbound_at &&
      !row.last_outbound_at &&
      isOlderThan(row, minAgeHours, now)
  )

  let rowsClosed = 0

  for (const row of candidates) {
    const { data, error } = await supabase
      .from('conversations')
      .update({ status: 'closed' })
      .eq('id', row.id)
      .eq('status', 'open')
      .select('id')

    if (error) {
      throw error
    }

    if ((data ?? []).length === 0) {
      continue
    }

    await writeMaintenanceAudit({
      action: 'conversation.cleanup_empty',
      entityId: row.id,
      conversationId: row.id,
      squadId: row.squad_id,
      metadata: {
        contactId: row.contact_id,
        contactName: row.contact?.name ?? null,
        contactPhone: row.contact?.phone ?? null,
        squadName: row.squad?.name ?? null,
        minAgeHours,
      },
    })

    rowsClosed += 1
  }

  return {
    rowsClosed,
    candidateIds: candidates.map((row) => row.id),
  }
}

async function main(): Promise<void> {
  const args = parseArgs()
  const openConversations = await fetchOpenConversations()
  const duplicateGroups = findDuplicateOpenConversations(openConversations)
  const messageCounts = await countMessagesByConversation(openConversations.map((row) => row.id))
  const staleEmptyCandidates = openConversations.filter(
    (row) =>
      (messageCounts.get(row.id) ?? 0) === 0 &&
      !row.last_inbound_at &&
      !row.last_outbound_at &&
      isOlderThan(row, args.emptyMinAgeHours, new Date())
  )

  const result: Record<string, unknown> = {
    mode: args.apply ? 'apply' : 'dry-run',
    options: {
      includeEmpty: args.includeEmpty,
      emptyMinAgeHours: args.emptyMinAgeHours,
    },
    before: {
      openConversations: openConversations.length,
      duplicateContactSquadPairs: duplicateGroups.length,
      duplicateOpenConversationRows: duplicateGroups.reduce(
        (sum, group) => sum + group.duplicateConversationIds.length,
        0
      ),
      staleEmptyOpenConversations: staleEmptyCandidates.length,
    },
    duplicateSamples: duplicateGroups.slice(0, 10),
    staleEmptySamples: staleEmptyCandidates.slice(0, 10).map((row) => ({
      conversationId: row.id,
      contactName: row.contact?.name ?? 'Contato sem nome',
      contactPhone: row.contact?.phone ?? null,
      squadName: row.squad?.name ?? 'Squad desconhecido',
      updatedAt: row.updated_at,
    })),
  }

  if (args.apply) {
    const duplicateCleanup = await closeDuplicateGroups(duplicateGroups)
    const emptyCleanup = args.includeEmpty
      ? await closeStaleEmptyConversations(openConversations, messageCounts, args.emptyMinAgeHours)
      : { rowsClosed: 0, candidateIds: [] }

    result.applied = {
      duplicateCleanup,
      emptyCleanup,
    }
  }

  console.log(JSON.stringify(result, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
