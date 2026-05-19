import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { supabaseAdmin } from '../lib/supabase.js'
import {
  ensureMondayRealtimeCompletionWebhook,
} from '../services/mondayOverdueAlerts.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

function readMetadataStringValue(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }

  return null
}

const cutoffDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()
const { data, error } = await supabaseAdmin
  .from('audit_events')
  .select('created_at, metadata')
  .eq('action', 'integration.monday.command')
  .eq('status', 'success')
  .gte('created_at', cutoffDate)
  .order('created_at', { ascending: false })
  .limit(2000)

if (error) {
  throw error
}

const uniqueBoards = new Map<string, string | null>()

for (const row of data ?? []) {
  const metadata = row.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    continue
  }

  const boardId = readMetadataStringValue((metadata as Record<string, unknown>).mondayBoardId)
  const boardName = readMetadataStringValue((metadata as Record<string, unknown>).mondayBoardName)

  if (!boardId || uniqueBoards.has(boardId)) {
    continue
  }

  uniqueBoards.set(boardId, boardName)
}

const results: Array<{ boardId: string; boardName: string | null; status: string; webhookId: string | null; url: string | null }> = []

for (const [boardId, boardName] of uniqueBoards) {
  const result = await ensureMondayRealtimeCompletionWebhook(boardId)
  results.push({
    boardId,
    boardName,
    status: result.status,
    webhookId: result.webhookId,
    url: result.url,
  })
}

console.log(JSON.stringify({
  boardCount: results.length,
  results,
}, null, 2))
