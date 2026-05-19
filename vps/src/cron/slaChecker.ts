import cron from 'node-cron'
import { checkSlaAlerts } from '../services/sla.js'
import { isSlaGroupFollowupEnabled, processSlaGroupFollowups } from '../services/slaGroupFollowup.js'

export function startSlaCheckerCron(): void {
  // Every minute: check for conversations that need SLA alerts
  cron.schedule('* * * * *', async () => {
    try {
      await checkSlaAlerts()
      if (isSlaGroupFollowupEnabled()) {
        await processSlaGroupFollowups()
      }
    } catch (err) {
      console.error('SLA checker cron error:', err)
    }
  })
}
