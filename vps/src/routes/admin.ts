import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { supabaseAdmin } from '../lib/supabase.js'
import { recordIntegrationAuditEvent } from '../services/integrationAudit.js'
import {
  processMondayInteractionChecks,
  provisionMondayInteractionSchedule,
  removeMondayInteractionSchedule,
  type MondayInteractionCheckSummary,
  type MondayInteractionScheduleProvisionSummary,
  type MondayInteractionScheduleRemovalSummary,
} from '../services/mondayInteractionChecks.js'
import { processAutomationHealthAlerts } from '../services/automationHealthAlerts.js'
import {
  enqueueMondayInteractionReprocessJob,
  listMondayInteractionReprocessJobs,
} from '../services/mondayInteractionReprocessQueue.js'

type AdminProfileRow = {
  role: string | null
  full_name: string | null
}

type AutomationRequester = {
  userId: string
  email: string | null
  name: string | null
  role: 'admin' | 'supervisor' | 'leader' | 'agent'
}

type ReprocessMondayInteractionBody = {
  dateKey?: unknown
  groupName?: unknown
  dryRun?: unknown
}

type ProvisionMondayInteractionBody = {
  boardId?: unknown
  groupName?: unknown
  groupPhone?: unknown
  dryRun?: unknown
}

type RemoveMondayInteractionBody = ProvisionMondayInteractionBody

type ListReprocessJobsQuery = {
  limit?: unknown
}

const SUPERVISOR_EMAILS = new Set([
  'viniciusberteloni@gmail.com',
  'milenadepaulasantiago@gmail.com',
  'lucasepho@gmail.com',
  'lucas.202312005@unilasalle.edu.br',
  'elevateecomadm@gmail.com',
  'isabelleneri9@gmail.com',
  'daviaguiar@gmail.com',
])

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function normalizeRole(role: string | null | undefined, email: string | null | undefined): AutomationRequester['role'] {
  const normalizedRole = normalizeText(role).replace(/[\s_-]+/g, '')
  const normalizedEmail = normalizeText(email)

  if (['admin', 'administrador', 'administrator', 'master', 'owner', 'dono'].includes(normalizedRole)) {
    return 'admin'
  }

  if (['supervisor', 'supervisora'].includes(normalizedRole) || SUPERVISOR_EMAILS.has(normalizedEmail)) {
    return 'supervisor'
  }

  if (['leader', 'lider', 'lead'].includes(normalizedRole)) {
    return 'leader'
  }

  return 'agent'
}

function readBearerToken(request: FastifyRequest): string | null {
  const authorization = request.headers.authorization
  if (!authorization) {
    return null
  }

  const match = authorization.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() || null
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

function toSaoPauloDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

function normalizeGroupName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }

  return trimmed.slice(0, 180)
}

function normalizeGroupPhone(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null
  }

  const trimmed = String(value).trim()
  return trimmed ? trimmed.slice(0, 80) : null
}

function normalizeBoardId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null
  }

  const trimmed = String(value).trim()
  return trimmed ? trimmed.slice(0, 40) : null
}

function normalizeListLimit(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.min(50, Math.max(1, Math.trunc(parsed))) : 12
}

async function resolveAutomationRequester(token: string): Promise<AutomationRequester | null> {
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token)
  const user = userData?.user

  if (userError || !user) {
    return null
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('role, full_name')
    .eq('user_id', user.id)
    .maybeSingle()

  if (profileError) {
    throw profileError
  }

  const typedProfile = profile as AdminProfileRow | null
  return {
    userId: user.id,
    email: user.email ?? null,
    name: typedProfile?.full_name ?? null,
    role: normalizeRole(typedProfile?.role, user.email ?? null),
  }
}

async function recordReprocessAudit(params: {
  requester: AutomationRequester
  status: 'success' | 'failure'
  dateKey: string
  groupName: string | null
  dryRun: boolean
  summary?: MondayInteractionCheckSummary | null
  reason?: string
}) {
  await recordIntegrationAuditEvent({
    action: 'integration.monday.interaction_reprocess',
    status: params.status,
    entityType: 'monday_interaction_reprocess',
    entityId: params.groupName ?? params.dateKey,
    metadata: {
      requestedByUserId: params.requester.userId,
      requestedByEmail: params.requester.email,
      requestedByName: params.requester.name,
      requestedByRole: params.requester.role,
      dateKey: params.dateKey,
      groupName: params.groupName,
      dryRun: params.dryRun,
      scannedRoutes: params.summary?.scannedRoutes,
      scannedGroups: params.summary?.scannedGroups,
      matchedInteractions: params.summary?.matchedInteractions,
      updatedItems: params.summary?.updatedItems,
      failures: params.summary?.failures,
      reason: params.reason,
    },
  })
}

