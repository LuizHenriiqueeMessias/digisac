export interface AnimatedWebpMetadata {
  isAnimated: boolean
  loopCount: number | null
  totalDurationMs: number
}

function readChunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0
  )
}

export function parseAnimatedWebpMetadata(source: ArrayBuffer | Uint8Array): AnimatedWebpMetadata {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source)

  if (bytes.length < 12 || readChunkType(bytes, 0) !== 'RIFF' || readChunkType(bytes, 8) !== 'WEBP') {
    return {
      isAnimated: false,
      loopCount: null,
      totalDurationMs: 0,
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 12
  let isAnimated = false
  let loopCount: number | null = null
  let totalDurationMs = 0

  while (offset + 8 <= bytes.length) {
    const chunkType = readChunkType(bytes, offset)
    const chunkSize = view.getUint32(offset + 4, true)
    const chunkStart = offset + 8
    const chunkEnd = chunkStart + chunkSize

    if (chunkEnd > bytes.length) {
      break
    }

    if (chunkType === 'ANIM' && chunkSize >= 6) {
      isAnimated = true
      loopCount = view.getUint16(chunkStart + 4, true)
    } else if (chunkType === 'ANMF' && chunkSize >= 16) {
      isAnimated = true
      totalDurationMs +=
        bytes[chunkStart + 12] |
        (bytes[chunkStart + 13] << 8) |
        (bytes[chunkStart + 14] << 16)
    }

    offset = chunkEnd + (chunkSize % 2)
  }

  return {
    isAnimated,
    loopCount,
    totalDurationMs,
  }
}

export function getStickerRestartDelayMs(metadata: AnimatedWebpMetadata): number | null {
  if (!metadata.isAnimated || !metadata.totalDurationMs || !metadata.loopCount || metadata.loopCount <= 0) {
    return null
  }

  return Math.max(metadata.totalDurationMs * metadata.loopCount, 800)
}
