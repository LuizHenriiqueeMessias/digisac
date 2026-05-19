import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SUPPORT_ACCOUNT_ID } from '@/lib/zapi/accounts'
import {
  buildGroupCatalogUpsert,
  fetchAllGroupsFromZapi,
  normalizeZapiGroupCatalogItem,
  syncGroupCatalogFromZapi,
  type GroupCatalogSyncClient,
} from './zapi-group-sync'

describe('zapi-group-sync', () => {
  it('normalizes incoming catalog rows to canonical group phones', () => {
    expect(
      normalizeZapiGroupCatalogItem({
        phone: '120363422835024985@g.us',
        name: 'Noblis - Elevate',
        isGroup: true,
      })
    ).toEqual({
      phone: '120363422835024985-group',
      name: 'Noblis - Elevate',
    })
  })

  it('ignores non-group catalog rows', () => {
    expect(
      normalizeZapiGroupCatalogItem({
        phone: '5511999999999',
        name: 'Contato',
        isGroup: false,
      })
    ).toBeNull()
  })

  it('imports a semantic name when the contact does not exist yet', () => {
    expect(buildGroupCatalogUpsert(null, 'Vittalyx - Elevate', '120363406364266793-group')).toEqual({
      phone: '120363406364266793-group',
      name: 'Vittalyx - Elevate',
    })
  })

  it('repairs generic names but preserves curated names', () => {
    expect(buildGroupCatalogUpsert('Grupo', 'Noblis - Elevate', '120363422835024985-group')).toEqual({
      phone: '120363422835024985-group',
      name: 'Noblis - Elevate',
    })

    expect(
      buildGroupCatalogUpsert(
        'Noblis - Elevate',
        'Noblis - Elevate',
        '120363422835024985-group'
      )
    ).toBeNull()
  })

  it('loads every Z-API page and deduplicates the catalog by canonical phone', async () => {
    vi.stubEnv('ZAPI_INSTANCE_ID', 'instance')
    vi.stubEnv('ZAPI_TOKEN', 'token')

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          { phone: '120363406364266793-group', name: 'Vittalyx - Elevate', isGroup: true },
          { phone: '120363422835024985@g.us', name: 'Noblis - Elevate', isGroup: true },
        ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          { phone: '120363422835024985-group', name: 'Noblis - Elevate', isGroup: true },
        ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response)

    await expect(fetchAllGroupsFromZapi(fetchMock)).resolves.toEqual([
      { phone: '120363406364266793-group', name: 'Vittalyx - Elevate' },
      { phone: '120363422835024985-group', name: 'Noblis - Elevate' },
    ])
  })

  it('syncs missing and generic group names into contacts', async () => {
    const eqMock = vi
      .fn()
      .mockResolvedValue({
        data: [{ phone: '120363422835024985-group', name: 'Grupo' }],
        error: null,
      })
    const inMock = vi.fn(() => ({ eq: eqMock }))
    const selectMock = vi.fn(() => ({ in: inMock }))
    const upsertMock = vi.fn().mockResolvedValue({ error: null })
    const fromMock = vi.fn(() => ({
      select: selectMock,
      upsert: upsertMock,
    }))

    const admin = { from: fromMock } as unknown as GroupCatalogSyncClient
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          { phone: '120363406364266793-group', name: 'Vittalyx - Elevate', isGroup: true },
          { phone: '120363422835024985-group', name: 'Noblis - Elevate', isGroup: true },
        ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response)

    vi.stubEnv('ZAPI_INSTANCE_ID', 'instance')
    vi.stubEnv('ZAPI_TOKEN', 'token')

    await expect(syncGroupCatalogFromZapi(admin, fetchMock)).resolves.toEqual({
      totalFromZapi: 2,
      insertedCount: 1,
      updatedCount: 1,
      skippedCount: 0,
    })

    expect(upsertMock).toHaveBeenCalledWith(
      [
        {
          phone: '120363406364266793-group',
          name: 'Vittalyx - Elevate',
          support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
        },
        {
          phone: '120363422835024985-group',
          name: 'Noblis - Elevate',
          support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
        },
      ],
      { onConflict: 'support_account_id,phone', ignoreDuplicates: false }
    )
    expect(eqMock).toHaveBeenCalledWith('support_account_id', DEFAULT_SUPPORT_ACCOUNT_ID)
  })

  it('syncs a non-default account into its own support account scope', async () => {
    const eqMock = vi.fn().mockResolvedValue({ data: [], error: null })
    const inMock = vi.fn(() => ({ eq: eqMock }))
    const selectMock = vi.fn(() => ({ in: inMock }))
    const upsertMock = vi.fn().mockResolvedValue({ error: null })
    const fromMock = vi.fn(() => ({
      select: selectMock,
      upsert: upsertMock,
    }))

    const admin = { from: fromMock } as unknown as GroupCatalogSyncClient
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          { phone: '120363425062055287-group', name: 'TTKSHOP / EMBAIXADORES', isGroup: true },
        ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response)

    vi.stubEnv('ZAPI_TIKTOK_INSTANCE_ID', 'tiktok-instance')
    vi.stubEnv('ZAPI_TIKTOK_TOKEN', 'tiktok-token')

    await expect(
      syncGroupCatalogFromZapi(admin, fetchMock, {
        supportAccountId: '00000000-0000-0000-0000-000000000002',
        supportAccountSlug: 'tiktok',
      })
    ).resolves.toEqual({
      totalFromZapi: 1,
      insertedCount: 1,
      updatedCount: 0,
      skippedCount: 0,
    })

    expect(String(fetchMock.mock.calls[0][0])).toContain('/instances/tiktok-instance/token/tiktok-token/groups')
    expect(eqMock).toHaveBeenCalledWith('support_account_id', '00000000-0000-0000-0000-000000000002')
    expect(upsertMock).toHaveBeenCalledWith(
      [
        {
          phone: '120363425062055287-group',
          name: 'TTKSHOP / EMBAIXADORES',
          support_account_id: '00000000-0000-0000-0000-000000000002',
        },
      ],
      { onConflict: 'support_account_id,phone', ignoreDuplicates: false }
    )
  })

  it('stores shared general groups in the default support account even when they are listed on another account', async () => {
    const eqMock = vi.fn().mockResolvedValue({ data: [], error: null })
    const inMock = vi.fn(() => ({ eq: eqMock }))
    const selectMock = vi.fn(() => ({ in: inMock }))
    const upsertMock = vi.fn().mockResolvedValue({ error: null })
    const fromMock = vi.fn(() => ({
      select: selectMock,
      upsert: upsertMock,
    }))

    const admin = { from: fromMock } as unknown as GroupCatalogSyncClient
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([
          { phone: '120363400000000000-group', name: 'Grupo Next - Geral', isGroup: true },
        ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([]),
      } as Response)

    vi.stubEnv('ZAPI_TIKTOK_INSTANCE_ID', 'tiktok-instance')
    vi.stubEnv('ZAPI_TIKTOK_TOKEN', 'tiktok-token')

    await syncGroupCatalogFromZapi(admin, fetchMock, {
      supportAccountId: '00000000-0000-0000-0000-000000000002',
      supportAccountSlug: 'tiktok',
    })

    expect(upsertMock).toHaveBeenCalledWith(
      [
        {
          phone: '120363400000000000-group',
          name: 'Grupo Next - Geral',
          support_account_id: DEFAULT_SUPPORT_ACCOUNT_ID,
        },
      ],
      { onConflict: 'support_account_id,phone', ignoreDuplicates: false }
    )
  })
})