async function recordProvisionAudit(params: {
  requester: AutomationRequester
  status: 'success' | 'failure'
  boardId: string
  groupName: string
  dryRun: boolean
  summary?: MondayInteractionScheduleProvisionSummary | null
  reason?: string
}) {
  await recordIntegrationAuditEvent({
    action: 'integration.monday.interaction_provision',
    status: params.status,
    entityType: 'monday_interaction_provision',
    entityId: `${params.boardId}:${params.groupName}`,
    metadata: {
      requestedByUserId: params.requester.userId,
      requestedByEmail: params.requester.email,
      requestedByName: params.requester.name,
      requestedByRole: params.requester.role,
      boardId: params.boardId,
      groupName: params.groupName,
      dryRun: params.dryRun,
      targetGroupId: params.summary?.targetGroupId,
      targetGroupTitle: params.summary?.targetGroupTitle,
      candidateDates: params.summary?.candidateDates,
      createdItems: params.summary?.createdItems.length,
      skippedItems: params.summary?.skippedItems.length,
      failures: params.summary?.failures,
      failureReasons: params.summary?.failureReasons,
      reason: params.reason,
    },
  })
}

async function recordRemovalAudit(params: {
  requester: AutomationRequester
  status: 'success' | 'failure'
  boardId: string
  groupName: string
  dryRun: boolean
  summary?: MondayInteractionScheduleRemovalSummary | null
  reason?: string
}) {
  await recordIntegrationAuditEvent({
    action: 'integration.monday.interaction_deprovision',
    status: params.status,
    entityType: 'monday_interaction_deprovision',
    entityId: `${params.boardId}:${params.groupName}`,
    metadata: {
      requestedByUserId: params.requester.userId,
      requestedByEmail: params.requester.email,
      requestedByName: params.requester.name,
      requestedByRole: params.requester.role,
      boardId: params.boardId,
      groupName: params.groupName,
      dryRun: params.dryRun,
      candidateDates: params.summary?.candidateDates,
      archivedItems: params.summary?.archivedItems.length,
      skippedItems: params.summary?.skippedItems.length,
      failures: params.summary?.failures,
      failureReasons: params.summary?.failureReasons,
      reason: params.reason,
    },
  })
}

