import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { processMondayInteractionChecks } from '../services/mondayInteractionChecks.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

const summary = await processMondayInteractionChecks({
  force: true,
  dryRun: false,
})

console.log(JSON.stringify(summary, null, 2))
