import cron from 'node-cron'
import { runZapiReconciliation } from '../services/zapiReconciliation.js'

let isRunning = false

export function startZapiReconciliationCron(): void {
  if (process.env.ENABLE_ZAPI_RECONCILIATION === 'false') {
    console.log('[zapi-reconciliation] disabled by ENABLE_ZAPI_RECONCILIATION=false')
    return
  }

  cron.schedule('*/5 * * * *', async () => {
    if (isRunning) {
      return
    }

    isRunning = true
    try {
      const result = await runZapiReconciliation()
      const hasWork = result.accounts.some(
        (account) =>
          account.queueSeen > 0 ||
          account.queueFailed > 0 ||
          account.findingsCount > 0
      )

      if (hasWork) {
        console.log('[zapi-reconciliation] completed', result)
      }
    } catch (err) {
      console.error('Z-API reconciliation cron error:', err)
    } finally {
      isRunning = false
    }
  })
}
