/**
 * Detects whether a message body consists entirely of emoji (no readable
 * text) and returns the count of distinct emoji graphemes.
 *
 * Used by MessageBubble to render WhatsApp-style "jumbomoji" for short
 * emoji-only messages (1 → very large, 2-3 → large, 4+ → normal size).
 *
 * Returns 0 for strings that contain any non-emoji, non-whitespace
 * character. The check intentionally excludes plain digits, letters,
 * punctuation, and symbols so that e.g. "123" or "ok 👍" stays at
 * normal size.
 *
 * Emoji ZWJ sequences (👨‍👩‍👧, 👍🏽) count as a single grapheme thanks to
 * Intl.Segmenter when available. The plain-array fallback for older
 * runtimes will overcount ZWJ sequences but stays correct for the
 * common single-emoji and 2-3 simple-emoji cases.
 */
export function getEmojiOnlyCount(text: string | null | undefined): number {
  if (!text) return 0
  const trimmed = text.trim()
  if (!trimmed) return 0

  // Allowed characters when checking "only emoji":
  // - Extended_Pictographic: the main emoji set
  // - U+200D: zero-width joiner (composes 👨‍👩‍👧)
  // - U+FE0F: variation selector (emoji presentation)
  // - Emoji_Modifier: skin-tone modifiers (U+1F3FB-1F3FF)
  // - Whitespace: a single space between two emoji is still emoji-only
  const emojiOnlyRegex =
    /^[\s\p{Extended_Pictographic}\u{200d}\u{fe0f}\p{Emoji_Modifier}]+$/u

  if (!emojiOnlyRegex.test(trimmed)) return 0

  // Count graphemes (Intl.Segmenter treats ZWJ sequences as one).
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
    return [...segmenter.segment(trimmed)].filter((g) => g.segment.trim() !== '').length
  }

  // Plain Array.from fallback (overcounts ZWJ but correct for simple cases).
  return Array.from(trimmed.replace(/\s/g, '')).length
}

/**
 * Returns the inline pixel size to apply to a message body when it should
 * render as jumbomoji. Returns null if the message should keep its default
 * font size (4+ emojis or any non-emoji content).
 */
export function getEmojiOnlyFontSize(text: string | null | undefined): number | null {
  const count = getEmojiOnlyCount(text)
  if (count === 1) return 56
  if (count === 2 || count === 3) return 40
  return null
}
