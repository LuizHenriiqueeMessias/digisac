import { NextRequest, NextResponse } from 'next/server'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { canViewOperations, resolveAppRole } from '@/lib/auth/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type AlertTestPayload = {
  ok?: boolean
  result?: {
    sent?: boolean
    destinationName?: string | null
    destinationPhone?: string | null
    findings?: unknown[]
    skippedReason?: string | null
  }
  error?: string
  reason?: string
}

function getWebhookApiBaseUrl(): string {
  return (process.env.DIGISAC_WEBHOOK_API_URL?.trim() || 'https://api.sdrelevate.tech')
    .replace(/\/+$/, '')
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const accessToken = sessionData.session?.access_token
  if (!accessToken) {
    return NextResponse.json({ error: 'Sessao expirada.' }, { status: 401 })
  }

  let payload: AlertTestPayload | null = null
  let responseStatus = 502

  try {
    const response = await fetch(`${getWebhookApiBaseUrl()}/webhook/admin/automation-health-alerts/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })
    responseStatus = response.status
    payload = await response.json().catch(() => null) as AlertTestPayload | null
  } catch (error) {
    payload = {
      ok: false,
      error: 'vps_unreachable',
      reason: error instanceof Error ? error.message : String(error),
    }
  }

  const ok = Boolean(payload?.ok)
  await writeAuditEvent(createAdminClient(), {
    actor: {
      userId: user.id,
      email: user.email ?? null,
      name: profile?.full_name ?? null,
      role: actorRole,
    },
    action: 'automation.health_alert_test.request',
    entityType: 'automation_health_alert_test',
    entityId: user.id,
    status: ok ? 'success' : 'failure',
    metadata: {
      responseStatus,
      sent: payload?.result?.sent,
      destinationName: payload?.result?.destinationName,
      destinationPhone: payload?.result?.destinationPhone,
      findings: payload?.result?.findings?.length,
      skippedReason: payload?.result?.skippedReason,
      error: payload?.error,
      reason: payload?.reason,
    },
    request: getAuditRequestContext(request),
  })

  if (!ok) {
    return NextResponse.json(
      {
        error: payload?.reason ?? payload?.error ?? 'Nao foi possivel enviar o alerta de teste.',
      },
      { status: responseStatus >= 400 && responseStatus < 600 ? responseStatus : 502 }
    )
  }

  return NextResponse.json(payload, {
    headers: {
      'Cache-Control': 'no-store',
    },
  })
}
