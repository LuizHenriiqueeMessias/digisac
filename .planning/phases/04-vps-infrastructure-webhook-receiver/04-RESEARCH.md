# Phase 4: VPS Infrastructure + Webhook Receiver - Research

**Researched:** 2026-03-26
**Domain:** Fastify (Node.js), Z-API webhooks, Supabase service_role writes, node-cron, Nginx, PM2
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| WAPI-01 | Receive WhatsApp messages via Z-API webhook on VPS | Fastify POST route `/webhook/message`; Z-API sends `Client-Token` header for validation; idempotent insert via `external_id` UNIQUE constraint |
| WAPI-04 | Incoming messages matched to existing contact by phone number | `contacts.phone` UNIQUE constraint (Phase 1); lookup by normalized phone from `payload.phone`; success criterion 3 |
| WAPI-05 | New conversations auto-created when unknown contact messages | Transactional logic: if contact not found → INSERT contact; if no open conversation → INSERT conversation; then INSERT message |
</phase_requirements>

---

## Summary

Phase 4 is a standalone Node.js server (not Next.js) that runs on a Hostinger VPS. It has three responsibilities: (1) receive Z-API webhook POSTs and write messages to Supabase idempotently, (2) match inbound messages to existing contacts by phone number or create new contact+conversation records, and (3) run a 5-minute cron that polls Z-API's instance status endpoint and writes results to `system_health`.

The architecture is dictated by two locked project decisions from STATE.md: the VPS has a static IP (required by Z-API for webhook registration), and Supabase Broadcast channels are used for real-time inbox updates rather than Postgres Changes (which degrades under RLS load). The VPS uses `service_role` key to write to Supabase, bypassing RLS entirely — this is the correct pattern for a trusted backend with no user session.

The main technical challenge is the contact-matching + conversation-routing logic (success criteria 3 and 4). Because this involves read-then-write sequences that must be atomic against concurrent webhook events, the correct pattern is to use `INSERT ... ON CONFLICT DO NOTHING` (via Supabase `.upsert({ ignoreDuplicates: true })`) and handle the "already exists" case from the result, not from a prior SELECT. A secondary challenge is Z-API payload schema normalization — the `phone` field carries the full Brazilian number with country code (e.g., `5544999999999`), and must be stored verbatim to match `contacts.phone` from manual contact creation.

**Primary recommendation:** TypeScript + Fastify 5 + tsx (dev) + tsc (prod build) + PM2 + Nginx reverse proxy. node-cron for the health-check cron. Supabase JS client v2 with `service_role` key for all DB writes.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| fastify | 5.8.4 | HTTP server for webhook endpoint | Fastest Node.js framework; built-in JSON schema validation; TypeScript support; 45k+ req/s |
| @supabase/supabase-js | 2.100.0 | Supabase DB writes + Broadcast push | Project standard; service_role client bypasses RLS; `.upsert(ignoreDuplicates)` for idempotency |
| node-cron | 4.2.1 | 5-minute health-check cron | Minimal, crontab-syntax, zero overhead; appropriate for one long-running job |
| typescript | 5.x (latest) | Type safety for payload shapes | Project language; Z-API payloads are complex and worth typing defensively |
| tsx | 4.21.0 | Dev runner (no compile step) | Fast dev iteration; no ts-node complexity; watch mode |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| @fastify/helmet | 13.0.2 | Security headers (XSS, HSTS, etc.) | Always on; register as first plugin |
| @fastify/cors | 11.2.0 | CORS for VPS endpoint | Register even if only Z-API calls this; protects against browser-origin attacks |
| pino | 10.3.1 | Structured JSON logging | Fastify's default logger; pipe to file or stdout for PM2 log capture |
| fastify-tsconfig | 3.0.0 | Official Fastify TypeScript base config | Correct `moduleResolution`, `target`, `strict` settings; extend in project tsconfig.json |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| node-cron | system crontab (OS-level) | OS cron is decoupled from app process — correct for real production, but adds deployment complexity; node-cron is simpler when app already runs 24/7 under PM2 |
| node-cron | agenda / bull | Overkill for one 5-minute job; requires Redis |
| tsx + tsc | ts-node | tsx is faster, no legacy CJS quirks; ts-node has known issues with ESM interop |
| Fastify | Express/Hono | Fastify has built-in schema validation (critical for normalizing Z-API payloads defensively) |

