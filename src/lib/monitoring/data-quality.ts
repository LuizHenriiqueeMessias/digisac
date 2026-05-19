import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isOpaqueGroupIdentifier } from '@/lib/group-utils'
import {
  buildDataQualitySnapshot,
  type DataQualityConversationRow,
  type DataQualitySnapshot,
  type UnlinkedNamedGroupSample,
} from './data-quality-core'

const CONVERSATION_PAGE_SIZE = 1000
const GROUP_CONTACT_PAGE_SIZE = 1000
const MESSAGE_CHUNK_SIZE = 100
const MESSAGE_PAGE_SIZE = 1000
const GROUP_CONTACT_CHUNK_SIZE = 200

type MessageConversationRow = {
  conversation_id: string | null
}

type GroupContactRow = {
  id: string
  name: string | null
  phone: string | null
  updated_at: string
}

type LinkedGroupConversationRow = {
  id: string
  contact_id: string
  status: string
  updated_at: string
  squad: { id: string; name: string | null } | { id: string; name: string | null }[] | null
}

async function fetchOpenConversations(supabase: SupabaseClient): Promise<DataQualityConversationRow[]> {
  const rows: DataQualityConversationRow[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('conversations')
      .select(
        'id, contact_id, squad_id, support_account_id, status, updated_at, created_at, last_inbound_at, last_outbound_at, contact:contacts(id, name, phone), squad:squads(id, name)'
      )
      .eq('status', 'open')
      .order('updated_at', { ascending: false })
      .range(from, from + CONVERSATION_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    const page = (data ?? []) as unknown as DataQualityConversationRow[]
    rows.push(...page)

    if (page.length < CONVERSATION_PAGE_SIZE) {
      break
    }

    from += CONVERSATION_PAGE_SIZE
  }

  return rows
}

async function countMessagesByConversation(
  supabase: SupabaseClient,
  conversationIds: string[]
): Promise<Map<string, number>> {
  const messageCountByConversationId = new Map<string, number>()

  for (const conversationId of conversationIds) {
    messageCountByConversationId.set(conversationId, 0)
  }

  for (let index = 0; index < conversationIds.length; index += MESSAGE_CHUNK_SIZE) {
    const chunk = conversationIds.slice(index, index + MESSAGE_CHUNK_SIZE)
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from('messages')
        .select('conversation_id')
        .in('conversation_id', chunk)
        .range(from, from + MESSAGE_PAGE_SIZE - 1)

      if (error) {
        throw error
      }

      const page = (data ?? []) as MessageConversationRow[]
      for (const row of page) {
        if (!row.conversation_id) {
          continue
        }

        messageCountByConversationId.set(
          row.conversation_id,
          (messageCountByConversationId.get(row.conversation_id) ?? 0) + 1
        )
      }

      if (page.length < MESSAGE_PAGE_SIZE) {
        break
      }

      from += MESSAGE_PAGE_SIZE
    }
  }

  return messageCountByConversationId
}

function isNamedGroupWithoutPrimarySquad(row: GroupContactRow): boolean {
  const phone = row.phone?.trim() ?? ''
  const name = row.name?.trim() ?? ''

  if (!phone.endsWith('-group')) {
    return false
  }

  if (!name || name.toLowerCase() === 'grupo') {
    return false
  }

  return !isOpaqueGroupIdentifier(name, phone)
}

function extractSquadName(
  squad: LinkedGroupConversationRow['squad']
): string | null {
  const resolved = Array.isArray(squad) ? squad[0] : squad
  return resolved?.name?.trim() || null
}

async function fetchUnlinkedNamedGroups(
  supabase: SupabaseClient
): Promise<UnlinkedNamedGroupSample[]> {
  const contacts: GroupContactRow[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('contacts')
      .select('id, name, phone, updated_at')
      .is('default_squad_id', null)
      .like('phone', '%-group')
      .order('updated_at', { ascending: false })
      .range(from, from + GROUP_CONTACT_PAGE_SIZE - 1)

    if (error) {
      throw error
    }

    const page = ((data ?? []) as GroupContactRow[]).filter(isNamedGroupWithoutPrimarySquad)
    contacts.push(...page)

    if ((data ?? []).length < GROUP_CONTACT_PAGE_SIZE) {
      break
    }

    from += GROUP_CONTACT_PAGE_SIZE
  }

  if (contacts.length === 0) {
    return []
  }

  const bestConversationByContactId = new Map<string, LinkedGroupConversationRow>()

  for (let index = 0; index < contacts.length; index += GROUP_CONTACT_CHUNK_SIZE) {
    const contactIds = contacts.slice(index, index + GROUP_CONTACT_CHUNK_SIZE).map((row) => row.id)
    const { data, error } = await supabase
      .from('conversations')
      .select('id, contact_id, status, updated_at, squad:squads(id, name)')
      .in('contact_id', contactIds)
      .order('updated_at', { ascending: false })

    if (error) {
      throw error
    }

    for (const row of (data ?? []) as LinkedGroupConversationRow[]) {
      const current = bestConversationByContactId.get(row.contact_id)

      if (!current) {
        bestConversationByContactId.set(row.contact_id, row)
        continue
      }

      if (current.status !== 'open' && row.status === 'open') {
        bestConversationByContactId.set(row.contact_id, row)
      }
    }
  }

  return contacts.map((contact) => {
    const linkedConversation = bestConversationByContactId.get(contact.id)

    return {
      contactId: contact.id,
      contactName: contact.name?.trim() || 'Grupo sem nome',
      contactPhone: contact.phone?.trim() || null,
      linkedSquadName: extractSquadName(linkedConversation?.squad ?? null),
      linkedConversationStatus: linkedConversation?.status ?? null,
      updatedAt: contact.updated_at,
    }
  })
}

export async function getOperationalDataQualitySnapshot(
  supabase: SupabaseClient,
  options: { sampleLimit?: number } = {}
): Promise<DataQualitySnapshot> {
  const openConversations = await fetchOpenConversations(supabase)
  const unlinkedNamedGroups = await fetchUnlinkedNamedGroups(supabase)
  const messageCountByConversationId = await countMessagesByConversation(
    supabase,
    openConversations.map((row) => row.id)
  )

  return buildDataQualitySnapshot(openConversations, messageCountByConversationId, {
    sampleLimit: options.sampleLimit,
    unlinkedNamedGroupRows: unlinkedNamedGroups,
  })
}
