import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { calcBusinessMinutes } from '../services/sla.js'
import { formatGroupFollowupDuration } from '../services/slaGroupFollowup.js'
import type { Database } from '../types/database.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '.env') })
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const zapiBase = process.env.ZAPI_INSTANCE_ID && process.env.ZAPI_TOKEN
  ? `https://api.z-api.io/instances/${process.env.ZAPI_INSTANCE_ID}/token/${process.env.ZAPI_TOKEN}`
  : null

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing Supabase env vars for SLA group follow-up test script.')
}

const supabase = createClient<Database>(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
})

function toZapiPhone(phone: string): string {
  const trimmed = phone.trim()
  return trimmed.endsWith('@g.us') ? trimmed.replace(/@g\.us$/i, '-group') : trimmed
}

type CandidateConversation = {
  id: string
  squad_id: string
  status: string
  last_inbound_at: string | null
  last_outbound_at: string | null
  contact: {
    id: string
    name: string
    phone: string
  } | null
}

async function sendNow(phone: string, message: string): Promise<void> {
  if (!zapiBase) {
    throw new Error('Z-API is not configured in this environment.')
  }

  const response = await fetch(`${zapiBase}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.ZAPI_CLIENT_TOKEN && { 'Client-Token': process.env.ZAPI_CLIENT_TOKEN }),
      ...(process.env.ZAPI_TOKEN && { 'z-api-token': process.env.ZAPI_TOKEN }),
    },
    body: JSON.stringify({
      phone: toZapiPhone(phone),
      message,
    }),
  })

  const body = await response.text().catch(() => '')

  if (!response.ok) {
    throw new Error(`Failed to send test follow-up (${response.status}): ${body}`)
  }

  console.log('FOLLOWUP_SENT', body || 'ok')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const shouldSendNow = args.includes('--send-now')

  const { data: squad, error: squadError } = await supabase
    .from('squads')
    .select('id, name')
    .eq('name', 'Monkey')
    .single()

  if (squadError || !squad) {
    throw squadError ?? new Error('Monkey squad not found.')
  }

  const { data: officialGroup, error: officialGroupError } = await supabase
    .from('contacts')
    .select('id, name, phone')
    .eq('name', 'Monkey - Elevate')
    .single()

  if (officialGroupError || !officialGroup) {
    throw officialGroupError ?? new Error('Official Monkey group not found.')
  }

  const { data: conversations, error: conversationsError } = await supabase
    .from('conversations')
    .select('id, squad_id, status, last_inbound_at, last_outbound_at, contact:contacts(id, name, phone)')
    .eq('squad_id', squad.id)
    .eq('status', 'open')

  if (conversationsError) {
    throw conversationsError
  }

  const candidates = ((conversations ?? []) as unknown as CandidateConversation[])
    .filter((conversation) => {
      const phone = conversation.contact?.phone ?? ''
      if (!phone.endsWith('-group') && !/@g\.us$/i.test(phone)) {
        return false
      }

      if (conversation.contact?.id === officialGroup.id) {
        return false
      }

      if (!conversation.last_inbound_at) {
        return false
      }

      if (!conversation.last_outbound_at) {
        return true
      }

      return new Date(conversation.last_inbound_at).getTime() > new Date(conversation.last_outbound_at).getTime()
    })
    .map((conversation) => ({
      conversationId: conversation.id,
      clientGroupName: conversation.contact?.name ?? 'Grupo',
      clientGroupPhone: conversation.contact?.phone ?? '',
      elapsedBusinessMinutes: calcBusinessMinutes(new Date(conversation.last_inbound_at!), new Date()),
      lastInboundAt: conversation.last_inbound_at,
      lastOutboundAt: conversation.last_outbound_at,
    }))
    .sort((left, right) => right.elapsedBusinessMinutes - left.elapsedBusinessMinutes)

  console.log(
    JSON.stringify(
      {
        squad,
        officialGroup,
        candidateCount: candidates.length,
        candidates: candidates.slice(0, 20).map((candidate) => ({
          ...candidate,
          elapsedLabel: formatGroupFollowupDuration(candidate.elapsedBusinessMinutes),
        })),
      },
      null,
      2
    )
  )

  if (!shouldSendNow) {
    return
  }

  const target = candidates[0]
  if (!target) {
    throw new Error('No Monkey candidate conversation is currently overdue for a follow-up test.')
  }

  const message = `TESTE AUTOMATICO: O cliente *${target.clientGroupName}* ficou sem resposta ha mais de *${formatGroupFollowupDuration(target.elapsedBusinessMinutes)}*.`
  await sendNow(officialGroup.phone, message)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
