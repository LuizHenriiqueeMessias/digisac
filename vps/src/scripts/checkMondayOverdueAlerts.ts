import path from 'node:path'
import { config as loadEnv } from 'dotenv'
import { previewMondayOverdueAlerts } from '../services/mondayOverdueAlerts.js'

loadEnv()
loadEnv({ path: path.resolve(process.cwd(), '..', '.env.local') })

function compactItem(item: Awaited<ReturnType<typeof previewMondayOverdueAlerts>>['newOverdue'][number]) {
  return {
    itemId: item.itemId,
    itemName: item.itemName,
    boardId: item.boardId,
    boardName: item.boardName,
    folderName: item.folderName,
    groupName: item.groupContact.name,
    groupPhone: item.groupContact.phone,
    statusText: item.statusText,
    dueDateText: item.dueDateText,
    priorityText: item.priorityText,
    itemUrl: item.itemUrl,
  }
}

const preview = await previewMondayOverdueAlerts()

console.log(JSON.stringify({
  bootstrapInitialized: preview.bootstrapInitialized,
  scannedBoards: preview.scannedBoards,
  routedBoards: preview.routedBoards,
  trackedItems: preview.trackedItems,
  newOverdueCount: preview.newOverdue.length,
  resolvedCount: preview.resolved.length,
  newCompletedCount: preview.newCompleted.length,
  completionBaselinedCount: preview.completionBaselined.length,
  newOverdue: preview.newOverdue.map(compactItem),
  resolved: preview.resolved.map(compactItem),
  newCompleted: preview.newCompleted.map(compactItem),
  completionBaselined: preview.completionBaselined.map(compactItem),
}, null, 2))