**Installation:**
```bash
# Production dependencies
npm install fastify @supabase/supabase-js node-cron @fastify/helmet @fastify/cors

# Dev dependencies
npm install -D typescript tsx fastify-tsconfig @types/node
```

**Version verification (confirmed 2026-03-26 against npm registry):**
- fastify: 5.8.4
- @supabase/supabase-js: 2.100.0
- node-cron: 4.2.1
- tsx: 4.21.0
- @fastify/helmet: 13.0.2
- @fastify/cors: 11.2.0
- pino: 10.3.1
- fastify-tsconfig: 3.0.0

---

## Architecture Patterns

### Recommended Project Structure

```
vps/
├── src/
│   ├── server.ts          # Fastify app factory (register plugins, routes)
│   ├── index.ts           # Entry point: start server + start cron
│   ├── routes/
│   │   └── webhook.ts     # POST /webhook/message route handler
│   ├── services/
│   │   ├── message.ts     # Contact match/create, conversation route, message insert
│   │   └── health.ts      # Z-API status poll + system_health write
│   ├── cron/
│   │   └── healthCheck.ts # node-cron schedule definition
│   ├── lib/
│   │   └── supabase.ts    # Service-role Supabase client singleton
│   └── types/
│       ├── zapi.ts        # Z-API webhook payload TypeScript types
│       └── database.ts    # Symlink or copy of generated Supabase types
├── tsconfig.json
├── package.json
└── ecosystem.config.js    # PM2 configuration
```

**Note:** `vps/` is a separate Node project from the Next.js root. It has its own `package.json` and `tsconfig.json`. The Supabase-generated types from Phase 1 should be copied or symlinked here, or the type generation script pointed at this directory as well.

### Pattern 1: Webhook Route with Client-Token Validation

**What:** Fastify POST route that validates the Z-API `Client-Token` header before processing any payload. Returns 401 if token is missing or wrong; returns 200 immediately after queueing processing (never after DB write completes, to meet the 500ms SLA in success criterion 1).

**When to use:** All Z-API webhook endpoints.

**Z-API token header:** `Client-Token` — Z-API sends this header on every webhook call when the "Account Security Token" feature is enabled in the Z-API admin panel.

```typescript
// Source: Z-API docs https://developer.z-api.io/en/security/client-token
// Source: Fastify docs https://fastify.dev/docs/latest/Reference/TypeScript/

import { FastifyPluginAsync } from 'fastify'
import { processInboundMessage } from '../services/message.js'

const CLIENT_TOKEN = process.env.ZAPI_CLIENT_TOKEN!

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', async (request, reply) => {
    const token = request.headers['client-token']
    if (token !== CLIENT_TOKEN) {
      reply.code(401).send({ error: 'Unauthorized' })
    }
  })

  fastify.post('/webhook/message', {
    schema: {
      body: {
        type: 'object',
        required: ['messageId', 'phone', 'fromMe'],
        properties: {
          messageId: { type: 'string' },
          phone: { type: 'string' },
          fromMe: { type: 'boolean' },
          isGroup: { type: 'boolean' },
          text: {
            type: 'object',
            properties: { message: { type: 'string' } }
          },
          momment: { type: 'number' },
          senderName: { type: 'string' }
        }
      }
    }
  }, async (request, reply) => {
    const payload = request.body as ZApiMessagePayload

    // Ignore group messages and outbound (fromMe) messages
    if (payload.isGroup || payload.fromMe) {
      return reply.code(200).send({ ok: true })
    }

    // Process async — do not await; return 200 immediately
    processInboundMessage(payload).catch((err) =>
      fastify.log.error({ err }, 'processInboundMessage failed')
    )

    return reply.code(200).send({ ok: true })
  })
}
```

**Critical note on response timing:** Z-API retries if it does not receive HTTP 200 within ~10 seconds. The DB write sequence (contact lookup + possible INSERT + conversation lookup + message insert + Broadcast push) can take 200-800ms under load. Return 200 immediately and process asynchronously to guarantee sub-500ms webhook response.

