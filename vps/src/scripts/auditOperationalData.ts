import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '.env') })
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing Supabase env vars for operational data audit.')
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

function isMissingSchemaError(error: unknown, schemaName: string): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const runtimeError = error as { code?: string; message?: string; details?: string; hint?: string }
  const searchable = [
    runtimeError.code,
    runtimeError.message,
    runtimeError.details,
    runtimeError.hint,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  return (
    (runtimeError.code === 'PGRST202' ||
      runtimeError.code === 'PGRST205' ||
      runtimeError.code === '42P01' ||
      runtimeError.code === '42883') &&
    searchable.includes(schemaName.toLowerCase())
  )
}

async function checkRuntimeSchema(name: 'group_squad_links' | 'sla_group_followups') {
  const { error } = await supabase.from(name).select('*').limit(1)

  if (!error) {
    return { name, ok: true as const }
  }

  return {
    name,
    ok: false as const,
    missing: isMissingSchemaError(error, name),
    code: error.code,
    message: error.message,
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

function findDuplicateOpenConversations(rows: ConversationAuditRow[]): DuplicateGroup[] {
  const groups = new Map<string, ConversationAuditRow[]>()

  for (const row of rows) {
    const key = `${row.contact_id}:${row.squad_id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }

  return Array.from(groups.values())
    .filter((group) => group.length > 1)
    .map((group) => {
      const sorted = [...group].sort(
        (left, right) =>
          new Date(right.updated_at ?? right.created_at).getTime() -
          new Date(left.updated_at ?? left.created_at).getTime()
      )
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

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2))
  const shouldApply = args.has('--apply')

  if (shouldApply) {
    throw new Error(
      'This audit is intentionally dry-run only. Create a reviewed cleanup script before mutating production data.'
    )
  }

  const schema = await Promise.all([
    checkRuntimeSchema('group_squad_links'),
    checkRuntimeSchema('sla_group_followups'),
  ])
  const openConversations = await fetchOpenConversations()
  const duplicateGroups = findDuplicateOpenConversations(openConversations)
  const messageCounts = await countMessagesByConversation(openConversations.map((row) => row.id))
  const zeroDirectMessageConversations = openConversations.filter(
    (row) => (messageCounts.get(row.id) ?? 0) === 0
  )

  console.log(
    JSON.stringify(
      {
        mode: 'dry-run',
        schema,
        totals: {
          openConversations: openConversations.length,
          duplicateContactSquadPairs: duplicateGroups.length,
          duplicateOpenConversationRows: duplicateGroups.reduce(
            (sum, group) => sum + group.duplicateConversationIds.length,
            0
          ),
          zeroDirectMessageOpenConversations: zeroDirectMessageConversations.length,
        },
        duplicateSamples: duplicateGroups.slice(0, 25),
        zeroDirectMessageSamples: zeroDirectMessageConversations.slice(0, 25).map((row) => ({
          conversationId: row.id,
          contactName: row.contact?.name ?? 'Contato sem nome',
          contactPhone: row.contact?.phone ?? null,
          squadName: row.squad?.name ?? 'Squad desconhecido',
          updatedAt: row.updated_at,
          lastInboundAt: row.last_inbound_at,
          lastOutboundAt: row.last_outbound_at,
        })),
      },
      null,
      2
    )
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
