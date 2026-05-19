import fs from 'node:fs'
import path from 'node:path'

const quickLruPath = path.join(process.cwd(), 'node_modules', '@alloc', 'quick-lru', 'index.js')
const corruptMarker = 'encodeURI, entriesAscending (debugger)'

try {
  if (!fs.existsSync(quickLruPath)) {
    process.exit(0)
  }

  const current = fs.readFileSync(quickLruPath, 'utf8')
  if (!current.includes(corruptMarker)) {
    process.exit(0)
  }

  const repaired = current.replace(new RegExp(`\\r?\\n${corruptMarker}\\r?\\n?$`), '\n')
  fs.writeFileSync(quickLruPath, repaired, 'utf8')
  console.log('[postinstall] repaired corrupted @alloc/quick-lru installation')
} catch (error) {
  console.warn('[postinstall] unable to inspect @alloc/quick-lru:', error)
}