### Pattern 2: Idempotent Message Insert (Contact Matching + Auto-Create)

**What:** The core business logic for WAPI-01, WAPI-04, WAPI-05. Uses Supabase `service_role` client. The sequence is:

1. Try to find contact by `phone` (exact match, no normalization needed — Z-API sends full number with country code)
2. If not found: INSERT new contact (auto-create with `senderName` as contact name)
3. Find open conversation for `(contact_id)` — any squad is acceptable at auto-create time; assign to contact's `default_squad_id` if set, otherwise a configurable fallback squad
4. If not found: INSERT new conversation
5. INSERT message with `external_id = messageId` using `ignoreDuplicates: true`
6. Broadcast to `squad:{squad_id}` channel

```typescript
// Source: Supabase JS client docs + Z-API webhook payload docs

import { supabaseAdmin } from '../lib/supabase.js'
import type { ZApiMessagePayload } from '../types/zapi.js'

const FALLBACK_SQUAD_ID = process.env.DEFAULT_SQUAD_ID!

export async function processInboundMessage(payload: ZApiMessagePayload) {
  const { messageId, phone, senderName, text, momment } = payload
  const messageText = text?.message ?? ''

  // Step 1: Find or create contact
  let contact = await findContactByPhone(phone)
  if (!contact) {
    contact = await createContact(phone, senderName ?? phone)
  }

  // Step 2: Find or create open conversation
  let conversation = await findOpenConversation(contact.id)
  if (!conversation) {
    const squadId = contact.default_squad_id ?? FALLBACK_SQUAD_ID
    conversation = await createConversation(contact.id, squadId)
  }

  // Step 3: Insert message idempotently (WAPI-01 + success criterion 2)
  const { error } = await supabaseAdmin
    .from('messages')
    .upsert(
      {
        conversation_id: conversation.id,
        external_id: messageId,
        direction: 'inbound',
        body: messageText,
        created_at: new Date(momment).toISOString()
      },
      { onConflict: 'external_id', ignoreDuplicates: true }
    )

  if (error) throw error

  // Step 4: Update conversation last_inbound_at
  await supabaseAdmin
    .from('conversations')
    .update({ last_inbound_at: new Date(momment).toISOString() })
    .eq('id', conversation.id)

  // Step 5: Broadcast to inbox subscribers (STATE.md: Broadcast, not Postgres Changes)
  await broadcastNewMessage(conversation.squad_id, conversation.id, messageId)
}

async function findContactByPhone(phone: string) {
  const { data } = await supabaseAdmin
    .from('contacts')
    .select('id, default_squad_id')
    .eq('phone', phone)
    .maybeSingle()
  return data
}

async function createContact(phone: string, name: string) {
  const { data, error } = await supabaseAdmin
    .from('contacts')
    .insert({ phone, name })
    .select('id, default_squad_id')
    .single()
  if (error) throw error
  return data!
}

async function findOpenConversation(contactId: string) {
  const { data } = await supabaseAdmin
    .from('conversations')
    .select('id, squad_id')
    .eq('contact_id', contactId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data
}

async function createConversation(contactId: string, squadId: string) {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .insert({ contact_id: contactId, squad_id: squadId, status: 'open' })
    .select('id, squad_id')
    .single()
  if (error) throw error
  return data!
}
```

### Pattern 3: Supabase Service-Role Client Singleton

**What:** Single Supabase client initialized with `service_role` key — never the `anon` key. This client bypasses RLS entirely. It must only exist server-side, never in browser code.

```typescript
// Source: Supabase docs https://supabase.com/docs/guides/api/api-keys

import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.js'

export const supabaseAdmin = createClient<Database>(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)
```

**Why `autoRefreshToken: false, persistSession: false`:** This is a server-side client with no user session. Disabling these prevents unnecessary background token refresh attempts.

### Pattern 4: Broadcast Push from VPS (HTTP mode, no WebSocket)

**What:** After writing a message to DB, push a Broadcast event to `squad:{squad_id}` channel so the inbox UI gets real-time updates. Uses the HTTP broadcast approach — no persistent WebSocket connection needed on the VPS.

