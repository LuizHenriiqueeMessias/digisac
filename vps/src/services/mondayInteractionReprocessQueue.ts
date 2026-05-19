import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '../lib/supabase.js'
import type { Json } from '../types/database.js'
import {
  processMondayInteractionChecks,
  type MondayInteractionCheckSummary,
} from './mondayInteractionChecks.js'

export type MondayInteractionReprocessJobState =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'

export type MondayInteractionReprocessRequester = {
  userId: string
  email: string | null
  name: string | null
  role: string
}

export type MondayInteractionReprocessJob = {
  id: string
  auditEventId: string
  state: MondayInteractionReprocessJobState
  dateKey: string
  groupName: string | null
  dryRun: boolean
  requestedByName: string | null
  requestedByEmail: string | null
  createdAt: string
  queuedAt: string | null
  startedAt: string | null
  completedAt: string | null
  summary: MondayInteractionCheckSummary | null
  reason: string | null
}

type AuditEventJobRow = {
  id: string
  entity_id: string | null
  created_at: string
  status: string
  metadata: unknown | null
}

type JobMetadata = {
  state?: unknown
  dateKey?: unknown
  groupName?: unknown
  dryRun?: unknown
  queuedAt?: unknown
  startedAt?: unknown
  completedAt?: unknown
  requestedByName?: unknown
  requestedByEmail?: unknown
  summary?: unknown
  reason?: unknown
  attempts?: unknown
}

export const MONDAY_INTERACTION_REPROCESS_JOB_ACTION =
  'integration.monday.interaction_reprocess_job'

const STALE_RUNNING_AFTER_MINUTES = 30

function getObjectMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function getMetadataText(value: JobMetadata, key: keyof JobMetadata): string | null {
  const field = value[key]
  return typeof field === 'string' && field.trim() ? field.trim() : null
}

function getMetadataBoolean(value: JobMetadata, key: keyof JobMetadata): boolean {
  return value[key] === true
}

function getMetadataNumber(value: JobMetadata, key: keyof JobMetadata): number {
  const field = value[key]
  return typeof field === 'number' && Number.isFinite(field) ? field : 0
}

function getJobState(value: unknown): MondayInteractionReprocessJobState {
  if (value === 'running' || value === 'completed' || value === 'failed') {
    return value
  }

  return 'queued'
}

function normalizeMetadata(row: AuditEventJobRow): JobMetadata {
  return getObjectMetadata(row.metadata) as JobMetadata
}

function asJsonRecord(value: Record<string, unknown>): Record<string, Json> {
  return value as Record<string, Json>
}

function normalizeSummary(value: unknown): MondayInteractionCheckSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  return value as MondayInteractionCheckSummary
}

function mapJobRow(row: AuditEventJobRow): MondayInteractionReprocessJob {
  const metadata = normalizeMetadata(row)

  return {
    id: row.entity_id ?? row.id,
    auditEventId: row.id,
    state: getJobState(metadata.state),
    dateKey: getMetadataText(metadata, 'dateKey') ?? '',
    groupName: getMetadataText(metadata, 'groupName'),
    dryRun: getMetadataBoolean(metadata, 'dryRun'),
    requestedByName: getMetadataText(metadata, 'requestedByName'),
    requestedByEmail: getMetadataText(metadata, 'requestedByEmail'),
    createdAt: row.created_at,
    queuedAt: getMetadataText(metadata, 'queuedAt'),
    startedAt: getMetadataText(metadata, 'startedAt'),
    completedAt: getMetadataText(metadata, 'completedAt'),
    summary: normalizeSummary(metadata.summary),
    reason: getMetadataText(metadata, 'reason'),
  }
}

function isStaleRunningJob(metadata: JobMetadata, now: Date): boolean {
  if (getJobState(metadata.state) !== 'running') {
    return false
  }

  const startedAt = getMetadataText(metadata, 'startedAt')
  if (!startedAt) {
    return true
  }

  const startedAtMs = Date.parse(startedAt)
  if (!Number.isFinite(startedAtMs)) {
    return true
  }

  const ageMinutes = Math.floor((now.getTime() - startedAtMs) / 60000)
  return ageMinutes > STALE_RUNNING_AFTER_MINUTES
}

async function updateJobMetadata(
  row: AuditEventJobRow,
  metadata: Record<string, unknown>,
  status: 'success' | 'failure'
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('audit_events')
    .update({
      status,
      metadata: asJsonRecord(metadata),
    })
    .eq('id', row.id)

  if (error) {
    throw error
  }
}

