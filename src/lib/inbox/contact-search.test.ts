import { describe, expect, it } from 'vitest'
import { findMatchingContactIds } from './contact-search'
import {
  ADSCALE_SUPPORT_ACCOUNT_ID,
  DEFAULT_SUPPORT_ACCOUNT_ID,
  TIKTOK_SUPPORT_ACCOUNT_ID,
} from '@/lib/zapi/accounts'

function makeContactSearchClient(
  rows: Array<{
    id: string
    name: string | null
    phone: string | null
    support_account_id?: string | null
  }>
) {
  const queryLog: Array<{ column: string; pattern: string; supportAccountIds: string[] | null }> = []

  function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function likePatternMatches(pattern: string, value: string): boolean {
    let source = ''

    for (let index = 0; index < pattern.length; index += 1) {
      const character = pattern[index]

      if (character === '\\' && index + 1 < pattern.length) {
        source += escapeRegExp(pattern[index + 1])
        index += 1
        continue
      }

      if (character === '%') {
        source += '.*'
        continue
      }

      if (character === '_') {
        source += '.'
        continue
      }

      source += escapeRegExp(character)
    }

    return new RegExp(`^${source}$`, 'iu').test(value)
  }

  return {
    from: () => ({
      select: () => {
        const state: {
          supportAccountIds: string[] | null
          column: 'name' | 'phone' | null
          pattern: string | null
        } = {
          supportAccountIds: null,
          column: null,
          pattern: null,
        }
        const builder = {
          eq: (column: string, value: string) => {
            if (column === 'support_account_id') {
              state.supportAccountIds = [value]
            }
            return builder
          },
          in: (column: string, values: string[]) => {
            if (column === 'support_account_id') {
              state.supportAccountIds = values
            }
            return builder
          },
          ilike: (column: 'name' | 'phone', pattern: string) => {
            state.column = column
            state.pattern = pattern
            return builder
          },
          limit: async (limit: number) => {
            const needle = (state.pattern ?? '')
              .replace(/^%|%$/g, '')
              .replace(/\\([\\%_])/g, '$1')
              .toLowerCase()
            queryLog.push({
              column: state.column ?? 'name',
              pattern: needle,
              supportAccountIds: state.supportAccountIds,
            })

            return {
              data: rows
                .filter((row) =>
                  state.supportAccountIds
                    ? state.supportAccountIds.includes(row.support_account_id ?? '')
                    : true
                )
                .filter((row) =>
                  likePatternMatches(state.pattern ?? '', String(row[state.column ?? 'name'] ?? ''))
                )
                .slice(0, limit),
              error: null,
            }
          },
        }

        return builder
      },
    }),
    queryLog,
  }
}

describe('findMatchingContactIds', () => {
  it('uses database candidate filters instead of scanning every contact page', async () => {
    const rows = [
      Array.from({ length: 1000 }, (_, index) => ({
        id: `contact-${index + 1}`,
        name: `Contato ${index + 1}`,
        phone: `550000000${index + 1}`,
      })),
      [
        {
          id: 'target-contact',
          name: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
          phone: '120363393714918621-group',
        },
      ],
    ].flat()
    const supabase = makeContactSearchClient(rows)

    await expect(findMatchingContactIds(supabase as never, 'Elevate Ecom')).resolves.toEqual([
      'target-contact',
    ])
    expect(supabase.queryLog.some((query) => query.pattern === 'elevate ecom')).toBe(true)
  })

  it('matches contact names even when users omit spaces and separators', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'contact-elevate-ecom',
        name: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        phone: '120363000000000000-group',
      },
      {
        id: 'contact-other',
        name: 'Black Panther',
        phone: '120363111111111111-group',
      },
    ])

    await expect(findMatchingContactIds(supabase as never, 'elevateecom')).resolves.toEqual([
      'contact-elevate-ecom',
    ])
  })

  it('keeps the regular accent-insensitive partial search working', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'contact-doce',
        name: 'Doce Trama - Mercado Livre',
        phone: '120363222222222222-group',
      },
    ])

    await expect(findMatchingContactIds(supabase as never, 'doce trama')).resolves.toEqual([
      'contact-doce',
    ])
  })

  it('matches accented contact names when users type without accents', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'petala-mercado-livre',
        name: 'Pétala - Mercado Livre',
        phone: '120363407389192606-group',
        support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
      },
      {
        id: 'petala-tiktok-duplicate',
        name: 'Pétala - Mercado Livre + Tiktok Shop',
        phone: '120363407389192606-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(supabase as never, 'petala', DEFAULT_SUPPORT_ACCOUNT_ID)
    ).resolves.toEqual(['petala-mercado-livre'])
  })

  it('can restrict matches to the selected support account', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'contact-wa',
        name: 'Elevate Prime',
        phone: '120363333333333333-group',
        support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
      },
      {
        id: 'contact-tt',
        name: 'Elevate Prime TikTok',
        phone: '120363444444444444-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(
        supabase as never,
        'elevate',
        TIKTOK_SUPPORT_ACCOUNT_ID
      )
    ).resolves.toEqual(['contact-tt'])
  })

  it('does not find TikTok groups from the WhatsApp support search', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'petala-marketplace-tiktok',
        name: 'Petala - Mercado Livre + Tiktok Shop',
        phone: '120363407389192606-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
      {
        id: 'pure-tiktok',
        name: 'Petala - Tiktok Shop',
        phone: '120363444444444444-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(supabase as never, 'petala', DEFAULT_SUPPORT_ACCOUNT_ID)
    ).resolves.toEqual([])
  })

  it('does not find ADSCALE contacts from a different support account', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'legacy-adscale-group',
        name: 'ADSCALE - Operacao IA',
        phone: '120363393714918621-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
      {
        id: 'real-tiktok-group',
        name: 'TikTok Shop Todo Mundo',
        phone: '120363444444444444-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(supabase as never, 'adscale operacao', ADSCALE_SUPPORT_ACCOUNT_ID)
    ).resolves.toEqual([])
  })

  it('keeps ADSCALE-named legacy contacts out of TikTok search results', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'legacy-adscale-group',
        name: 'ADSCALE - Operacao IA',
        phone: '120363393714918621-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(supabase as never, 'adscale', TIKTOK_SUPPORT_ACCOUNT_ID)
    ).resolves.toEqual([])
  })

  it('finds shared Todo Mundo groups even when they are stored under another support account', async () => {
    const supabase = makeContactSearchClient([
      {
        id: 'shared-adscale-group',
        name: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        phone: '120363393714918621-group',
        support_account_id: TIKTOK_SUPPORT_ACCOUNT_ID,
      },
    ])

    await expect(
      findMatchingContactIds(supabase as never, 'adscale todo mundo', ADSCALE_SUPPORT_ACCOUNT_ID)
    ).resolves.toEqual(['shared-adscale-group'])
  })
})
