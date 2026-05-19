import { describe, it, expect, vi } from 'vitest'

vi.mock('../../lib/supabase.js', () => ({
  supabaseAdmin: {
    rpc: vi.fn(),
    from: vi.fn(),
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}))

vi.mock('../pushNotification.js', () => ({
  sendSlaAlertPush: vi.fn(),
}))

import { calcBusinessMinutes, isBusinessMinute } from '../sla.js'

// Helper: BRT is UTC-3 fixed (Brazil abolished DST in 2019)
// To get UTC from BRT: add 3 hours
// Monday 2026-03-23 is a Monday

describe('isBusinessMinute', () => {
  it('returns true for Monday 9:00 BRT (12:00 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-23T12:00:00Z'))).toBe(true)
  })
  it('returns false for Monday 8:59 BRT (11:59 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-23T11:59:00Z'))).toBe(false)
  })
  it('returns true for Monday 11:59 BRT (14:59 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-23T14:59:00Z'))).toBe(true)
  })
  it('returns false for Monday 12:00 BRT (15:00 UTC) — lunch starts', () => {
    expect(isBusinessMinute(new Date('2026-03-23T15:00:00Z'))).toBe(false)
  })
  it('returns false for Monday 13:29 BRT (16:29 UTC) — still lunch', () => {
    expect(isBusinessMinute(new Date('2026-03-23T16:29:00Z'))).toBe(false)
  })
  it('returns true for Monday 13:30 BRT (16:30 UTC) — afternoon starts', () => {
    expect(isBusinessMinute(new Date('2026-03-23T16:30:00Z'))).toBe(true)
  })
  it('returns true for Monday 17:59 BRT (20:59 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-23T20:59:00Z'))).toBe(true)
  })
  it('returns false for Monday 18:00 BRT (21:00 UTC) — day ends', () => {
    expect(isBusinessMinute(new Date('2026-03-23T21:00:00Z'))).toBe(false)
  })
  it('returns false for Saturday 10:00 BRT (13:00 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-28T13:00:00Z'))).toBe(false)
  })
  it('returns false for Sunday 10:00 BRT (13:00 UTC)', () => {
    expect(isBusinessMinute(new Date('2026-03-29T13:00:00Z'))).toBe(false)
  })
})

describe('calcBusinessMinutes', () => {
  it('returns 0 when from >= to', () => {
    const t = new Date('2026-03-23T12:00:00Z')
    expect(calcBusinessMinutes(t, t)).toBe(0)
    expect(calcBusinessMinutes(new Date('2026-03-23T13:00:00Z'), t)).toBe(0)
  })

  it('counts 60 minutes within a single morning window', () => {
    // Monday 9:00-10:00 BRT = 12:00-13:00 UTC
    expect(calcBusinessMinutes(
      new Date('2026-03-23T12:00:00Z'),
      new Date('2026-03-23T13:00:00Z')
    )).toBe(60)
  })

  it('counts 180 minutes for a full morning window (9:00-12:00 BRT)', () => {
    expect(calcBusinessMinutes(
      new Date('2026-03-23T12:00:00Z'),
      new Date('2026-03-23T15:00:00Z')
    )).toBe(180)
  })

  it('pauses during lunch: 11:00 to 14:00 BRT = 60 + 30 = 90 business minutes', () => {
    // 11:00 BRT = 14:00 UTC, 14:00 BRT = 17:00 UTC
    // 11:00-12:00 = 60 min, lunch pause, 13:30-14:00 = 30 min = 90 total
    expect(calcBusinessMinutes(
      new Date('2026-03-23T14:00:00Z'),
      new Date('2026-03-23T17:00:00Z')
    )).toBe(90)
  })

  it('counts 0 for a span entirely on Saturday', () => {
    expect(calcBusinessMinutes(
      new Date('2026-03-28T12:00:00Z'),
      new Date('2026-03-28T18:00:00Z')
    )).toBe(0)
  })

  it('counts 0 for a span entirely outside business hours (Monday night)', () => {
    // Monday 22:00-23:00 BRT = Tuesday 01:00-02:00 UTC
    expect(calcBusinessMinutes(
      new Date('2026-03-24T01:00:00Z'),
      new Date('2026-03-24T02:00:00Z')
    )).toBe(0)
  })

  it('Friday 11:50 BRT to Monday 9:50 BRT = 10 + 270 + 50 = 330 business minutes', () => {
    // Friday 2026-03-27, 11:50 BRT = 14:50 UTC
    // Monday 2026-03-30, 9:50 BRT = 12:50 UTC
    // Friday 11:50-12:00 = 10 min, Friday 13:30-18:00 = 270 min, weekend = 0, Monday 9:00-9:50 = 50 min = 330
    expect(calcBusinessMinutes(
      new Date('2026-03-27T14:50:00Z'),
      new Date('2026-03-30T12:50:00Z')
    )).toBe(330)
  })

  it('spans full business day: 9:00-18:00 BRT = 180 + 270 = 450 minutes', () => {
    // Monday 9:00 BRT = 12:00 UTC, 18:00 BRT = 21:00 UTC
    // 9:00-12:00 = 180 min, 13:30-18:00 = 270 min = 450
    expect(calcBusinessMinutes(
      new Date('2026-03-23T12:00:00Z'),
      new Date('2026-03-23T21:00:00Z')
    )).toBe(450)
  })

  it('handles multi-day span: Monday 9:00 to Wednesday 9:00 BRT = 900 minutes', () => {
    // 2 full days = 450 * 2 = 900
    expect(calcBusinessMinutes(
      new Date('2026-03-23T12:00:00Z'),
      new Date('2026-03-25T12:00:00Z')
    )).toBe(900)
  })
})
