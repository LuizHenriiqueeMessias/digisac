import cron from 'node-cron'
import { processGroupRoutingIntegrityAudit } from '../services/groupRoutingIntegrity.js'

const DEFAULT_GROUP_ROUTING_INTEGRITY_CRON = '10 7 * * *'
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'

export function isGroupRoutingIntegrityAuditEnabled(): boolean {
  const value = process.env.ENABLE_GROUP_ROUTING_INTEGRITY_AUDIT?.trim().toLowerCase()
  if (!value) {
    return true
  }

  return ['1', 'true', 'yes', 'on'].includes(value)
}

export function startGroupRoutingIntegrityCron(): void {
  const expression =
    process.env.GROUP_ROUTING_INTEGRITY_CRON?.trim() || DEFAULT_GROUP_ROUTING_INTEGRITY_CRON

  cron.schedule(
    expression,
    async () => {
      if (!isGroupRoutingIntegrityAuditEnabled()) {
        return
      }

      try {
        const summary = await processGroupRoutingIntegrityAudit()
        if (summary.issueCount > 0) {
          console.warn('[group-routing-integrity] issues detected', summary)
        }
      } catch (error) {
        console.error('Group routing integrity cron error:', error)
      }
    },
    {
      timezone: SAO_PAULO_TIME_ZONE,
    }
  )
}
