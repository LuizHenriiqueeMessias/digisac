import { NextRequest, NextResponse } from 'next/server'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { canViewOperations, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type QueueRequestBody = {
  dateKey?: unknown
  groupName?: unknown
  dryRun?: unknown
}

type ReprocessJobPayload = {
  id: string
  state: 'queued' | 'running' | 'completed' | 'failed'
  dateKey: string
  groupName: string | null
  dryRun: boolean
}

type QueueResponsePayload = {
  ok?: boolean
  job?: ReprocessJobPayload
  jobs?: ReprocessJobPayload[]
  error?: string
  reason?: string
}

function normalizeDateKey(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null
  }

  const [year, month, day] = trimmed.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }

  return trimmed
}

function getTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function normalizeGroupName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 180) : null
}

function getWebhookApiBaseUrl(): string {
  return (process.env.DIGISAC_WEBHOOK_API_URL?.trim() || 'https://api.sdrelevate.tech')
    .replace(/\/+$/, '')
}

async function readJsonBody(request: NextRequest): Promise<QueueRequestBody> {
  return request.json().catch(() => ({})) as Promise<QueueRequestBody>
}

async function resolveAuthorizedRequest() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  const [{ data: sessionData }, { data: profile }] = await Promise.all([
    supabase.auth.getSession(),
    supabase
      .from('profiles')
      .select('role, full_name')
      .eq('user_id', user.id)
      .maybeSingle(),
  ])

  const actorRole = resolveAppRole(profile?.role, user.email)
  if (!canViewOperations(actorRole)) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }

  const accessToken = sessionData.session?.access_token
  if (!accessToken) {
    return { error: NextResponse.json({ error: 'Sessao expirada.' }, { status: 401 }) }
  }

  return {
    user,
    profile,
    actorRole,
    accessToken,
  }
}

export async function GET(request: NextRequest) {
  const auth = await resolveAuthorizedRequest()
  if ('error' in auth) {
    return auth.error
  }

  const limit = new URL(request.url).searchParams.get('limit') ?? '12'
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 20_000)

  try {
    const response = await fetch(
      `${getWebhookApiBaseUrl()}/webhook/admin/monday/interactions/reprocess/jobs?limit=${encodeURIComponent(limit)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
        },
        cache: 'no-store',
        signal: controller.signal,
      }
    )

    const payload = await response.json().catch(() => null) as QueueResponsePayload | null
    if (!response.ok || !payload?.ok) {
      return NextResponse.json(
        { error: payload?.reason ?? payload?.error ?? 'Nao foi possivel carregar a fila.' },
        { status: response.status >= 400 && response.status < 600 ? response.status : 502 }
      )
    }

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Nao foi possivel carregar a fila.' },
      { status: 502 }
    )
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function POST(request: NextRequest) {
  const auth = await resolveAuthorizedRequest()
  if ('error' in auth) {
    return auth.error
  }

  const body = await readJsonBody(request)
  const dateKey = normalizeDateKey(body.dateKey) ?? getTodayDateKey()
  const todayDateKey = getTodayDateKey()
  if (dateKey > todayDateKey) {
    return NextResponse.json({ error: 'A data nao pode ser futura.' }, { status: 400 })
  }

  const groupName = normalizeGroupName(body.groupName)
  const dryRun = body.dryRun === true
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 20_000)

  let payload: QueueResponsePayload | null = null
  let responseStatus = 502

  try {
    const response = await fetch(`${getWebhookApiBaseUrl()}/webhook/admin/monday/interactions/reprocess/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dateKey,
        groupName,
        dryRun,
      }),
      cache: 'no-store',
      signal: controller.signal,
    })

    responseStatus = response.status
    payload = await response.json().catch(() => null) as QueueResponsePayload | null
  } catch (error) {
    payload = {
      ok: false,
      error: 'vps_unreachable',
      reason: error instanceof Error ? error.message : String(error),
    }
  } finally {
    clearTimeout(timeoutId)
  }

  const ok = Boolean(payload?.ok && payload.job)
  const adminClient = createAdminClient()
  await writeAuditEvent(adminClient, {
    actor: {
      userId: auth.user.id,
      email: auth.user.email ?? null,
      name: auth.profile?.full_name ?? null,
      role: auth.actorRole,
    },
    action: 'automation.reprocess.job.request',
    entityType: 'monday_interaction_reprocess_job',
    entityId: payload?.job?.id ?? groupName ?? dateKey,
    status: ok ? 'success' : 'failure',
    metadata: {
      dateKey,
      groupName,
      dryRun,
      responseStatus,
      jobId: payload?.job?.id,
      jobState: payload?.job?.state,
      error: payload?.error,
      reason: payload?.reason,
    },
    request: getAuditRequestContext(request),
  })

  if (!ok) {
    return NextResponse.json(
      {
        error: payload?.reason ?? payload?.error ?? 'Nao foi possivel enfileirar agora.',
      },
      { status: responseStatus >= 400 && responseStatus < 600 ? responseStatus : 502 }
    )
  }

  return NextResponse.json(payload, {
    status: 202,
    headers: {
      'Cache-Control': 'no-store',
    },
  })
}
