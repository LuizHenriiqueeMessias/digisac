import cron from 'node-cron'
import {
  isMondayInteractionChecksEnabled,
  processMondayInteractionChecks,
} from '../services/mondayInteractionChecks.js'

const DEFAULT_MONDAY_INTERACTION_CHECK_CRON = '*/15 8-18 * * 1,3,5'
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'

export function startMondayInteractionChecksCron(): void {
  const expression =
    process.env.MONDAY_INTERACTION_CHECK_CRON?.trim() || DEFAULT_MONDAY_INTERACTION_CHECK_CRON

  cron.schedule(
    expression,
    async () => {
      try {
        if (isMondayInteractionChecksEnabled()) {
          const summary = await processMondayInteractionChecks()
          if (!summary.skippedReason && (summary.updatedItems > 0 || summary.failures > 0)) {
            console.info('[monday-interaction-check] processed', summary)
          }
        }
      } catch (error) {
        console.error('Monday interaction checks cron error:', error)
      }
    },
    {
      timezone: SAO_PAULO_TIME_ZONE,
    }
  )
}
