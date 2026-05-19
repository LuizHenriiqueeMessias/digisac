import cron from 'node-cron'
import { processQueuedMondayInteractionReprocessJobs } from '../services/mondayInteractionReprocessQueue.js'

const DEFAULT_MONDAY_REPROCESS_QUEUE_CRON = '* * * * *'
const SAO_PAULO_TIME_ZONE = 'America/Sao_Paulo'

export function isMondayInteractionReprocessQueueEnabled(): boolean {
  const value = process.env.ENABLE_MONDAY_INTERACTION_REPROCESS_QUEUE?.trim().toLowerCase()
  if (!value) {
    return true
  }

  return ['1', 'true', 'yes', 'on'].includes(value)
}

export function startMondayInteractionReprocessQueueCron(): void {
  const expression =
    process.env.MONDAY_INTERACTION_REPROCESS_QUEUE_CRON?.trim() ||
    DEFAULT_MONDAY_REPROCESS_QUEUE_CRON

  cron.schedule(
    expression,
    async () => {
      if (!isMondayInteractionReprocessQueueEnabled()) {
        return
      }

      try {
        const result = await processQueuedMondayInteractionReprocessJobs()
        if (result.processed > 0) {
          console.info('[monday-reprocess-queue] processed', result)
        }
      } catch (error) {
        console.error('Monday interaction reprocess queue cron error:', error)
      }
    },
    {
      timezone: SAO_PAULO_TIME_ZONE,
    }
  )
}