**Why HTTP Broadcast:** `@supabase/supabase-js` v2.37.0+ sends broadcast via HTTP when `.send()` is called before `.subscribe()`. This avoids a persistent WebSocket on the VPS, which would complicate PM2 cluster mode.

```typescript
// Source: https://supabase.com/docs/guides/realtime/broadcast
// HTTP broadcast: channel.send() before subscribe() uses REST transport

async function broadcastNewMessage(squadId: string, conversationId: string, messageId: string) {
  const channel = supabaseAdmin.channel(`squad:${squadId}`)

  await channel.send({
    type: 'broadcast',
    event: 'new_message',
    payload: {
      conversation_id: conversationId,
      message_id: messageId
    }
  })

  await supabaseAdmin.removeChannel(channel)
}
```

### Pattern 5: Health-Check Cron

**What:** node-cron job running every 5 minutes. Calls the Z-API GET `/status` endpoint, writes result to `system_health` table. The inbox UI reads `ORDER BY checked_at DESC LIMIT 1` to show connection status.

```typescript
// Source: node-cron https://github.com/node-cron/node-cron
// Source: Z-API status endpoint https://developer.z-api.io/en/instance/status

import cron from 'node-cron'
import { supabaseAdmin } from '../lib/supabase.js'

const ZAPI_BASE = `https://api.z-api.io/instances/${process.env.ZAPI_INSTANCE_ID}/token/${process.env.ZAPI_TOKEN}`

export function startHealthCheckCron() {
  // Runs every 5 minutes: "*/5 * * * *"
  cron.schedule('*/5 * * * *', async () => {
    try {
      const res = await fetch(`${ZAPI_BASE}/status`)
      const json = await res.json() as { connected: boolean; smartphoneConnected: boolean; error?: string }

      const status = json.connected && json.smartphoneConnected
        ? 'connected'
        : 'disconnected'

      await supabaseAdmin.from('system_health').insert({
        service: 'zapi',
        status,
        metadata: json
      })
    } catch (err) {
      await supabaseAdmin.from('system_health').insert({
        service: 'zapi',
        status: 'disconnected',
        metadata: { error: String(err) }
      })
    }
  })
}
```

### Pattern 6: PM2 Ecosystem Configuration

**What:** PM2 process file that defines the Fastify app process, environment variables, and restart policy.

```javascript
// ecosystem.config.js — VPS root
module.exports = {
  apps: [{
    name: 'digisac-webhook',
    script: './dist/index.js',
    instances: 1,            // Single instance — webhook state is stateless
    autorestart: true,
    watch: false,
    max_memory_restart: '512M',
    env: {
      NODE_ENV: 'production',
      PORT: '3001'
    }
  }]
}
```

**Why `instances: 1`:** The Broadcast push pattern does not require multi-core scaling for this webhook volume. Single instance avoids shared-state complexity. Upgrade to cluster mode only if throughput requires it.

### Pattern 7: Nginx Reverse Proxy for VPS

**What:** Nginx terminates HTTPS (required by Z-API — it rejects non-HTTPS webhook URLs) and proxies to Fastify on port 3001.

```nginx
# /etc/nginx/sites-available/digisac-webhook
server {
    listen 443 ssl;
    server_name webhook.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/webhook.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/webhook.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 10s;
    }
}
```

**Z-API HTTPS requirement:** Z-API does not accept webhook URLs that are not HTTPS. Let's Encrypt (Certbot) is the standard certificate source for Hostinger VPS.

### Anti-Patterns to Avoid

- **Await DB write before returning 200:** If the message processing pipeline takes >500ms, Z-API retries, creating duplicates. Always return 200 immediately, process asynchronously.
- **Using `anon` key on VPS:** The anon key respects RLS and would fail to insert messages since there is no authenticated user session. Use `service_role` key only on the VPS.
- **SELECT-then-INSERT for idempotency:** A race condition exists between the SELECT check and the INSERT. Use `INSERT ... ON CONFLICT DO NOTHING` (Supabase `.upsert({ ignoreDuplicates: true })`) instead.
- **Phone number normalization mismatch:** Z-API sends phone as `5544999999999` (country code + number, no `+`, no spaces). If contacts are created manually through the UI with a different format (e.g., `+55 44 99999-9999`), the lookup will miss. Enforce a single format: digits only, with country code, no `+` prefix — both at contact creation (Phase 3) and here.
- **Group message processing:** Z-API sends `isGroup: true` for group chats. The system only handles individual contacts. Always filter out `isGroup: true` and `fromMe: true` payloads at the webhook entry point.
- **No `Client-Token` validation:** Anyone who discovers the webhook URL can send fake messages. Always validate the `Client-Token` header.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Process management / auto-restart | Custom systemd service script | PM2 | PM2 handles restarts, log rotation, startup scripts; mature toolchain |
| HTTPS certificate | Self-signed cert or manual renewal | Certbot (Let's Encrypt) | Free, auto-renews, Z-API requires valid SSL |
| JSON payload validation | Manual `if (!payload.phone)` chains | Fastify JSON Schema on route | Schema validated at framework level before handler runs; fails fast with structured 400 |
| Duplicate webhook prevention | Custom deduplication table | `messages.external_id UNIQUE` + `.upsert(ignoreDuplicates)` | DB-level constraint is atomic; no race condition |
| Cron scheduling | `setInterval` or custom timer | node-cron | Crontab syntax; handles missed runs; proper cleanup on process exit |

**Key insight:** The idempotency guarantee for webhooks must live at the database layer (UNIQUE constraint + ON CONFLICT), not in application code. Application-level "check if exists" patterns have race conditions under concurrent webhook retries.

---

## Z-API Webhook Payload Schema

Z-API sends text message webhooks with this structure (verified from official docs):

```typescript
// src/types/zapi.ts
export interface ZApiMessagePayload {
  // Identification
  instanceId: string
  messageId: string           // Unique message ID — maps to messages.external_id
  phone: string               // Full number with country code: "5544999999999"
  connectedPhone: string      // The instance's WhatsApp number

