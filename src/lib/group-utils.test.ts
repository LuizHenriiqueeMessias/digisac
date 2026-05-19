import { describe, expect, it } from 'vitest'
import { getSafeAvatarUrl } from './group-utils'

describe('getSafeAvatarUrl', () => {
  it('rejects empty and literal null avatar values', () => {
    expect(getSafeAvatarUrl(null)).toBeNull()
    expect(getSafeAvatarUrl('')).toBeNull()
    expect(getSafeAvatarUrl(' null ')).toBeNull()
    expect(getSafeAvatarUrl('undefined')).toBeNull()
  })

  it('keeps usable avatar urls', () => {
    expect(getSafeAvatarUrl(' https://pps.whatsapp.net/avatar.jpg ')).toBe(
      'https://pps.whatsapp.net/avatar.jpg'
    )
    expect(getSafeAvatarUrl('/avatars/group.jpg')).toBe('/avatars/group.jpg')
  })

  it('rejects non-url garbage', () => {
    expect(getSafeAvatarUrl('not-a-url')).toBeNull()
  })
})
