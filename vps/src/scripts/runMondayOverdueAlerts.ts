import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { processMondayOverdueAlerts } from '../services/mondayOverdueAlerts.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

await processMondayOverdueAlerts()
console.log('monday-overdue-process-ok')