  // Sender
  senderName: string          // WhatsApp display name
  senderPhoto?: string        // Profile photo URL (expires in 30 days)
  senderLid?: string          // WhatsApp internal contact ID

  // Routing
  fromMe: boolean             // true = sent from connected number (outbound)
  isGroup: boolean            // true = group chat (ignore these)

  // Message content
  type: 'ReceivedCallback'
  text?: {
    message: string           // The actual message text
    description?: string
    title?: string
    url?: string
    thumbnailUrl?: string
  }
  image?: {
    imageUrl: string
    caption?: string
    thumbnailUrl?: string
    mimeType?: string
  }
  audio?: {
    audioUrl: string
    ptt?: boolean             // true = voice message
  }
  document?: {
    documentUrl: string
    fileName: string
    mimeType?: string
    caption?: string
  }

  // Metadata
  momment: number             // Unix timestamp in milliseconds (note: typo in Z-API docs is intentional)
  status: 'PENDING' | 'SENT' | 'RECEIVED' | 'READ' | 'PLAYED'
  chatName?: string
  broadcast: boolean
  isEdit: boolean
  isStatusReply: boolean
  waitingMessage: boolean
}
```

**Note on `momment` field:** This is Z-API's documented field name — a typo for "moment" that is intentional and stable in their API. Do not try to normalize this to `moment`.

**Note on phone format:** Z-API phone numbers come as pure digits with country code: `5544999999999` (Brazil 55 + area code 44 + number). No `+`, no spaces, no hyphens. Store and query in this exact format.

**Note on media payloads:** Media URLs expire after 30 days. Phase 4 only needs to store the text content and `external_id`. Media handling is deferred to a later phase.

---

## Common Pitfalls

### Pitfall 1: Z-API Retries on Slow Responses

**What goes wrong:** The webhook handler awaits all DB operations before returning 200. Under Supabase cold-start latency or a slow network, the full insert pipeline exceeds 500ms. Z-API retries, creating a second webhook call with the same `messageId`. Without the UNIQUE constraint, a duplicate message row is inserted.

**Why it happens:** Developers naturally write `async function handler() { await processMessage(); return 200 }`.

**How to avoid:** Return 200 immediately. Fire `processMessage()` without awaiting it. The `external_id` UNIQUE constraint is the safety net for any duplicates that slip through.

**Warning signs:** Duplicate messages appearing in the inbox; Z-API webhook logs showing repeated deliveries of the same `messageId`.

### Pitfall 2: Phone Number Format Mismatch

**What goes wrong:** Contacts are created through the UI (Phase 3) with phone in format `(44) 99999-9999` or `+55 44 99999-9999`. Z-API sends `5544999999999`. The lookup `WHERE phone = '5544999999999'` finds nothing. Every message from an existing contact creates a new duplicate contact.

**Why it happens:** No enforced format at contact creation time.

**How to avoid:** Define a canonical format before Phase 3: digits only, with country code, no `+` prefix (e.g., `5544999999999`). Validate and normalize on contact INSERT in Phase 3. The webhook handler stores and queries in the same format.

**Warning signs:** Duplicate contacts with the same person but different phone formats; `contacts` table growing faster than expected.

### Pitfall 3: service_role Key Leaking

**What goes wrong:** `SUPABASE_SERVICE_ROLE_KEY` is committed to the repository, embedded in client-side code, or logged in plaintext.

**Why it happens:** Copy-paste errors; Next.js variables with `NEXT_PUBLIC_` prefix accidentally applied to service role key.

**How to avoid:** VPS environment variables in `.env` file, never committed. Confirm the variable is named without `NEXT_PUBLIC_` prefix. The VPS `.env` is not shared with the Next.js project. Add `.env` to `.gitignore` in the VPS project.

**Warning signs:** Git history contains the key; Supabase security advisor flags the issue.

### Pitfall 4: Z-API Disconnected State Undetected

**What goes wrong:** The Z-API WhatsApp session disconnects (phone restart, Z-API session expiry) but no one notices for hours. Inbound messages stop arriving silently.

**Why it happens:** The webhook simply stops receiving events — there's no error; it's just quiet.

**How to avoid:** The 5-minute health-check cron is the detection mechanism. It polls GET `/status` and writes `status: 'disconnected'` to `system_health`. The Next.js app reads this and shows a warning banner in the inbox. Success criterion 5 verifies this is in place.

**Warning signs:** Webhooks stopped arriving but no errors in logs; `system_health` table shows `status = 'disconnected'`.

### Pitfall 5: Missing `DEFAULT_SQUAD_ID` Environment Variable

**What goes wrong:** An unknown contact messages the system. The contact has no `default_squad_id`. The conversation INSERT requires a `squad_id` (NOT NULL). If `FALLBACK_SQUAD_ID` is not configured, the INSERT fails.

**Why it happens:** The env variable is not set on first VPS deployment.

**How to avoid:** Validate all required environment variables at server startup. Fail fast with a clear error message if any are missing. Do not use optional chaining silently.

```typescript
// src/index.ts — validate env at startup
const REQUIRED_ENV = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ZAPI_INSTANCE_ID', 'ZAPI_TOKEN', 'ZAPI_CLIENT_TOKEN', 'DEFAULT_SQUAD_ID']
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) throw new Error(`Missing required env: ${key}`)
}
```

### Pitfall 6: isGroup Messages Create Phantom Contacts

**What goes wrong:** Z-API delivers webhook events for group chat messages where `isGroup: true`. If not filtered, the handler creates contacts with group IDs (`@g.us` suffix in phone) and nonsensical conversation records.

**Why it happens:** Group message filtering is easy to forget.

**How to avoid:** First check in the webhook handler: `if (payload.isGroup || payload.fromMe) return reply.code(200).send({ ok: true })`. Filter both `isGroup` and `fromMe` — outbound messages trigger a "when sending" webhook too.

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| ts-node for TypeScript + Node.js | tsx for dev, tsc for prod build | 2023-2024 | tsx is ~3x faster startup; no CommonJS/ESM config pain |
| WebSocket-based Supabase Realtime on server | HTTP Broadcast via `channel.send()` before subscribe | Supabase JS v2.37.0 (2024) | No persistent WebSocket connection on VPS; compatible with PM2 single/cluster modes |
| Manually writing idempotency table | DB UNIQUE constraint + ON CONFLICT DO NOTHING | PostgreSQL standard | Atomic; no race conditions; no extra table |
| forever (Node process manager) | PM2 | 2019+ | PM2 actively maintained; cluster mode; log management; startup scripts |

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected in VPS project (greenfield) — Wave 0 must create |
| Config file | None — see Wave 0 gaps |
| Quick run command | `tsx src/index.ts` (manual smoke: server starts without error) |
| Full suite command | Manual end-to-end: send test webhook → verify DB row |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| WAPI-01 | POST /webhook/message returns 200 in < 500ms; message appears in DB | smoke | `curl -X POST https://VPS_URL/webhook/message -H 'Client-Token: TOKEN' -d '{...}' \| jq '.ok'` | ❌ Wave 0 (manual) |
| WAPI-01 | Duplicate webhook (same messageId) results in exactly one DB row | integration | Send same payload twice; `SELECT count(*) FROM messages WHERE external_id = 'TEST_ID'` → 1 | ❌ Wave 0 (manual) |
| WAPI-04 | Message from known contact links to that contact's record | integration | Insert test contact; send webhook with matching phone; verify `messages.conversation_id` links back | ❌ Wave 0 (manual) |
| WAPI-05 | Message from unknown phone auto-creates contact + conversation | integration | Send webhook with unseen phone; verify new contact + new conversation rows | ❌ Wave 0 (manual) |
| SC-5 | Health-check cron writes to system_health every 5 min | smoke | Query `SELECT * FROM system_health WHERE service = 'zapi' ORDER BY checked_at DESC LIMIT 1` | ❌ Wave 0 (manual) |

