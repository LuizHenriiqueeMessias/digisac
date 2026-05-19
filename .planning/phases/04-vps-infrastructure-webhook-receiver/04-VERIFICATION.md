---
phase: 04-vps-infrastructure-webhook-receiver
verified: 2026-03-26T16:00:00Z
status: human_needed
score: 9/9 must-haves verified
re_verification: false
human_verification:
  - test: "Send a real Z-API webhook from the internet to the VPS and verify HTTP 200 in under 500ms, then query SELECT * FROM messages WHERE external_id = '<messageId>' to confirm 1 row"
    expected: "HTTP 200 returned before DB write; message row exists in Supabase after ~1s"
    why_human: "Requires live VPS deployment with env vars, real Z-API account, and Supabase credentials — cannot verify network round-trip or DB write timing programmatically"
  - test: "Send the identical webhook payload twice and run SELECT count(*) FROM messages WHERE external_id = '<same-messageId>'"
    expected: "Count = 1 (idempotency enforced by external_id UNIQUE + ignoreDuplicates)"
    why_human: "Requires live Supabase DB with data to confirm the unique constraint blocks the duplicate upsert in practice"
  - test: "Wait 5 minutes after server start and run SELECT * FROM system_health WHERE service = 'zapi' ORDER BY checked_at DESC LIMIT 1"
    expected: "At least one row with service='zapi' and status='connected' or 'disconnected' appears"
    why_human: "Requires VPS running with real ZAPI_INSTANCE_ID and ZAPI_TOKEN env vars; cron schedule cannot be simulated offline"
  - test: "Send a webhook with an unknown phone number, then query SELECT * FROM contacts WHERE phone = '<unknown>' and SELECT * FROM conversations WHERE contact_id = '<new-contact-id>'"
    expected: "New contact row and new conversation row both created in Supabase"
    why_human: "Requires live Supabase writes; auto-create path cannot be confirmed without real DB"
---

# Phase 4: VPS Infrastructure + Webhook Receiver — Verification Report

**Phase Goal:** A Fastify server running on the Hostinger VPS receives Z-API webhook events, writes messages idempotently to Supabase, and maintains a Z-API connection health status visible to the application
**Verified:** 2026-03-26T16:00:00Z
**Status:** human_needed
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths

All 9 truths from both plan frontmatters were verified against the actual codebase.

| #  | Truth                                                                                                          | Status     | Evidence                                                                                 |
|----|----------------------------------------------------------------------------------------------------------------|------------|------------------------------------------------------------------------------------------|
| 1  | Fastify server starts on PORT 3001 without errors                                                              | VERIFIED   | `vps/src/index.ts` builds app and calls `listen({ port: PORT, host: '0.0.0.0' })`       |
| 2  | POST /webhook/message with valid Client-Token returns HTTP 200                                                 | VERIFIED   | `webhook.ts` sends `reply.code(200).send({ ok: true })` after token passes preHandler    |
| 3  | POST /webhook/message without Client-Token returns HTTP 401                                                    | VERIFIED   | `webhook.ts` preHandler: `reply.code(401).send({ error: 'Unauthorized' })` on mismatch  |
| 4  | Group messages (isGroup: true) are ignored with 200                                                            | VERIFIED   | `if (payload.isGroup === true ...) return reply.code(200).send({ ok: true, skipped: true })` |
| 5  | Outbound messages (fromMe: true) are ignored with 200                                                          | VERIFIED   | `if (... payload.fromMe === true) return reply.code(200).send({ ok: true, skipped: true })` |
| 6  | An inbound webhook with a known phone number creates a message linked to that contact's open conversation      | VERIFIED   | `findContactByPhone` → `findOpenConversation` → `supabaseAdmin.from('messages').upsert` |
| 7  | An inbound webhook with an unknown phone number creates a new contact, a new conversation, and a message       | VERIFIED   | `createContact(phone, senderName ?? phone)` + `createConversation(contact.id, squadId)` |
| 8  | Sending the same webhook payload twice results in exactly one message row (idempotency via external_id UNIQUE) | VERIFIED   | `.upsert({ onConflict: 'external_id', ignoreDuplicates: true })` in `message.ts` L90-91 |
| 9  | Health-check cron runs every 5 minutes and writes Z-API status to system_health table                          | VERIFIED   | `cron.schedule('*/5 * * * *', ...)` calls `checkZApiHealth()` which inserts to `system_health` |

**Score:** 9/9 truths verified

Two additional truths from plan 02 frontmatter also pass:

