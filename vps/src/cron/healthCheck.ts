import cron from 'node-cron'
import { checkZApiHealth } from '../services/health.js'

export function startHealthCheckCron(): void {
  // Every 15 minutes: "*/15 * * * *"
  cron.schedule('*/15 * * * *', async () => {
    await checkZApiHealth()
  })
}