**All tests are manual-only** because they require: a running VPS with network access, a Z-API instance (or mock), and a live Supabase project. Unit tests for the contact-matching logic can be written but require mocking the Supabase client — deferred to Wave 0 if project adopts a test framework.

### Sampling Rate

- **Per task commit:** Server starts without crashing (`tsx src/index.ts`)
- **Per wave merge:** Manual end-to-end webhook test (curl + DB query)
- **Phase gate:** All 5 success criteria verified manually before moving to Phase 5

### Wave 0 Gaps

- [ ] `vps/` directory does not exist — needs `npm init` and TypeScript setup
- [ ] `vps/tsconfig.json` — extend from `fastify-tsconfig`
- [ ] `vps/.env.example` — document required env variables
- [ ] `vps/ecosystem.config.js` — PM2 configuration
- [ ] Nginx config + Let's Encrypt cert on VPS — manual server setup
- [ ] `DEFAULT_SQUAD_ID` — requires at least one squad to exist (Phase 3 dependency)

---

## Open Questions

1. **Phone number normalization format between Phase 3 (UI contact creation) and Phase 4 (webhook)**
   - What we know: Z-API sends `5544999999999` (digits only, country code prefix, no `+`)
   - What's unclear: Phase 3 (UI contact creation) hasn't been designed yet. Whatever format Phase 3 uses must match what Phase 4 stores and queries.
   - Recommendation: Lock format as "digits only, with country code, no `+` prefix" in Phase 3 research. Add input normalization at the UI form level and in the webhook handler. Example: strip `+`, spaces, hyphens, parentheses before store or query.

