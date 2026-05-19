import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

function loadEnv(file) {
  if (!fs.existsSync(file)) return

  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line || /^\s*#/.test(line)) continue
    const separatorIndex = line.indexOf('=')
    if (separatorIndex === -1) continue

    const key = line.slice(0, separatorIndex).trim()
    let value = line.slice(separatorIndex + 1).trim()

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    process.env[key] ??= value
  }
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
loadEnv(path.join(rootDir, '.env.local'))
loadEnv(path.join(rootDir, 'vps', '.env'))

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
const zapiInstanceId = process.env.ZAPI_INSTANCE_ID
const zapiToken = process.env.ZAPI_TOKEN
const zapiClientToken = process.env.ZAPI_CLIENT_TOKEN

if (!supabaseUrl || !serviceKey || !zapiInstanceId || !zapiToken) {
  console.error('Missing required environment variables for group avatar repair.')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceKey)
const zapiBaseUrl = `https://api.z-api.io/instances/${zapiInstanceId}/token/${zapiToken}`
const zapiHeaders = {
  ...(zapiClientToken ? { 'Client-Token': zapiClientToken } : {}),
  ...(zapiToken ? { 'z-api-token': zapiToken } : {}),
}

async function fetchGroupChat(phone) {
  try {
    const response = await fetch(`${zapiBaseUrl}/chats/${encodeURIComponent(phone)}`, {
      headers: zapiHeaders,
      cache: 'no-store',
    })

    if (!response.ok) return null

    const json = await response.json()
    if (json.isGroup !== true) return null

    return {
      name: typeof json.name === 'string' ? json.name.trim() : null,
      avatarUrl:
        typeof json.profileThumbnail === 'string' && json.profileThumbnail.trim()
          ? json.profileThumbnail.trim()
          : null,
    }
  } catch {
    return null
  }
}

function isOpaqueGroupIdentifier(value, phone) {
  const trimmed = value?.trim()
  if (!trimmed) return true
  if (trimmed === phone) return true
  if (/^\d{8,}-group$/i.test(trimmed)) return true
  if (/^\d{8,}@g\.us$/i.test(trimmed)) return true
  if (/^\d{8,}$/.test(trimmed)) return true
  return false
}

async function main() {
  const { data: contacts, error } = await supabase
    .from('contacts')
    .select('id, name, phone, avatar_url')
    .like('phone', '%-group')

  if (error) {
    console.error('Failed to load group contacts:', error.message)
    process.exit(1)
  }

  const groups = contacts ?? []
  let updated = 0
  let unchanged = 0
  let failed = 0

  for (const group of groups) {
    const chat = await fetchGroupChat(group.phone)
    if (!chat) {
      failed += 1
      continue
    }

    const nextName =
      chat.name && !isOpaqueGroupIdentifier(chat.name, group.phone)
        ? chat.name
        : group.name

    const nextAvatarUrl = chat.avatarUrl ?? null
    const shouldUpdate =
      (nextName ?? null) !== (group.name ?? null) ||
      nextAvatarUrl !== (group.avatar_url ?? null)

    if (!shouldUpdate) {
      unchanged += 1
      continue
    }

    const { error: updateError } = await supabase
      .from('contacts')
      .update({
        name: nextName,
        avatar_url: nextAvatarUrl,
      })
      .eq('id', group.id)

    if (updateError) {
      failed += 1
      continue
    }

    updated += 1
  }

  console.log(
    JSON.stringify(
      {
        total: groups.length,
        updated,
        unchanged,
        failed,
      },
      null,
      2
    )
  )
}

await main()
