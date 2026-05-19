import cron from 'node-cron'
import { processRetryableWebhookEvents } from '../services/webhookEventLog.js'

let isRunning = false

export function startWebhookRetryCron(): void {
  cron.schedule('* * * * *', async () => {
    if (isRunning) {
      return
    }

    isRunning = true
    try {
      const result = await processRetryableWebhookEvents(25)
      if (result.claimed > 0) {
        console.log('[webhook-retry] processed retryable events', result)
      }
    } catch (err) {
      console.error('Webhook retry cron error:', err)
    } finally {
      isRunning = false
    }
  })
}
