import { describe, expect, it, vi } from 'vitest'
import { fetchAllGroupContacts } from './group-catalog'

describe('fetchAllGroupContacts', () => {
  it('loads every page of whatsapp groups without truncating the catalog', async () => {
    const range = vi
      .fn()
      .mockResolvedValueOnce({
        data: Array.from({ length: 2 }, (_, index) => ({
          id: `group-${index + 1}`,
          name: `Grupo ${index + 1}`,
          phone: `12036340000000000${index}-group`,
          default_squad_id: null,
          avatar_url: null,
        })),
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: 'group-3',
            name: 'Grupo 3',
            phone: '120363400000000003-group',
            default_squad_id: null,
            avatar_url: null,
          },
        ],
        error: null,
      })

    const order = vi.fn(() => ({ range }))
    const or = vi.fn(() => ({ order }))
    const select = vi.fn(() => ({ or }))
    const from = vi.fn(() => ({ select }))

    const supabase = { from } as never
    const rows = await fetchAllGroupContacts(supabase, 2)

    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.name)).toEqual(['Grupo 1', 'Grupo 2', 'Grupo 3'])
    expect(range).toHaveBeenNthCalledWith(1, 0, 1)
    expect(range).toHaveBeenNthCalledWith(2, 2, 3)
  })

  it('throws when the contacts query fails', async () => {
    const range = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'boom' },
    })
    const order = vi.fn(() => ({ range }))
    const or = vi.fn(() => ({ order }))
    const select = vi.fn(() => ({ or }))
    const from = vi.fn(() => ({ select }))

    await expect(fetchAllGroupContacts({ from } as never)).rejects.toEqual({ message: 'boom' })
  })

  it('filters catalog loading by support account when requested', async () => {
    const range = vi.fn().mockResolvedValue({
      data: [],
      error: null,
    })
    const order = vi.fn(() => ({ range }))
    const query = {
      eq: vi.fn(),
      order,
    }
    query.eq.mockReturnValue(query)
    const or = vi.fn(() => query)
    const select = vi.fn(() => ({ or }))
    const from = vi.fn(() => ({ select }))

    await fetchAllGroupContacts({ from } as never, 500, 'account-tiktok')

    expect(query.eq).toHaveBeenCalledWith('support_account_id', 'account-tiktok')
    expect(order).toHaveBeenCalledWith('phone', { ascending: true })
  })
})
