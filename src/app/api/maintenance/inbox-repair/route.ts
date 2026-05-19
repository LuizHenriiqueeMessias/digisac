import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  syncGroupCatalogFromZapi,
  type GroupCatalogSyncClient,
} from '@/lib/groups/zapi-group-sync'
import { getZapiAccountConfig } from '@/lib/zapi/accounts'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type RepairRow = {
  scanned_conversations?: number | null
  activity_updates?: number | null
  conversation_account_updates?: number | null
  message_account_updates?: number | null
}

type SupportAccountRow = {
  id: string
  slug: string
}

function isAuthorizedMaintenanceRequest(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim()
  const authorization = request.headers.get('authorization') ?? ''

  if (cronSecret && authorization === `Bearer ${cronSecret}`) {
    return true
  }

  if (request.headers.get('x-vercel-cron') === '1') {
    return true
  }

  return process.env.NODE_ENV !== 'production'
}

function parseBatchLimit(request: Request): number {
  const { searchParams } = new URL(request.url)
  const rawLimit = Number(searchParams.get('limit') ?? '700')
  return Number.isFinite(rawLimit)
    ? Math.min(2000, Math.max(50, Math.trunc(rawLimit)))
    : 700
}

async function runActivityRepair(
  admin: ReturnType<typeof createAdminClient>,
  batchLimit: number
): Promise<Required<RepairRow>> {
  const { data, error } = await admin.rpc('repair_open_conversation_activity', {
    batch_limit: batchLimit,
  })

  if (error) {
    throw error
  }

  const row = (Array.isArray(data) ? data[0] : data) as RepairRow | null

  return {
    scanned_conversations: row?.scanned_conversations ?? 0,
    activity_updates: row?.activity_updates ?? 0,
    conversation_account_updates: row?.conversation_account_updates ?? 0,
    message_account_updates: row?.message_account_updates ?? 0,
  }
}

function shouldSyncGroupCatalogs(now = new Date()): boolean {
  return now.getUTCMinutes() % 30 === 0
}

async function runGroupCatalogRepair(admin: ReturnType<typeof createAdminClient>) {
  const { data: supportAccounts, error } = await admin
    .from('support_accounts')
    .select('id, slug')
    .eq('is_active', true)

  if (error) {
    throw error
  }

  const results = []

  for (const account of (supportAccounts ?? []) as SupportAccountRow[]) {
    if (!getZapiAccountConfig(account.slug)) {
      continue
    }

    const result = await syncGroupCatalogFromZapi(
      admin as unknown as GroupCatalogSyncClient,
      fetch,
      {
        supportAccountId: account.id,
        supportAccountSlug: account.slug,
      }
    )

    results.push({ slug: account.slug, ...result })
  }

  return results
}

export async function GET(request: Request) {
  if (!isAuthorizedMaintenanceRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  const batchLimit = parseBatchLimit(request)

  try {
    const activity = await runActivityRepair(admin, batchLimit)
    const groupCatalogs = shouldSyncGroupCatalogs()
      ? await runGroupCatalogRepair(admin)
      : []

    return NextResponse.json({
      ok: true,
      activity,
      groupCatalogs,
    })
  } catch (error) {
    console.error('[maintenance/inbox-repair] failed', error)
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : 'Erro ao reparar inbox.',
      },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  return GET(request)
}
