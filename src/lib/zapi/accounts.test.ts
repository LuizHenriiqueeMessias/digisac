import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchZapiWithClientTokenFallback,
  getZapiAccountConfig,
} from './accounts'

const ORIGINAL_ENV = { ...process.env }

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('zapi account config', () => {
  it('sanitizes quoted env values and escaped line breaks', () => {
    process.env.ZAPI_INSTANCE_ID = '" instance-1 "'
    process.env.ZAPI_TOKEN = "'token-1\\n'"
    process.env.ZAPI_CLIENT_TOKEN = '"client-1\\r"'

    const config = getZapiAccountConfig()

    expect(config?.instanceId).toBe('instance-1')
    expect(config?.token).toBe('token-1')
    expect(config?.clientToken).toBe('client-1')
  })

  it('resolves ADSCALE credentials from the account-specific env vars', () => {
    process.env.ZAPI_ADSCALE_INSTANCE_ID = 'adscale-instance'
    process.env.ZAPI_ADSCALE_TOKEN = 'adscale-token'
    process.env.ZAPI_ADSCALE_CLIENT_TOKEN = 'adscale-client'

    const config = getZapiAccountConfig('adscale')

    expect(config).toMatchObject({
      slug: 'adscale',
      name: 'ADSCALE',
      instanceId: 'adscale-instance',
      token: 'adscale-token',
      clientToken: 'adscale-client',
    })
  })

  it('retries Z-API requests without Client-Token when that token is rejected', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Client-Token bad-token not allowed' }), {
          status: 403,
        })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))

    const response = await fetchZapiWithClientTokenFallback(
      'https://api.z-api.io/test',
      {
        headers: {
          'Client-Token': 'bad-token',
          'z-api-token': 'instance-token',
        },
      },
      fetchImpl
    )

    expect(response.ok).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>)['Client-Token']).toBe('bad-token')
    expect((fetchImpl.mock.calls[1][1]?.headers as Record<string, string>)['Client-Token']).toBeUndefined()
    expect((fetchImpl.mock.calls[1][1]?.headers as Record<string, string>)['z-api-token']).toBe('instance-token')
  })
})
