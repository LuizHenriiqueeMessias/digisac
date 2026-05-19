import { describe, expect, it } from 'vitest'
import { getStickerRestartDelayMs, parseAnimatedWebpMetadata } from './sticker-media'

function makeChunk(type: string, payload: number[]): number[] {
  const bytes = Array.from(type).map((char) => char.charCodeAt(0))
  const size = payload.length

  bytes.push(
    size & 0xff,
    (size >> 8) & 0xff,
    (size >> 16) & 0xff,
    (size >> 24) & 0xff,
    ...payload
  )

  if (size % 2 === 1) {
    bytes.push(0)
  }

  return bytes
}

function makeAnimatedWebp(loopCount: number, durations: number[]): Uint8Array {
  const animPayload = [0, 0, 0, 0, loopCount & 0xff, (loopCount >> 8) & 0xff]
  const frameChunks = durations.flatMap((duration) => makeChunk('ANMF', [
    0, 0, 0, 0,
    0, 0, 0, 0,
    0, 0, 0, 0,
    duration & 0xff,
    (duration >> 8) & 0xff,
    (duration >> 16) & 0xff,
    0,
  ]))
  const webpPayload = [
    ...makeChunk('ANIM', animPayload),
    ...frameChunks,
  ]
  const riffSize = 4 + webpPayload.length

  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46,
    riffSize & 0xff,
    (riffSize >> 8) & 0xff,
    (riffSize >> 16) & 0xff,
    (riffSize >> 24) & 0xff,
    0x57, 0x45, 0x42, 0x50,
    ...webpPayload,
  ])
}

describe('sticker-media', () => {
  it('returns non-animated metadata for invalid payloads', () => {
    expect(parseAnimatedWebpMetadata(new Uint8Array([1, 2, 3]).buffer)).toEqual({
      isAnimated: false,
      loopCount: null,
      totalDurationMs: 0,
    })
  })

  it('parses animated webp loop count and total duration', () => {
    const metadata = parseAnimatedWebpMetadata(makeAnimatedWebp(2, [120, 180]))

    expect(metadata).toEqual({
      isAnimated: true,
      loopCount: 2,
      totalDurationMs: 300,
    })
    expect(getStickerRestartDelayMs(metadata)).toBe(800)
  })

  it('does not force manual restart when the sticker already loops infinitely', () => {
    const metadata = parseAnimatedWebpMetadata(makeAnimatedWebp(0, [250, 250]))

    expect(metadata.loopCount).toBe(0)
    expect(getStickerRestartDelayMs(metadata)).toBeNull()
  })
})