| #  | Truth                                                                                  | Status   | Evidence                                                                              |
|----|----------------------------------------------------------------------------------------|----------|---------------------------------------------------------------------------------------|
| 10 | After message insert, a Broadcast event is sent to squad:{squad_id} channel            | VERIFIED | `broadcastNewMessage` creates `channel(\`squad:${squadId}\`)`, calls `.send()`, then `removeChannel` |
| 11 | Conversation last_inbound_at is updated on each inbound message                        | VERIFIED | `supabaseAdmin.from('conversations').update({ last_inbound_at: ... }).eq('id', conversation.id)` |

---

### Required Artifacts

| Artifact                           | Expected                                                     | Status     | Details                                                       |
|------------------------------------|--------------------------------------------------------------|------------|---------------------------------------------------------------|
| `vps/package.json`                 | Node.js project with fastify, @supabase/supabase-js, node-cron | VERIFIED | All three deps present; `"type": "module"` confirmed          |
| `vps/src/server.ts`                | Fastify app factory with helmet, cors, webhook route         | VERIFIED   | `buildApp` exports; registers helmet, cors, webhookRoutes     |
| `vps/src/routes/webhook.ts`        | POST /webhook/message with Client-Token preHandler           | VERIFIED   | preHandler validates token; post('/message') route present    |
| `vps/src/types/zapi.ts`            | ZApiMessagePayload TypeScript interface                      | VERIFIED   | Full interface with `momment: number` (intentional Z-API typo)|
| `vps/src/lib/supabase.ts`          | Service-role Supabase client singleton                       | VERIFIED   | `createClient<Database>`, `autoRefreshToken: false`           |
| `vps/src/services/message.ts`      | processInboundMessage — full pipeline (103 lines)            | VERIFIED   | All helpers present; > 60 min_lines met                       |
| `vps/src/services/health.ts`       | checkZApiHealth — polls Z-API /status, writes system_health  | VERIFIED   | fetches `${ZAPI_BASE}/status`, inserts to system_health       |
| `vps/src/cron/healthCheck.ts`      | startHealthCheckCron — schedules 5-minute cron               | VERIFIED   | `cron.schedule('*/5 * * * *', ...)` wired to checkZApiHealth  |
| `vps/.env.example`                 | All required env vars documented                             | VERIFIED   | PORT, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ZAPI_*, DEFAULT_SQUAD_ID all present |
| `vps/ecosystem.config.js`          | PM2 config with digisac-webhook                              | VERIFIED   | name: 'digisac-webhook', instances: 1, autorestart: true      |
| `vps/node_modules`                 | npm install succeeded                                        | VERIFIED   | Directory exists with @fastify, @supabase, etc.               |

---

### Key Link Verification

| From                              | To                            | Via                                             | Status   | Evidence                                                              |
|-----------------------------------|-------------------------------|-------------------------------------------------|----------|-----------------------------------------------------------------------|
| `vps/src/index.ts`                | `vps/src/server.ts`           | `buildApp` imported and `listen` called          | WIRED    | Line 1: `import { buildApp }`, line 7-8: `await buildApp()` + `listen` |
| `vps/src/server.ts`               | `vps/src/routes/webhook.ts`   | `fastify.register(webhookRoutes)`               | WIRED    | Line 4: `import { webhookRoutes }`, line 15: `register(webhookRoutes, { prefix: '/webhook' })` |
| `vps/src/routes/webhook.ts`       | `vps/src/types/zapi.ts`       | `import ZApiMessagePayload` for body typing     | WIRED    | Line 2: `import type { ZApiMessagePayload }`, used on line 37        |
| `vps/src/routes/webhook.ts`       | `vps/src/services/message.ts` | `processInboundMessage(payload).catch(log)`     | WIRED    | Line 3: import; line 45: `processInboundMessage(payload).catch(...)`  |
| `vps/src/services/message.ts`     | `vps/src/lib/supabase.ts`     | `supabaseAdmin.from('contacts/conversations/messages')` | WIRED | Lines 1, 8, 18, 28, 37, 79, 95: multiple `supabaseAdmin.from(...)` calls |
| `vps/src/services/message.ts`     | Supabase Broadcast            | `channel(\`squad:${squadId}\`).send()`          | WIRED    | Line 52: `supabaseAdmin.channel(\`squad:${squadId}\`)`, line 53: `.send()`, line 58: `removeChannel` |
| `vps/src/index.ts`                | `vps/src/cron/healthCheck.ts` | `startHealthCheckCron()` after listen           | WIRED    | Line 2: import; line 9: `startHealthCheckCron()` called after `listen` |

---

### Requirements Coverage