2. **`DEFAULT_SQUAD_ID` for unknown contacts — which squad gets auto-created conversations?**
   - What we know: When a truly unknown contact messages, there's no `default_squad_id`. A fallback is needed.
   - What's unclear: Should this be the first squad alphabetically, a designated "inbox" squad, or should the conversation be created without a squad (nullable `squad_id`)?
   - Recommendation: Require a `DEFAULT_SQUAD_ID` environment variable on the VPS — the admin configures which squad receives unrouted inbound messages. If not set, fail fast at startup. Do not make `squad_id` nullable — that would break RLS policies from Phase 1.

3. **Z-API webhook security — is `Client-Token` validation sufficient?**
   - What we know: Z-API supports a `Client-Token` header that all webhook calls include when the feature is activated.
   - What's unclear: Whether Z-API signs the payload (HMAC) like GitHub/Stripe do.
   - Recommendation: `Client-Token` header validation is sufficient for this use case (internal tool, static IP). Do not implement HMAC verification unless Z-API documents it — STATE.md flagged that Z-API payload schema needs hands-on verification during implementation.

4. **Supabase Broadcast push reliability from VPS**
   - What we know: HTTP Broadcast via `channel.send()` before subscribe is documented in @supabase/supabase-js v2.37.0+.
   - What's unclear: Whether HTTP Broadcast delivery is confirmed or fire-and-forget (if Realtime server is briefly down, is the event lost?).
   - Recommendation: Treat Broadcast as best-effort delivery. The DB is the source of truth. If a Broadcast event is lost, the inbox UI can detect it via polling or reconnect events. Document this as a known trade-off. Do not add retry logic around Broadcast in Phase 4 — optimize in Phase 5 if needed.

