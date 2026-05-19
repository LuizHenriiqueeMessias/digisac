import { processGroupRoutingIntegrityAudit } from '../services/groupRoutingIntegrity.js'

const summary = await processGroupRoutingIntegrityAudit()
console.log(JSON.stringify(summary, null, 2))