| Requirement | Source Plan | Description                                                        | Status    | Evidence                                                              |
|-------------|-------------|--------------------------------------------------------------------|-----------|-----------------------------------------------------------------------|
| WAPI-01     | 04-01, 04-02 | Receive WhatsApp messages via Z-API webhook on VPS                | SATISFIED | Fastify POST /webhook/message with Client-Token auth; fire-and-forget 200 |
| WAPI-04     | 04-02        | Incoming messages matched to existing contact by phone number     | SATISFIED | `findContactByPhone(phone).maybeSingle()` in message.ts              |
| WAPI-05     | 04-02        | New conversations auto-created when unknown contact messages       | SATISFIED | `createContact` + `createConversation` when `findContactByPhone` returns null |

All three requirement IDs declared across both plans are accounted for. No orphaned requirements for Phase 4 were found in REQUIREMENTS.md.

**Note on WAPI-01 sub-500ms claim:** The fire-and-forget pattern (`processInboundMessage(payload).catch(log)` without `await`) ensures the 200 reply is sent before any DB write. This is correct code-level implementation. Runtime confirmation requires a live deployment (see Human Verification section).

---

### Anti-Patterns Found

No anti-patterns detected.

| File | Pattern Checked | Result |
|------|-----------------|--------|
| `vps/src/routes/webhook.ts` | TODO/FIXME, stub returns, `await processInboundMessage` | None found |
| `vps/src/services/message.ts` | Empty return, placeholder functions, console.log only | None found |
| `vps/src/services/health.ts` | Stub return, hardcoded static status | None found |
| `vps/src/cron/healthCheck.ts` | Empty cron body, placeholder | None found |
| `vps/src/index.ts` | Missing startHealthCheckCron call | None found — wired correctly |

The fire-and-forget pattern is confirmed: no `await processInboundMessage` exists in `webhook.ts`.

---

### Human Verification Required

All automated checks passed. The following items cannot be verified without a live VPS deployment, real Z-API credentials, and Supabase access.

#### 1. End-to-end Webhook Delivery + Sub-500ms Response

**Test:** Configure VPS with real env vars, trigger a Z-API webhook from WhatsApp. Check HTTP response code and timing in Z-API delivery logs.
**Expected:** VPS returns HTTP 200 before any DB write completes (within ~50ms); message appears in `messages` table after ~1 second.
**Why human:** Requires live network path: Z-API -> Nginx -> Fastify on Hostinger VPS. Timing cannot be verified statically.

#### 2. Idempotency — Duplicate Webhook

**Test:** Send the exact same webhook payload twice using `curl` with the same `messageId`. Query `SELECT count(*) FROM messages WHERE external_id = '<messageId>'`.
**Expected:** Count = 1 regardless of how many times the payload is sent.
**Why human:** The `onConflict: 'external_id', ignoreDuplicates: true` upsert is correctly coded but requires a live Supabase DB with the UNIQUE constraint on `messages.external_id` (created in Phase 1) to confirm the constraint fires correctly at runtime.

#### 3. Unknown Contact Auto-Creation

**Test:** Send a webhook with a phone number that does not exist in the `contacts` table. Query `contacts` and `conversations` for the new rows.
**Expected:** New contact row with `phone` and `senderName` as name, plus a new `conversations` row with `status='open'` and `squad_id` set to `DEFAULT_SQUAD_ID`.
**Why human:** Requires live Supabase DB with a valid `DEFAULT_SQUAD_ID` env var pointing to an existing squad UUID.

#### 4. Health-Check Cron — system_health Table Population

**Test:** Start the server with valid `ZAPI_INSTANCE_ID` and `ZAPI_TOKEN`. Wait 5 minutes. Query `SELECT * FROM system_health WHERE service = 'zapi' ORDER BY checked_at DESC LIMIT 1`.
**Expected:** At least one row exists with `service='zapi'`, `status` either `'connected'` or `'disconnected'`, and `metadata` containing the raw Z-API response JSON.
**Why human:** Cron schedule (`*/5 * * * *`) requires real wall-clock time and valid Z-API credentials to confirm the insert fires.

---

### Gaps Summary

No gaps. All automated verifications passed:

- All 9 plan-declared truths are implemented in code
- All 11 artifacts exist and are substantive
- All 7 key links are wired (import + usage confirmed)
- All 3 requirement IDs (WAPI-01, WAPI-04, WAPI-05) are fully satisfied by the implementation
- No stub patterns, placeholder returns, or TODO comments found
- Fire-and-forget pattern confirmed (no `await processInboundMessage`)

The phase is blocked only on live deployment validation — all code is complete and correctly wired.

---

_Verified: 2026-03-26T16:00:00Z_
_Verifier: Claude (gsd-verifier)_
