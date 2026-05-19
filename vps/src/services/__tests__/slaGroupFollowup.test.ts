import { describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/supabase.js', () => ({
  supabaseAdmin: {
    rpc: vi.fn(),
    from: vi.fn(),
  },
}))

import {
  formatGroupFollowupDuration,
  getDeterministicGroupFollowupMinutes,
  pickOfficialGroupContact,
  toZapiPhone,
} from '../slaGroupFollowup.js'

describe('pickOfficialGroupContact', () => {
  const contacts = [
    { id: 'grp-1', name: 'Jaguar 🐆', phone: '1201-group' },
    { id: 'grp-2', name: 'Black Panther 🐈‍⬛', phone: '1202-group' },
    { id: 'grp-4', name: 'Monkey - Elevate', phone: '1204-group' },
  ]

  it('matches official groups even when the stored name includes emoji', () => {
    expect(pickOfficialGroupContact('Jaguar', contacts)?.id).toBe('grp-1')
    expect(pickOfficialGroupContact('Black Panther', contacts)?.id).toBe('grp-2')
  })

  it('matches official groups with fixed suffixes and leaves the old Juda team inactive', () => {
    expect(pickOfficialGroupContact('Monkey', contacts)?.id).toBe('grp-4')
    expect(pickOfficialGroupContact('Juda', contacts)).toBeNull()
  })
})

describe('getDeterministicGroupFollowupMinutes', () => {
  it('always stays inside the configured random window', () => {
    const minutes = getDeterministicGroupFollowupMinutes('conversation-1:2026-04-10T12:00:00Z:0')
    expect(minutes).toBeGreaterThanOrEqual(65)
    expect(minutes).toBeLessThanOrEqual(90)
  })

  it('returns the same value for the same seed', () => {
    expect(getDeterministicGroupFollowupMinutes('seed-1')).toBe(
      getDeterministicGroupFollowupMinutes('seed-1')
    )
  })
})

describe('formatGroupFollowupDuration', () => {
  it('formats the reminder text in hour/minute format', () => {
    expect(formatGroupFollowupDuration(65)).toBe('1h05')
    expect(formatGroupFollowupDuration(90)).toBe('1h30')
    expect(formatGroupFollowupDuration(120)).toBe('2h')
  })
})

describe('toZapiPhone', () => {
  it('keeps the Z-API group suffix used by the app send route', () => {
    expect(toZapiPhone('120363420140630075-group')).toBe('120363420140630075-group')
    expect(toZapiPhone('120363420140630075@g.us')).toBe('120363420140630075-group')
  })
})
