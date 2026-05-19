import { describe, expect, it } from 'vitest'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'
import {
  SUPPORT_ACCOUNT_ACCESS_OPTIONS,
  getSupportAccountQueryIds,
  getSupportAccountSharedLookupIds,
  getSupportAccountAccessLabel,
  getSupportScopedSquads,
  getSupportAccountBySlug,
  isAllowedForSelectedSupportAccount,
} from './support-accounts'

describe('isAllowedForSelectedSupportAccount', () => {
  it('allows only rows from the selected support account', () => {
    expect(
      isAllowedForSelectedSupportAccount(
        DEFAULT_SUPPORT_ACCOUNT_ID,
        'Cliente WhatsApp',
        DEFAULT_SUPPORT_ACCOUNT_ID
      )
    ).toBe(true)

    expect(
      isAllowedForSelectedSupportAccount(
        TIKTOK_SUPPORT_ACCOUNT_ID,
        'Petala - Tiktok Shop',
        TIKTOK_SUPPORT_ACCOUNT_ID
      )
    ).toBe(true)

    expect(
      isAllowedForSelectedSupportAccount(
        ADSCALE_SUPPORT_ACCOUNT_ID,
        'Cliente ADSCALE',
        ADSCALE_SUPPORT_ACCOUNT_ID
      )
    ).toBe(true)
  })

  it('blocks TikTok and WhatsApp rows when ADSCALE is selected', () => {
    expect(
      isAllowedForSelectedSupportAccount(
        TIKTOK_SUPPORT_ACCOUNT_ID,
        'Cliente ADSCALE',
        ADSCALE_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)
    expect(
      isAllowedForSelectedSupportAccount(
        DEFAULT_SUPPORT_ACCOUNT_ID,
        'Cliente WhatsApp',
        ADSCALE_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)
  })

  it('keeps ADSCALE-named legacy rows out of the TikTok catalog', () => {
    expect(
      isAllowedForSelectedSupportAccount(
        TIKTOK_SUPPORT_ACCOUNT_ID,
        'ADSCALE - Operacao IA',
        TIKTOK_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)

    expect(
      isAllowedForSelectedSupportAccount(
        TIKTOK_SUPPORT_ACCOUNT_ID,
        'Popo Baby - Tiktok Shop Elevate',
        TIKTOK_SUPPORT_ACCOUNT_ID
      )
    ).toBe(true)
  })

  it('allows shared general groups from any support account', () => {
    for (const selectedSupportAccountId of [
      DEFAULT_SUPPORT_ACCOUNT_ID,
      TIKTOK_SUPPORT_ACCOUNT_ID,
      ADSCALE_SUPPORT_ACCOUNT_ID,
    ]) {
      expect(
        isAllowedForSelectedSupportAccount(
          TIKTOK_SUPPORT_ACCOUNT_ID,
          'ELEVATE ECOM | ADSCALE -> Todo Mundo',
          selectedSupportAccountId
        )
      ).toBe(true)
      expect(
        isAllowedForSelectedSupportAccount(
          ADSCALE_SUPPORT_ACCOUNT_ID,
          'Grupo Next - Geral',
          selectedSupportAccountId
        )
      ).toBe(true)
    }
  })

  it('keeps TikTok/Fox named rows out of the Elevate support inbox even if a legacy webhook stores them there', () => {
    expect(
      isAllowedForSelectedSupportAccount(
        DEFAULT_SUPPORT_ACCOUNT_ID,
        'FOX - TTS PRO TEAM',
        DEFAULT_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)

    expect(
      isAllowedForSelectedSupportAccount(
        DEFAULT_SUPPORT_ACCOUNT_ID,
        'Popo Baby - Tiktok Shop Elevate',
        DEFAULT_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)

    expect(
      isAllowedForSelectedSupportAccount(
        DEFAULT_SUPPORT_ACCOUNT_ID,
        'Fox Atendimento',
        DEFAULT_SUPPORT_ACCOUNT_ID
      )
    ).toBe(false)
  })

  it('queries only the selected support account', () => {
    expect(getSupportAccountQueryIds(DEFAULT_SUPPORT_ACCOUNT_ID)).toEqual([
      DEFAULT_SUPPORT_ACCOUNT_ID,
    ])
    expect(getSupportAccountQueryIds(ADSCALE_SUPPORT_ACCOUNT_ID)).toEqual([
      ADSCALE_SUPPORT_ACCOUNT_ID,
    ])
    expect(getSupportAccountQueryIds(TIKTOK_SUPPORT_ACCOUNT_ID)).toEqual([
      TIKTOK_SUPPORT_ACCOUNT_ID,
    ])
  })

  it('can expand lookups when a shared group may live under another support account', () => {
    expect(getSupportAccountSharedLookupIds(ADSCALE_SUPPORT_ACCOUNT_ID)).toEqual([
      ADSCALE_SUPPORT_ACCOUNT_ID,
      DEFAULT_SUPPORT_ACCOUNT_ID,
      TIKTOK_SUPPORT_ACCOUNT_ID,
    ])
  })

  it('resolves the ADSCALE support account by slug', () => {
    expect(getSupportAccountBySlug('adscale')).toMatchObject({
      id: ADSCALE_SUPPORT_ACCOUNT_ID,
      slug: 'adscale',
      name: 'ADSCALE',
    })
  })

  it('exposes login support tabs for all separate operations', () => {
    expect(SUPPORT_ACCOUNT_ACCESS_OPTIONS.map((account) => account.accessLabel)).toEqual([
      'Suporte Elevate',
      'Suporte TikTok',
      'Suporte Adscale',
    ])
    expect(getSupportAccountAccessLabel(ADSCALE_SUPPORT_ACCOUNT_ID)).toBe('Suporte Adscale')
  })

  it('keeps support-specific squads out of the wrong inbox selector', () => {
    const squads = [
      { id: 'monkey', name: 'Monkey' },
      { id: 'fox', name: 'Fox' },
      { id: 'tiktok', name: 'TikTok' },
      { id: 'adscale', name: 'ADSCALE' },
    ]

    expect(getSupportScopedSquads(squads, DEFAULT_SUPPORT_ACCOUNT_ID).map((squad) => squad.name)).toEqual([
      'Monkey',
    ])
    expect(getSupportScopedSquads(squads, TIKTOK_SUPPORT_ACCOUNT_ID).map((squad) => squad.name)).toEqual([
      'Fox',
      'TikTok',
    ])
    expect(getSupportScopedSquads(squads, ADSCALE_SUPPORT_ACCOUNT_ID).map((squad) => squad.name)).toEqual([
      'ADSCALE',
    ])
  })
})
