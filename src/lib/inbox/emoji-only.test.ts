import { describe, expect, it } from 'vitest'

import { getEmojiOnlyCount, getEmojiOnlyFontSize } from './emoji-only'

describe('getEmojiOnlyCount', () => {
  it('returns 0 for null and undefined', () => {
    expect(getEmojiOnlyCount(null)).toBe(0)
    expect(getEmojiOnlyCount(undefined)).toBe(0)
  })

  it('returns 0 for empty and whitespace-only strings', () => {
    expect(getEmojiOnlyCount('')).toBe(0)
    expect(getEmojiOnlyCount('   ')).toBe(0)
  })

  it('returns 1 for a single emoji', () => {
    expect(getEmojiOnlyCount('👍')).toBe(1)
    expect(getEmojiOnlyCount('😀')).toBe(1)
    expect(getEmojiOnlyCount('🤩')).toBe(1)
  })

  it('returns 2 for two emojis', () => {
    expect(getEmojiOnlyCount('👍😀')).toBe(2)
    expect(getEmojiOnlyCount('🚀🔥')).toBe(2)
  })

  it('returns 3 for three emojis', () => {
    expect(getEmojiOnlyCount('👍😀🎉')).toBe(3)
  })

  it('trims surrounding whitespace before counting', () => {
    expect(getEmojiOnlyCount('  👍  ')).toBe(1)
    expect(getEmojiOnlyCount('\n😀\t')).toBe(1)
  })

  it('treats single whitespace between emoji as still emoji-only', () => {
    expect(getEmojiOnlyCount('👍 😀')).toBe(2)
  })

  it('treats a ZWJ family emoji as a single grapheme', () => {
    // 👨‍👩‍👧 = man + ZWJ + woman + ZWJ + girl
    expect(getEmojiOnlyCount('👨‍👩‍👧')).toBe(1)
  })

  it('treats skin-tone modified emoji as a single grapheme', () => {
    // 👍🏽 = thumbs up + medium skin tone
    expect(getEmojiOnlyCount('👍\u{1F3FD}')).toBe(1)
  })

  it('returns 0 when the message has any text alongside emoji', () => {
    expect(getEmojiOnlyCount('ok 👍')).toBe(0)
    expect(getEmojiOnlyCount('👍 ok')).toBe(0)
    expect(getEmojiOnlyCount('Hello 😀')).toBe(0)
  })

  it('returns 0 for plain text', () => {
    expect(getEmojiOnlyCount('Hello')).toBe(0)
    expect(getEmojiOnlyCount('123')).toBe(0)
    expect(getEmojiOnlyCount('Tudo bem?')).toBe(0)
  })

  it('returns 0 for emoticons made of punctuation', () => {
    expect(getEmojiOnlyCount(':)')).toBe(0)
    expect(getEmojiOnlyCount(':-D')).toBe(0)
  })

  it('returns 0 for messages with mixed emoji + symbols', () => {
    expect(getEmojiOnlyCount('!👍')).toBe(0)
    expect(getEmojiOnlyCount('👍.')).toBe(0)
  })

  it('counts 4 or more emojis correctly (caller decides what to do with the count)', () => {
    expect(getEmojiOnlyCount('👍😀🎉🚀')).toBe(4)
    expect(getEmojiOnlyCount('👍😀🎉🚀🔥')).toBe(5)
  })

  it('handles emoji with variation selector (FE0F)', () => {
    // ❤️ = heart + variation selector
    expect(getEmojiOnlyCount('❤\u{FE0F}')).toBe(1)
  })
})

describe('getEmojiOnlyFontSize', () => {
  it('returns 56 for a single emoji', () => {
    expect(getEmojiOnlyFontSize('👍')).toBe(56)
  })

  it('returns 40 for 2 or 3 emojis', () => {
    expect(getEmojiOnlyFontSize('👍😀')).toBe(40)
    expect(getEmojiOnlyFontSize('👍😀🎉')).toBe(40)
  })

  it('returns null for 4 or more emojis', () => {
    expect(getEmojiOnlyFontSize('👍😀🎉🚀')).toBeNull()
    expect(getEmojiOnlyFontSize('👍😀🎉🚀🔥')).toBeNull()
  })

  it('returns null for empty / null / undefined', () => {
    expect(getEmojiOnlyFontSize('')).toBeNull()
    expect(getEmojiOnlyFontSize(null)).toBeNull()
    expect(getEmojiOnlyFontSize(undefined)).toBeNull()
  })

  it('returns null when message has text mixed with emoji', () => {
    expect(getEmojiOnlyFontSize('ok 👍')).toBeNull()
    expect(getEmojiOnlyFontSize('Hello')).toBeNull()
  })
})
