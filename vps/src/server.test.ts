import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./routes/webhook.js', () => ({
  webhookRoutes: async (fastify: {
    post: (path: string, handler: () => Promise<{ ok: boolean }> | { ok: boolean }) => void
  }) => {
    fastify.post('/probe', async () => ({ ok: true }))
  },
}))

vi.mock('./routes/admin.js', () => ({
  adminRoutes: async () => {},
}))

describe('server', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('uses a media-safe default body limit for webhook payloads', async () => {
    const { getWebhookBodyLimitBytes } = await import('./server.js')

    expect(getWebhookBodyLimitBytes({})).toBe(50 * 1024 * 1024)
  })

  it('caps configured body limit to avoid unsafe memory growth', async () => {
    const { getWebhookBodyLimitBytes } = await import('./server.js')

    expect(getWebhookBodyLimitBytes({ WEBHOOK_BODY_LIMIT_BYTES: String(500 * 1024 * 1024) })).toBe(
      100 * 1024 * 1024
    )
  })

  it('accepts webhook payloads larger than Fastify default 1 MB', async () => {
    vi.stubEnv('LOG_LEVEL', 'silent')

    const { buildApp } = await import('./server.js')
    const app = await buildApp()

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhook/probe',
        headers: { 'Content-Type': 'application/json' },
        payload: JSON.stringify({ data: 'x'.repeat(2 * 1024 * 1024) }),
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ ok: true })
    } finally {
      await app.close()
    }
  })
})
