import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { buildApp } from './server.js'
import { startHealthCheckCron } from './cron/healthCheck.js'
import { startSlaCheckerCron } from './cron/slaChecker.js'
import { startOutboundRetryCron } from './cron/outboundRetry.js'
import { startWebhookRetryCron } from './cron/webhookRetry.js'
import { startZapiReconciliationCron } from './cron/zapiReconciliation.js'
import { startMondayOverdueAlertsCron } from './cron/mondayOverdueAlerts.js'
import { startMondayInteractionChecksCron } from './cron/mondayInteractionChecks.js'
import { startAutomationHealthAlertsCron } from './cron/automationHealthAlerts.js'
import { startGroupRoutingIntegrityCron } from './cron/groupRoutingIntegrity.js'
import { startMondayInteractionReprocessQueueCron } from './cron/mondayInteractionReprocessQueue.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const PORT = Number(process.env.PORT) || 3001

function readBooleanEnv(value: string | undefined): boolean | null {
  const normalized = value?.trim().toLowerCase()
  if (!normalized) return null
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return null
}

export function shouldRunCronTasks(env = process.env): boolean {
  const explicit = readBooleanEnv(env.WEBHOOK_RUN_CRONS)
  if (explicit !== null) {
    return explicit
  }

  return !env.NODE_APP_INSTANCE || env.NODE_APP_INSTANCE === '0'
}

function startCronTasks(app: Awaited<ReturnType<typeof buildApp>>) {
  startHealthCheckCron()
  app.log.info('Health-check cron started (every 15 minutes)')
  startSlaCheckerCron()
  app.log.info(
    {
      groupFollowupsEnabled: process.env.ENABLE_SLA_GROUP_FOLLOWUPS === 'true',
    },
    'SLA checker cron started (every 1 minute)'
  )
  startOutboundRetryCron()
  app.log.info('Outbound retry cron started (every 1 minute)')
  startWebhookRetryCron()
  app.log.info('Webhook retry cron started (every 1 minute)')
  startZapiReconciliationCron()
  app.log.info('Z-API reconciliation cron started (every 5 minutes)')
  startMondayOverdueAlertsCron()
  app.log.info(
    {
      mondayOverdueAlertsEnabled: process.env.ENABLE_MONDAY_OVERDUE_ALERTS === 'true',
      cronExpression: process.env.MONDAY_OVERDUE_ALERT_CRON ?? '*/1 * * * *',
    },
    'Monday overdue alerts cron started'
  )
  startMondayInteractionChecksCron()
  app.log.info(
    {
      mondayInteractionChecksEnabled: process.env.ENABLE_MONDAY_INTERACTION_CHECKS === 'true',
      cronExpression: process.env.MONDAY_INTERACTION_CHECK_CRON ?? '*/15 8-18 * * 1,3,5',
    },
    'Monday interaction checks cron started'
  )
  startAutomationHealthAlertsCron()
  app.log.info(
    {
      automationHealthAlertsEnabled: process.env.ENABLE_AUTOMATION_HEALTH_ALERTS !== 'false',
      cronExpression: process.env.AUTOMATION_HEALTH_ALERT_CRON ?? '*/15 * * * *',
      groupName: process.env.AUTOMATION_HEALTH_ALERT_GROUP_NAME ?? 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
    },
    'Automation health alerts cron started'
  )
  startGroupRoutingIntegrityCron()
  app.log.info(
    {
      groupRoutingIntegrityEnabled: process.env.ENABLE_GROUP_ROUTING_INTEGRITY_AUDIT !== 'false',
      cronExpression: process.env.GROUP_ROUTING_INTEGRITY_CRON ?? '10 7 * * *',
    },
    'Group routing integrity cron started'
  )
  startMondayInteractionReprocessQueueCron()
  app.log.info(
    {
      mondayInteractionReprocessQueueEnabled: process.env.ENABLE_MONDAY_INTERACTION_REPROCESS_QUEUE !== 'false',
      cronExpression: process.env.MONDAY_INTERACTION_REPROCESS_QUEUE_CRON ?? '* * * * *',
    },
    'Monday interaction reprocess queue cron started'
  )
}

async function main() {
  const app = await buildApp()
  await app.listen({ port: PORT, host: '0.0.0.0' })

  if (shouldRunCronTasks()) {
    startCronTasks(app)
  } else {
    app.log.info(
      {
        nodeAppInstance: process.env.NODE_APP_INSTANCE ?? null,
      },
      'Cron tasks skipped on secondary worker'
    )
  }
}

main().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
