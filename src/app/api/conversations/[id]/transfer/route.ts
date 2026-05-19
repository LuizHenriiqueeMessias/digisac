import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAuditRequestContext, writeAuditEvent } from '@/lib/audit/audit-log'
import { resolveAppRole } from '@/lib/auth/roles'
import { broadcastConversationTransferredToSquads } from '@/lib/inbox/conversation-transfer'
import { createClient } from '@/lib/supabase/server'
import {
  canTransferClientToSquad,
  getHeadTransferTargetForSquadName,
  getHeadTransferTargetsForEmail,
  normalizeHeadTransferSquadName,
  type HeadTransferTarget,
} from '@/lib/inbox/head-transfer'

interface TransferConversationPayload {
  targetSquadName?: string
}

type SquadRow = {
  id: string
  name: string
}

async function getCurrentUserAppRole(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  userEmail: string | null | undefined
) {
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', userId)
    .maybeSingle()

  return resolveAppRole(profile?.role, userEmail)
}

async function getCurrentUserProfile(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
) {
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', userId)
    .maybeSingle()

  return profile
}

async function fetchSquads(admin: ReturnType<typeof createAdminClient>): Promise<SquadRow[]> {
  const { data: squads, error } = await admin
    .from('squads')
    .select('id, name')
    .order('name')

  if (error) {
    throw error
  }

  return squads ?? []
}

function buildTransferTargetsForUser(
  squads: SquadRow[],
  userEmail: string | null | undefined,
  userRole: string
): HeadTransferTarget[] {
  if (userRole === 'admin') {
    return squads.map((squad) => {
      const configuredTarget = getHeadTransferTargetForSquadName(squad.name)

      return configuredTarget ?? {
        squadName: squad.name,
        headName: 'Administrador',
        email: userEmail ?? '',
      }
    })
  }

  return getHeadTransferTargetsForEmail(userEmail).filter((target) =>
    squads.some(
      (squad) =>
        normalizeHeadTransferSquadName(squad.name) === normalizeHeadTransferSquadName(target.squadName)
    )
  )
}

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  const userRole = await getCurrentUserAppRole(supabase, user.id, user.email)

  try {
    const squads = await fetchSquads(admin)
    const targets = buildTransferTargetsForUser(squads, user.email, userRole)

    return NextResponse.json({ targets })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao carregar grupos.' },
      { status: 500 }
    )
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => ({} as TransferConversationPayload))
  const targetSquadName = body.targetSquadName?.trim()
  const actorProfile = await getCurrentUserProfile(supabase, user.id)
  const userRole = resolveAppRole(actorProfile?.role, user.email)
  const isAdminUser = userRole === 'admin'

  if (!targetSquadName) {
    return NextResponse.json({ error: 'Grupo de destino nao informado.' }, { status: 400 })
  }

  if (!isAdminUser && !canTransferClientToSquad(user.email, targetSquadName)) {
    return NextResponse.json({ error: 'Sem permissao para mover este cliente.' }, { status: 403 })
  }

  const { id: conversationId } = await params
  const admin = createAdminClient()

  const { data: conversation, error: conversationError } = await admin
    .from('conversations')
    .select('id, squad_id, contact_id')
    .eq('id', conversationId)
    .single()

  if (conversationError || !conversation) {
    return NextResponse.json({ error: 'Conversa nao encontrada.' }, { status: 404 })
  }

  const normalizedTargetName = normalizeHeadTransferSquadName(targetSquadName)
  let squads: SquadRow[]

  try {
    squads = await fetchSquads(admin)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erro ao carregar grupos.' },
      { status: 500 }
    )
  }

  const allowedSquadNames = isAdminUser
    ? null
    : new Set(
        getHeadTransferTargetsForEmail(user.email).map((target) =>
          normalizeHeadTransferSquadName(target.squadName)
        )
      )

  const targetSquad = squads.find((squad) => {
    const normalizedSquadName = normalizeHeadTransferSquadName(squad.name)
    return (
      normalizedSquadName === normalizedTargetName &&
      (isAdminUser || allowedSquadNames?.has(normalizedSquadName))
    )
  })

  if (!targetSquad) {
    return NextResponse.json({ error: 'Grupo de destino nao encontrado.' }, { status: 400 })
  }

  if (conversation.squad_id === targetSquad.id) {
    await admin
      .from('contacts')
      .update({ default_squad_id: targetSquad.id })
      .eq('id', conversation.contact_id)

    await writeAuditEvent(admin, {
      actor: {
        userId: user.id,
        email: user.email,
        name: actorProfile?.full_name,
        role: userRole,
      },
      action: 'conversation.transferred',
      entityType: 'conversation',
      entityId: conversation.id,
      conversationId: conversation.id,
      squadId: targetSquad.id,
      metadata: {
        contactId: conversation.contact_id,
        fromSquadId: conversation.squad_id,
        toSquadId: targetSquad.id,
        toSquadName: targetSquad.name,
        changed: false,
      },
      request: getAuditRequestContext(request),
    })

    return NextResponse.json({
      success: true,
      conversationId: conversation.id,
      squadId: targetSquad.id,
      squadName: targetSquad.name,
      changed: false,
    })
  }

  const [{ error: contactError }, { error: transferError }] = await Promise.all([
    admin
      .from('contacts')
      .update({ default_squad_id: targetSquad.id })
      .eq('id', conversation.contact_id),
    admin
      .from('conversations')
      .update({ squad_id: targetSquad.id })
      .eq('id', conversation.id),
  ])

  if (contactError || transferError) {
    return NextResponse.json(
      { error: contactError?.message ?? transferError?.message ?? 'Erro ao mover cliente.' },
      { status: 500 }
    )
  }

  const transferPayload = {
    conversation_id: conversation.id,
    from_squad_id: conversation.squad_id,
    to_squad_id: targetSquad.id,
  }

  await broadcastConversationTransferredToSquads(
    [conversation.squad_id, targetSquad.id],
    transferPayload
  )

  await writeAuditEvent(admin, {
    actor: {
      userId: user.id,
      email: user.email,
      name: actorProfile?.full_name,
      role: userRole,
    },
    action: 'conversation.transferred',
    entityType: 'conversation',
    entityId: conversation.id,
    conversationId: conversation.id,
    squadId: targetSquad.id,
    metadata: {
      contactId: conversation.contact_id,
      fromSquadId: conversation.squad_id,
      toSquadId: targetSquad.id,
      toSquadName: targetSquad.name,
      changed: true,
    },
    request: getAuditRequestContext(request),
  })

  return NextResponse.json({
    success: true,
    conversationId: conversation.id,
    squadId: targetSquad.id,
    squadName: targetSquad.name,
    changed: true,
  })
}