---

## Sources

### Primary (HIGH confidence)

- [Z-API Webhook: On Message Received](https://developer.z-api.io/en/webhooks/on-message-received) — Full payload schema, field names, phone format, momment field
- [Z-API Instance Status API](https://developer.z-api.io/en/instance/status) — GET endpoint, `connected`/`smartphoneConnected` fields, error field
- [Z-API Account Security Token (Client-Token)](https://developer.z-api.io/en/security/client-token) — Header name `Client-Token`, validation approach
- [Z-API Webhook Introduction](https://developer.z-api.io/en/webhooks/introduction) — Available webhook types, POST method, HTTPS requirement
- [Supabase Realtime Broadcast](https://supabase.com/docs/guides/realtime/broadcast) — HTTP broadcast pattern, `channel.send()` before subscribe uses REST transport
- [Supabase Understanding API Keys](https://supabase.com/docs/guides/api/api-keys) — service_role bypasses RLS, server-side only
- [Fastify Server Reference](https://fastify.dev/docs/latest/Reference/Server/) — Current Fastify 5.x API
- [Fastify TypeScript Guide](https://fastify.dev/docs/latest/Reference/TypeScript/) — TypeScript integration patterns
- npm registry (verified 2026-03-26): fastify@5.8.4, node-cron@4.2.1, @supabase/supabase-js@2.100.0, tsx@4.21.0, @fastify/helmet@13.0.2, @fastify/cors@11.2.0

### Secondary (MEDIUM confidence)

- [Supabase RLS Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — service_role bypass behavior cross-referenced with Phase 1 research
- [PM2 Guide: Production process manager](https://generalistprogrammer.com/tutorials/pm2-npm-package-guide) — PM2 ecosystem.config.js patterns; verified against pm2.keymetrics.io
- [node-cron GitHub](https://github.com/node-cron/node-cron) — crontab syntax, `cron.schedule()` API
- [Hostinger Nginx Reverse Proxy Guide](https://www.hostinger.com/tutorials/how-to-set-up-nginx-reverse-proxy) — Nginx config for VPS, HTTPS with Let's Encrypt
- [Deploy Node.js with Nginx on VPS (Hostinger)](https://medium.com/@nitjsr.abhay/deploy-node-js-with-nginx-on-vps-hostinger-full-guide-from-scratch-7312cb426218) — Hostinger-specific deployment steps

### Tertiary (LOW confidence — flag for validation)

- [Hookdeck: Implement Webhook Idempotency](https://hookdeck.com/webhooks/guides/implement-webhook-idempotency) — General idempotency pattern; superseded by Supabase `.upsert()` docs for this stack
- Z-API phone number format behavior for Brazilian numbers — observed from payload examples in docs; should be verified with a real test webhook during Phase 4 Wave 1 implementation

---

## Metadata

**Confidence breakdown:**
- Z-API webhook payload schema: MEDIUM — official docs consulted; field names confirmed; but STATE.md correctly warns that real payloads should be verified during implementation (normalize defensively)
- Fastify setup + TypeScript: HIGH — official docs + verified npm versions
- Supabase service_role pattern: HIGH — official docs; Phase 1 research cross-reference
- Supabase HTTP Broadcast: HIGH — official Supabase docs, specific version (v2.37.0+) noted
- node-cron API: HIGH — official GitHub + npm registry version confirmed
- PM2 + Nginx deployment: MEDIUM — well-documented pattern; Hostinger-specific steps verified via community guide

**Research date:** 2026-03-26
**Valid until:** 2026-04-26 (stable ecosystem; Z-API payload schema changes would be flagged in their changelog)
