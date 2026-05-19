import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canManageGroups, resolveAppRole } from '@/lib/auth/roles'
import {
  type GroupCatalogSyncClient,
  syncGroupCatalogFromZapi,
} from '@/lib/groups/zapi-group-sync'
import { normalizeSupportAccountSlug } from '@/lib/support-accounts'
import { getZapiAccountConfig } from '@/lib/zapi/accounts'

type SupportAccountRow = {
  id: string
  slug: string
}

async function readSupportAccountSlug(request: Request): Promise<string | null> {
  try {
    const body = await request.json() as { supportAccountSlug?: unknown } | null
    return typeof body?.supportAccountSlug === 'string'
      ? normalizeSupportAccountSlug(body.supportAccountSlug)
      : null
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (!canManageGroups(resolveAppRole(profile?.role, user.email))) {
    return NextResponse.json({ error: 'Sem permissao para sincronizar grupos.' }, { status: 403 })
  }

  const admin = createAdminClient()
  const { data: supportAccounts, error: supportAccountsError } = await admin
    .from('support_accounts')
    .select('id, slug')

  if (supportAccountsError) {
    return NextResponse.json({ error: supportAccountsError.message }, { status: 500 })
  }

  const requestedSupportAccountSlug = await readSupportAccountSlug(request)
  const accountsToSync = requestedSupportAccountSlug
    ? ((supportAccounts ?? []) as SupportAccountRow[]).filter(
        (account) => account.slug === requestedSupportAccountSlug
      )
    : (supportAccounts ?? []) as SupportAccountRow[]

  if (requestedSupportAccountSlug && accountsToSync.length === 0) {
    return NextResponse.json({ error: 'Conta de atendimento nao encontrada.' }, { status: 404 })
  }

  const accountResults = []
  const totals = {
    totalFromZapi: 0,
    insertedCount: 0,
    updatedCount: 0,
    skippedCount: 0,
  }

  for (const account of accountsToSync) {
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

    totals.totalFromZapi += result.totalFromZapi
    totals.insertedCount += result.insertedCount
    totals.updatedCount += result.updatedCount
    totals.skippedCount += result.skippedCount
    accountResults.push({ slug: account.slug, ...result })
  }

  return NextResponse.json({
    ...totals,
    accounts: accountResults,
  })
}