export async function enqueueMondayInteractionReprocessJob(params: {
  requester: MondayInteractionReprocessRequester
  dateKey: string
  groupName: string | null
  dryRun: boolean
}): Promise<MondayInteractionReprocessJob> {
  const now = new Date().toISOString()
  const jobId = randomUUID()
  const metadata = asJsonRecord({
    state: 'queued',
    dateKey: params.dateKey,
    groupName: params.groupName,
    dryRun: params.dryRun,
    queuedAt: now,
    requestedByUserId: params.requester.userId,
    requestedByEmail: params.requester.email,
    requestedByName: params.requester.name,
    requestedByRole: params.requester.role,
    attempts: 0,
  })

  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .insert({
      actor_user_id: params.requester.userId,
      actor_email: params.requester.email,
      actor_name: params.requester.name,
      actor_role: params.requester.role,
      action: MONDAY_INTERACTION_REPROCESS_JOB_ACTION,
      entity_type: 'monday_interaction_reprocess_job',
      entity_id: jobId,
      status: 'success',
      metadata,
    })
    .select('id, entity_id, created_at, status, metadata')
    .single()

  if (error) {
    throw error
  }

  return mapJobRow(data as AuditEventJobRow)
}

export async function listMondayInteractionReprocessJobs(
  limit = 12
): Promise<MondayInteractionReprocessJob[]> {
  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('id, entity_id, created_at, status, metadata')
    .eq('action', MONDAY_INTERACTION_REPROCESS_JOB_ACTION)
    .order('created_at', { ascending: false })
    .limit(Math.max(1, Math.min(50, Math.trunc(limit))))

  if (error) {
    throw error
  }

  return ((data ?? []) as AuditEventJobRow[]).map(mapJobRow)
}

export async function processQueuedMondayInteractionReprocessJobs(options: {
  limit?: number
  now?: Date
} = {}): Promise<{ processed: number; failed: number }> {
  const now = options.now ?? new Date()
  const limit = Math.max(1, Math.min(5, Math.trunc(options.limit ?? 1)))
  const { data, error } = await supabaseAdmin
    .from('audit_events')
    .select('id, entity_id, created_at, status, metadata')
    .eq('action', MONDAY_INTERACTION_REPROCESS_JOB_ACTION)
    .order('created_at', { ascending: true })
    .limit(100)

  if (error) {
    throw error
  }

  const runnableJobs = ((data ?? []) as AuditEventJobRow[])
    .filter((row) => {
      const metadata = normalizeMetadata(row)
      const state = getJobState(metadata.state)
      return state === 'queued' || isStaleRunningJob(metadata, now)
    })
    .slice(0, limit)

  let processed = 0
  let failed = 0

  for (const row of runnableJobs) {
    const metadata = normalizeMetadata(row)
    const dateKey = getMetadataText(metadata, 'dateKey')
    if (!dateKey) {
      await updateJobMetadata(
        row,
        {
          ...metadata,
          state: 'failed',
          completedAt: new Date().toISOString(),
          reason: 'dateKey ausente no job.',
        },
        'failure'
      )
      failed += 1
      processed += 1
      continue
    }

    const startedAt = new Date().toISOString()
    const attempts = getMetadataNumber(metadata, 'attempts') + 1
    await updateJobMetadata(
      row,
      {
        ...metadata,
        state: 'running',
        startedAt,
        completedAt: null,
        reason: null,
        attempts,
      },
      'success'
    )

    try {
      const groupName = getMetadataText(metadata, 'groupName')
      const dryRun = getMetadataBoolean(metadata, 'dryRun')
      const summary = await processMondayInteractionChecks({
        dateKey,
        force: true,
        dryRun,
        groupFilter: groupName ? [groupName] : [],
      })
      const hasFailures = summary.failures > 0
      await updateJobMetadata(
        row,
        {
          ...metadata,
          state: hasFailures ? 'failed' : 'completed',
          startedAt,
          completedAt: new Date().toISOString(),
          attempts,
          summary,
          reason: hasFailures ? `${summary.failures} falha(s) no processamento.` : null,
        },
        hasFailures ? 'failure' : 'success'
      )

      if (hasFailures) {
        failed += 1
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await updateJobMetadata(
        row,
        {
          ...metadata,
          state: 'failed',
          startedAt,
          completedAt: new Date().toISOString(),
          attempts,
          reason,
        },
        'failure'
      )
      failed += 1
    }

    processed += 1
  }

  return { processed, failed }
}
