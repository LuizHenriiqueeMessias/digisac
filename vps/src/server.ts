import Fastify from 'fastify'
import helmet from '@fastify/helmet'
import cors from '@fastify/cors'
import { webhookRoutes } from './routes/webhook.js'
import { adminRoutes } from './routes/admin.js'

const DEFAULT_WEBHOOK_BODY_LIMIT_BYTES = 50 * 1024 * 1024
const MAX_WEBHOOK_BODY_LIMIT_BYTES = 100 * 1024 * 1024

export function getWebhookBodyLimitBytes(env = process.env): number {
  const parsed = Number(env.WEBHOOK_BODY_LIMIT_BYTES)

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_WEBHOOK_BODY_LIMIT_BYTES
  }

  return Math.min(MAX_WEBHOOK_BODY_LIMIT_BYTES, Math.trunc(parsed))
}

export async function buildApp() {
  const app = Fastify({
    bodyLimit: getWebhookBodyLimitBytes(),
    logger: {
      level: process.env.LOG_LEVEL ?? 'info'
    }
  })

  app.setErrorHandler((error, request, reply) => {
    const typedError = error as Error & { code?: string; statusCode?: number }
    const statusCode = typeof typedError.statusCode === 'number' ? typedError.statusCode : 500

    if (typedError.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || statusCode === 413) {
      request.log.warn(
        {
          url: request.url,
          method: request.method,
          contentLength: request.headers['content-length'] ?? null,
          bodyLimit: getWebhookBodyLimitBytes(),
        },
        'request body too large'
      )

      return reply.code(413).send({
        ok: false,
        error: 'payload_too_large',
      })
    }

    if (statusCode >= 500) {
      request.log.error({ err: typedError, url: request.url, method: request.method }, 'request failed')
    }

    return reply.code(statusCode).send({
      ok: false,
      error: statusCode >= 500 ? 'internal_server_error' : typedError.message,
    })
  })

  await app.register(helmet)
  await app.register(cors)
  await app.register(webhookRoutes, { prefix: '/webhook' })
  await app.register(adminRoutes, { prefix: '/admin' })
  await app.register(adminRoutes, { prefix: '/webhook/admin' })

  app.get('/health', async () => ({ status: 'ok' }))

  return app
}
