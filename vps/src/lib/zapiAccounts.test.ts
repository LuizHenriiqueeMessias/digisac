import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchZapiWithClientTokenFallback,
  getConfiguredZapiAccounts,
  resolveZapiAccountFromWebhook,
} from './zapiAccounts.js'

vi.mock('./supabase.js', () => ({
  supabaseAdmin: {},
}))

const ORIGINAL_ENV = { ...process.env }

beforeEach(() => {
  process.env.ZAPI_ELEVAX_INSTANCE_ID = 'elevax-instance'
  process.env.ZAPI_ELEVAX_TOKEN = 'elevax-token'
  process.env.ZAPI_ELEVAX_CLIENT_TOKEN = 'elevax-client'
  process.env.ZAPI_TIKTOK_INSTANCE_ID = 'tiktok-instance'
  process.env.ZAPI_TIKTOK_TOKEN = 'tiktok-token'
  process.env.ZAPI_TIKTOK_CLIENT_TOKEN = 'tiktok-client'
  process.env.ZAPI_ADSCALE_INSTANCE_ID = 'adscale-instance'
  process.env.ZAPI_ADSCALE_TOKEN = 'adscale-token'
  process.env.ZAPI_ADSCALE_CLIENT_TOKEN = 'adscale-client'
})

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('resolveZapiAccountFromWebhook', () => {
  it('keeps the exact instance match for normal conversations', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'elevax-instance',
        chatName: 'Monkey - Elevate',
        groupName: 'Monkey - Elevate',
        message: 'vamos falar sobre TikTok no call',
      },
      {}
    )

    expect(account?.slug).toBe('elevax')
  })

  it('routes TikTok group names away from the default instance into TikTok support', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'elevax-instance',
        chatName: 'Pétala Beauty - Mercado Livre + Tiktok Shop',
        groupName: 'Pétala Beauty - Mercado Livre + Tiktok Shop',
        message: 'mensagem normal do grupo',
      },
      {}
    )

    expect(account?.slug).toBe('tiktok')
  })

  it('prefers the authenticated client token over a conflicting default-instance payload', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'elevax-instance',
        chatName: 'Cliente privado sem pista no nome',
        senderName: 'Bruno',
      },
      { clientToken: 'tiktok-client' }
    )

    expect(account?.slug).toBe('tiktok')
  })

  it('routes strong ADSCALE group names away from a conflicting TikTok token', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'tiktok-instance',
        chatName: 'ADSCALE - Operacao IA',
        groupName: 'ADSCALE - Operacao IA',
        message: 'mensagem normal do grupo',
      },
      { clientToken: 'tiktok-client' }
    )

    expect(account?.slug).toBe('adscale')
  })

  it('routes shared Todo Mundo groups to the default support account', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'tiktok-instance',
        chatName: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        groupName: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
        message: 'mensagem normal do grupo',
      },
      { clientToken: 'tiktok-client' }
    )

    expect(account?.slug).toBe('elevax')
  })

  it('routes Grupo Next - Geral to the default support account', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'tiktok-instance',
        chatName: 'Grupo Next - Geral',
        groupName: 'Grupo Next - Geral',
        message: 'mensagem normal do grupo',
      },
      { clientToken: 'tiktok-client' }
    )

    expect(account?.slug).toBe('elevax')
  })

  it('routes strong TikTok group names to the TikTok support account when no exact account identifier is present', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        chatName: 'FOX - TTS PRO TEAM',
        groupName: 'FOX - TTS PRO TEAM',
        message: 'mensagem normal do grupo',
      },
      {}
    )

    expect(account?.slug).toBe('tiktok')
  })

  it('routes strong ADSCALE group names to the ADSCALE support account when no exact account identifier is present', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        chatName: 'ADSCALE - Operacao IA',
        groupName: 'ADSCALE - Operacao IA',
        message: 'mensagem normal do grupo',
      },
      {}
    )

    expect(account?.slug).toBe('adscale')
  })

  it('does not reroute a normal group just because the message body mentions TikTok', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'elevax-instance',
        chatName: 'Black Panther',
        groupName: 'Black Panther',
        message: 'cliente perguntou de TikTok Shop',
      },
      {}
    )

    expect(account?.slug).toBe('elevax')
  })

  it('routes ADSCALE group names away from the default instance into ADSCALE support', () => {
    const account = resolveZapiAccountFromWebhook(
      {
        instanceId: 'elevax-instance',
        chatName: 'Cliente falando de ADSCALE',
        groupName: 'Cliente falando de ADSCALE',
        message: 'mensagem normal do grupo',
      },
      {}
    )

    expect(account?.slug).toBe('adscale')
  })
})

describe('zapi account runtime helpers', () => {
  it('sanitizes quoted env values and escaped line breaks', () => {
    process.env.ZAPI_ELEVAX_INSTANCE_ID = '" elevax-instance "'
    process.env.ZAPI_ELEVAX_TOKEN = "'elevax-token\\n'"
    process.env.ZAPI_ELEVAX_CLIENT_TOKEN = '"elevax-client\\r"'

    const account = getConfiguredZapiAccounts().find((item) => item.slug === 'elevax')

    expect(account?.instanceId).toBe('elevax-instance')
    expect(account?.token).toBe('elevax-token')
    expect(account?.clientToken).toBe('elevax-client')
  })

  it('includes the ADSCALE runtime account when env vars are configured', () => {
    const account = getConfiguredZapiAccounts().find((item) => item.slug === 'adscale')

    expect(account).toMatchObject({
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