export const adminRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post('/automation-health-alerts/test', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (requester.role !== 'admin' && requester.role !== 'supervisor') {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    try {
      const result = await processAutomationHealthAlerts({ test: true })
      await recordIntegrationAuditEvent({
        action: 'integration.automation.health_alert',
        status: result.sent ? 'success' : 'failure',
        entityType: 'automation_health_alert_test',
        entityId: requester.userId,
        metadata: {
          requestedByUserId: requester.userId,
          requestedByEmail: requester.email,
          requestedByName: requester.name,
          requestedByRole: requester.role,
          sent: result.sent,
          skippedReason: result.skippedReason,
          destinationName: result.destinationName,
          destinationPhone: result.destinationPhone,
          findings: result.findings.length,
        },
      })

      return reply.code(result.sent ? 200 : 422).send({
        ok: result.sent,
        result,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      request.log.error({ err: error }, 'automation health alert test failed')
      await recordIntegrationAuditEvent({
        action: 'integration.automation.health_alert',
        status: 'failure',
        entityType: 'automation_health_alert_test',
        entityId: requester.userId,
        metadata: {
          requestedByUserId: requester.userId,
          requestedByEmail: requester.email,
          requestedByName: requester.name,
          requestedByRole: requester.role,
          reason,
        },
      })

      return reply.code(500).send({
        ok: false,
        error: 'alert_test_failed',
        reason,
      })
    }
  })

  fastify.get('/monday/interactions/reprocess/jobs', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (requester.role !== 'admin' && requester.role !== 'supervisor') {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    const query = (request.query ?? {}) as ListReprocessJobsQuery
    const limit = normalizeListLimit(query.limit)
    const jobs = await listMondayInteractionReprocessJobs(limit)

    return reply.code(200).send({
      ok: true,
      jobs,
    })
  })

  fastify.post('/monday/interactions/reprocess/jobs', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (requester.role !== 'admin' && requester.role !== 'supervisor') {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    const body = (request.body ?? {}) as ReprocessMondayInteractionBody
    const dateKey = normalizeDateKey(body.dateKey) ?? toSaoPauloDateKey()
    const groupName = normalizeGroupName(body.groupName)
    const dryRun = body.dryRun === true

    try {
      const job = await enqueueMondayInteractionReprocessJob({
        requester,
        dateKey,
        groupName,
        dryRun,
      })

      return reply.code(202).send({
        ok: true,
        job,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      request.log.error({ err: error, dateKey, groupName, dryRun }, 'monday interaction reprocess job enqueue failed')
      return reply.code(500).send({
        ok: false,
        error: 'job_enqueue_failed',
        reason,
      })
    }
  })

  fastify.post('/monday/interactions/provision', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (!['admin', 'supervisor', 'leader'].includes(requester.role)) {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    const body = (request.body ?? {}) as ProvisionMondayInteractionBody
    const boardId = normalizeBoardId(body.boardId)
    const groupName = normalizeGroupName(body.groupName)
    const groupPhone = normalizeGroupPhone(body.groupPhone)
    const dryRun = body.dryRun === true

    if (!boardId || !groupName) {
      return reply.code(400).send({
        ok: false,
        error: 'invalid_payload',
        reason: 'Informe boardId e groupName.',
      })
    }

    try {
      const summary = await provisionMondayInteractionSchedule({
        boardId,
        groupName,
        groupPhone,
        dryRun,
      })

      await recordProvisionAudit({
        requester,
        status: summary.failures > 0 ? 'failure' : 'success',
        boardId,
        groupName,
        dryRun,
        summary,
      })

      return reply.code(summary.failures > 0 ? 207 : 200).send({
        ok: summary.failures === 0,
        boardId,
        groupName,
        dryRun,
        summary,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await recordProvisionAudit({
        requester,
        status: 'failure',
        boardId,
        groupName,
        dryRun,
        reason,
      })

      request.log.error({ err: error, boardId, groupName, dryRun }, 'monday interaction provision failed')
      return reply.code(500).send({
        ok: false,
        error: 'provision_failed',
        reason,
      })
    }
  })

  fastify.post('/monday/interactions/remove', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (!['admin', 'supervisor', 'leader'].includes(requester.role)) {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    const body = (request.body ?? {}) as RemoveMondayInteractionBody
    const boardId = normalizeBoardId(body.boardId)
    const groupName = normalizeGroupName(body.groupName)
    const dryRun = body.dryRun === true

    if (!boardId || !groupName) {
      return reply.code(400).send({
        ok: false,
        error: 'invalid_payload',
        reason: 'Informe boardId e groupName.',
      })
    }

    try {
      const summary = await removeMondayInteractionSchedule({
        boardId,
        groupName,
        dryRun,
      })

      await recordRemovalAudit({
        requester,
        status: summary.failures > 0 ? 'failure' : 'success',
        boardId,
        groupName,
        dryRun,
        summary,
      })

      return reply.code(summary.failures > 0 ? 207 : 200).send({
        ok: summary.failures === 0,
        boardId,
        groupName,
        dryRun,
        summary,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await recordRemovalAudit({
        requester,
        status: 'failure',
        boardId,
        groupName,
        dryRun,
        reason,
      })

      request.log.error({ err: error, boardId, groupName, dryRun }, 'monday interaction removal failed')
      return reply.code(500).send({
        ok: false,
        error: 'removal_failed',
        reason,
      })
    }
  })

  fastify.post('/monday/interactions/reprocess', async (request, reply) => {
    const token = readBearerToken(request)
    if (!token) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    const requester = await resolveAutomationRequester(token)
    if (!requester) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' })
    }

    if (requester.role !== 'admin' && requester.role !== 'supervisor') {
      return reply.code(403).send({ ok: false, error: 'forbidden' })
    }

    const body = (request.body ?? {}) as ReprocessMondayInteractionBody
    const dateKey = normalizeDateKey(body.dateKey) ?? toSaoPauloDateKey()
    const groupName = normalizeGroupName(body.groupName)
    const dryRun = body.dryRun === true

    try {
      const summary = await processMondayInteractionChecks({
        dateKey,
        force: true,
        dryRun,
        groupFilter: groupName ? [groupName] : [],
      })

      await recordReprocessAudit({
        requester,
        status: summary.failures > 0 ? 'failure' : 'success',
        dateKey,
        groupName,
        dryRun,
        summary,
      })

      return reply.code(200).send({
        ok: true,
        dateKey,
        groupName,
        dryRun,
        summary,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await recordReprocessAudit({
        requester,
        status: 'failure',
        dateKey,
        groupName,
        dryRun,
        reason,
      })

      request.log.error({ err: error, dateKey, groupName, dryRun }, 'monday interaction reprocess failed')
      return reply.code(500).send({
        ok: false,
        error: 'reprocess_failed',
        reason,
      })
    }
  })
}
