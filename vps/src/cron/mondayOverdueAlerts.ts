import cron from 'node-cron'
import {
  isMondayOverdueAlertsEnabled,
  processMondayOverdueAlerts,
} from '../services/mondayOverdueAlerts.js'

const DEFAULT_MONDAY_OVERDUE_ALERT_CRON = '*/1 * * * *'

let isRunning = false

export function startMondayOverdueAlertsCron(): void {
  const expression =
    process.env.MONDAY_OVERDUE_ALERT_CRON?.trim() || DEFAULT_MONDAY_OVERDUE_ALERT_CRON

  cron.schedule(expression, async () => {
    if (isRunning) {
      return
    }

    isRunning = true
    try {
      if (isMondayOverdueAlertsEnabled()) {
        await processMondayOverdueAlerts()
      }
    } catch (error) {
      console.error('Monday overdue alerts cron error:', error)
    } finally {
      isRunning = false
    }
  })
}
