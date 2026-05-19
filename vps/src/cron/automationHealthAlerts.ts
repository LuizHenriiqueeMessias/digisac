import cron from 'node-cron'
import {
  getAutomationHealthAlertCronExpression,
  isAutomationHealthAlertsEnabled,
  processAutomationHealthAlerts,
} from '../services/automationHealthAlerts.js'

export function startAutomationHealthAlertsCron(): void {
  cron.schedule(getAutomationHealthAlertCronExpression(), async () => {
    try {
      if (!isAutomationHealthAlertsEnabled()) {
        return
      }

      const result = await processAutomationHealthAlerts()
      if (result.sent || result.findings.length > 0) {
        console.info('[automation-health-alerts] checked', {
          sent: result.sent,
          findings: result.findings.length,
          skippedReason: result.skippedReason,
          destinationName: result.destinationName,
        })
      }
    } catch (error) {
      console.error('Automation health alerts cron error:', error)
    }
  })
}
