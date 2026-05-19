export const INBOX_ID_FILTER_CHUNK_SIZE = 200

export function chunkInboxIds<T>(
  values: T[],
  size = INBOX_ID_FILTER_CHUNK_SIZE
): T[][] {
  if (values.length === 0) {
    return []
  }

  const safeSize = Number.isFinite(size) && size > 0 ? Math.trunc(size) : INBOX_ID_FILTER_CHUNK_SIZE
  const chunks: T[][] = []

  for (let start = 0; start < values.length; start += safeSize) {
    chunks.push(values.slice(start, start + safeSize))
  }

  return chunks
}
