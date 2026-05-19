import cron from 'node-cron'
import { processRetryableOutboundMessageJobs } from '../services/outboundMessageQueue.js'

let isRunning = false

export function startOutboundRetryCron(): void {
  cron.schedule('* * * * *', async () => {
    if (isRunning) {
      return
    }

    isRunning = true
    try {
      const result = await processRetryableOutboundMessageJobs(25)
      if (result.claimed > 0) {
        console.log('[outbound-retry] processed retryable jobs', result)
      }
    } catch (err) {
      console.error('Outbound retry cron error:', err)
    } finally {
      isRunning = false
    }
  })
}
