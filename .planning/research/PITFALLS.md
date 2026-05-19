# Pitfalls Research

**Domain:** WhatsApp Customer Service Platform — Squad-Based Inbox with Z-API, Supabase, Next.js App Router, Vercel + VPS
**Researched:** 2026-03-25
**Confidence:** HIGH (verified across official docs, community post-mortems, and Z-API documentation)

---

## Critical Pitfalls

### Pitfall 1: Z-API Session Disconnects Silently in Production

**What goes wrong:**
The Z-API session (WhatsApp Web automation underneath) silently disconnects after 2-3 days or after any connectivity hiccup on the VPS. The system continues accepting and attempting sends, but all outbound messages fail without surfacing errors to the inbox UI or agents. Status APIs may still report "connected" while the send path is broken.

**Why it happens:**
Z-API runs on top of WhatsApp Web automation. WhatsApp's servers periodically re-validate the session. If the VPS has a brief network interruption or WhatsApp rotates the session challenge, the link drops. The application code sends the message to Z-API's REST endpoint, gets a 200 response (the request queued), but the message never reaches the recipient. This failure is asynchronous and not surfaced in the immediate API response.

**How to avoid:**
- Subscribe to Z-API's `onDisconnected` and `onConnected` webhooks on the VPS. Maintain a `whatsapp_status` flag in the database.
- Display a persistent banner in the inbox UI when the connection state is not `connected`.
- Implement a health-check cron on the VPS (every 5 minutes) that calls the Z-API status endpoint and writes the result to a `system_health` table.
- Do not assume a 200 from the send endpoint means delivery. Track message delivery via the `onMessageStatus` webhook (which delivers `SENT`, `DELIVERED`, `READ` states).

**Warning signs:**
- Messages show as sent in the UI but contacts report not receiving them.
- `onMessageStatus` webhooks stop arriving for outbound messages.
- The Z-API dashboard shows a disconnected QR code screen.

**Phase to address:** Infrastructure phase (webhook receiver on VPS). Must be in place before any end-to-end message flow is tested.

---

### Pitfall 2: Z-API Is an Unofficial API — Account Ban Risk

**What goes wrong:**
Z-API operates via WhatsApp Web automation and violates Meta's Terms of Service. The linked WhatsApp number can receive a temporary ban (48-72+ hours of downtime) or a permanent ban. This is an existential risk for a customer-facing platform where the phone number IS the product.

**Why it happens:**
Meta's abuse detection flags patterns consistent with automation: high-volume rapid sends, reconnect loops after disconnects, messages to phone numbers that are not in the company's contact list, and bulk-style message cadences. Each failed reconnect attempt during a ban cooldown resets the timer.

**How to avoid:**
- Never send bulk/broadcast messages through Z-API. Keep it strictly for individual conversation replies.
- Implement rate limiting on outbound sends: no more than ~1 message per 3 seconds to any given contact.
- Add exponential backoff to any reconnect logic. Do NOT create reconnect loops.
- Keep a backup of all conversation history in the database — if the number is permanently banned, the data must survive.
- Treat this as a known operational risk. Document for stakeholders: "This setup uses an unofficial API. If WhatsApp bans the number, there is a migration path to the official Business API."

**Warning signs:**
- Z-API webhook fires `onDisconnected` with reason `banned` or `logout`.
- All sends return error status.
- Z-API dashboard shows the phone number is blocked.

**Phase to address:** Foundation/architecture phase. The decision to use Z-API vs. official API must be made consciously with stakeholder buy-in. Mitigation patterns must be baked in from day one.

---

### Pitfall 3: Supabase RLS Skipped During Prototyping, Bypassed in Production

**What goes wrong:**
RLS is disabled by default on all Supabase tables. During early development, tables are left without policies. When the app goes to production, agents can query any conversation regardless of squad membership. The bug is invisible in normal use — the queries just return more rows than they should.

**Why it happens:**
Developers prototype with the `service_role` key or in the Supabase dashboard (which bypasses RLS). Tests pass. The mistake is only caught when someone notices they can see another squad's conversations, or — worse — never caught at all.

**How to avoid:**
- Enable RLS on every table from the moment it is created. Make this a migration convention.
- Write RLS policies before writing application queries. Define the policy first, then build the query around it.
- Never use `service_role` key in browser or client-side code — ever. Use it only in server-side functions where it is explicitly required (e.g., admin operations, cron jobs).
- Test RLS by calling the Supabase client as a specific user (not admin) and asserting that cross-squad data is not returned.
- The policy for conversations: a user can select a conversation only if their `user_id` appears in the squad membership table for the conversation's `squad_id`.

**Warning signs:**
- An agent sees conversations from squads they are not assigned to.
- API routes return data without checking `auth.uid()` against squad membership.
- Supabase client is initialized with the `service_role` key in a Next.js Server Component.

**Phase to address:** Auth + permissions phase. RLS policies must be written and tested before the inbox feature is built.

---

### Pitfall 4: Supabase Session Leakage via Next.js ISR or Module-Level Client

**What goes wrong:**
A user in Squad A receives session cookies or data belonging to a user in Squad B. This is a catastrophic data breach in a multi-agent system.

**Why it happens:**
Two root causes, both Next.js App Router specific:
1. A Supabase client initialized at module scope (outside a request handler) gets reused across different requests in Vercel's Fluid Compute model, carrying one user's JWT into another user's request.
2. Any page that refreshes a Supabase auth token while ISR is enabled will have the `Set-Cookie` response header cached by the CDN. The next user to hit that cached response gets the previous user's session.

**How to avoid:**
- Always initialize the Supabase client inside the request handler (inside `async function` components or route handlers), never at the top of a module.
- Use `supabase.auth.getUser()` to validate sessions in Server Components — never `getSession()`, which does not re-validate the token against the Supabase Auth server.
- Disable ISR (`export const revalidate = 0` or `export const dynamic = 'force-dynamic'`) on every route that touches authentication or user-specific data.
- Follow the official `@supabase/ssr` package patterns for Next.js App Router, which handle the cookie proxy correctly.

**Warning signs:**
- An agent sees another agent's name or conversations after a page refresh.
- `auth.getUser()` returns a different user than the one who logged in.
- Any ISR-enabled route that calls Supabase.

**Phase to address:** Auth + session management phase. Before any protected route is built.

---

### Pitfall 5: Duplicate Messages from Webhook Retries Without Idempotency

**What goes wrong:**
Z-API delivers webhooks on an at-least-once basis. If the VPS handler takes too long to respond, Z-API retries the webhook. The system stores the same incoming message twice, creating duplicate entries in the conversation. Agents see the same message twice and, in some systems, trigger two SLA timers.

**Why it happens:**
The webhook handler does database work synchronously before returning HTTP 200. If the response takes more than a few seconds, Z-API times out and retries. The second delivery finds no deduplication guard and inserts a second row.

**How to avoid:**
- Use the `messageId` field in the Z-API webhook payload as a unique key. Add a `UNIQUE` constraint on `messages.external_id` (the Z-API message ID).
- Return HTTP 200 immediately. Do all processing (database insert, Realtime broadcast, SLA timer update) asynchronously after the acknowledgment.
- On the VPS Express handler: parse the payload, enqueue to an in-memory queue or job runner (e.g., BullMQ), return 200, process the queue in a worker.
- The `UNIQUE` constraint is the last-resort safety net — it makes duplicate inserts fail gracefully rather than silently corrupt data.

**Warning signs:**
- Conversations show the same message twice.
- Database has two rows with the same sender, timestamp, and text but different primary keys.
- SLA alerts fire twice for the same unanswered message.

**Phase to address:** Webhook receiver phase (VPS). Idempotency must be in place before any webhook processing code is written.

---

### Pitfall 6: SLA Timer Breaks on Timezone and DST Boundaries

**What goes wrong:**
The SLA alert for "1 hour without a response during business hours" fires at the wrong time — either too early, too late, or not at all — during daylight saving time transitions or when the server clock is UTC but the business rules are in `America/Sao_Paulo` time.

**Why it happens:**
The business hours are Monday–Friday, 9:00–12:00 and 13:30–18:00 in Brasília time (BRT, UTC-3). Brazil discontinued DST in 2019, so `America/Sao_Paulo` is a fixed offset, which removes one class of bug. However, JavaScript's `Date` object without timezone awareness interprets strings as UTC. A message received at `18:00:00Z` (UTC) is `15:00:00` in BRT — a valid business hour — but naive UTC comparison treats it as 18:00, which is after hours.

**How to avoid:**
- Use `date-fns-tz` or `luxon` for all business-hour calculations. Never use native `Date` for timezone-aware logic.
- Store all timestamps in UTC in the database (default Postgres/Supabase behavior). Convert to `America/Sao_Paulo` only at calculation time.
- Write a `isBusinessHour(timestamp: Date): boolean` utility function with unit tests covering edge cases: exactly 9:00, exactly 12:00, exactly 13:30, Friday 18:00, a Monday message received Sunday.
- The SLA cron job on the VPS must calculate elapsed business-hour minutes explicitly. The formula: iterate minute-by-minute (or use the `business-hours` npm library) rather than comparing raw timestamps.

**Warning signs:**
- SLA alerts fire at 6:00 AM or not at all on certain days.
- The cron job runs correctly in development (local timezone) but incorrectly in production (VPS in UTC).
- SLA calculations pass tests locally but fail in CI where the server is UTC.

**Phase to address:** SLA alert phase. Write the business-hours utility with unit tests before the cron is built.

---

### Pitfall 7: Supabase Realtime Postgres Changes Bottleneck Under RLS

**What goes wrong:**
As the number of concurrent agents grows, the inbox stops updating in real time. New messages arrive in the database but take 5-30+ seconds to appear in the UI. Eventually, some changes are never delivered.

**Why it happens:**
Supabase Realtime's Postgres Changes feature must run an RLS check for every subscribed user on every change event. With 20 agents subscribed to the `messages` table, a single new message insert triggers 20 RLS reads. Postgres Changes processes these on a single thread. When the rate of inserts exceeds the authorization throughput, events queue and delay.

**How to avoid:**
- Do NOT subscribe to `messages` table Postgres Changes with per-row RLS filters. This is the exact bottleneck scenario.
- Instead: use Supabase Realtime **Broadcast** channels. When the VPS webhook handler inserts a new message, it also calls the Supabase server-side client to broadcast an event on a channel named `squad:{squad_id}`. Agents subscribe only to their squad channels.
- This pattern removes the RLS bottleneck entirely — no per-user row authorization on Realtime, just channel membership.
- Supabase's own documentation recommends this pattern for tables with RLS at scale.

**Warning signs:**
- Inbox updates are delayed by several seconds with only 5-10 concurrent users.
- Supabase Realtime dashboard shows high message queue depths.
- Adding more agents makes the delay worse linearly.

**Phase to address:** Inbox phase. The Broadcast pattern must be chosen before any Realtime subscription code is written.

---

### Pitfall 8: Vercel Serverless Cold Starts Breaking Webhook Response Time

**What goes wrong:**
If webhook delivery is routed through Vercel (Next.js API routes) rather than the VPS, cold starts cause the response to Z-API to take 3-5 seconds. Z-API times out, marks the delivery as failed, and retries — triggering the duplicate message problem from Pitfall 5.

**Why it happens:**
Vercel serverless functions cold-start when they have not been called recently. Next.js API routes on Vercel are not suitable as primary webhook receivers for real-time messaging systems.

**How to avoid:**
- This is exactly why the VPS (Hostinger) is in the architecture for webhook receipt. The VPS runs a persistent Express/Node.js process with no cold start.
- Never point Z-API's webhook URL at a Vercel endpoint. Point it only at the VPS.
- The VPS-to-Supabase write path must also be fast. Use `supabase-js` with the `service_role` key on the VPS to bypass RLS overhead on trusted server writes.

**Warning signs:**
- Z-API dashboard shows webhook delivery failures or high retry counts.
- Duplicate messages appearing in conversations.
- Webhook URL is a `vercel.app` domain.

**Phase to address:** Infrastructure phase (VPS setup). Must be decided before Z-API is configured.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| Using `service_role` key in client-side code | Avoids RLS policy writing | Any user can read all data; complete security bypass | Never |
| Single Supabase Realtime subscription for all messages (not per-squad) | Simpler code | Performance degrades with more agents; exposes cross-squad data | Never |
| Polling database every N seconds instead of Realtime | Avoids Realtime complexity | Higher database load, poor UX latency, does not scale | Only during initial prototype, must be replaced before first real use |
| Storing message timestamps without timezone context | Simpler inserts | SLA calculations break; incorrect business-hours logic | Never — always use UTC |
| Processing Z-API webhooks synchronously before returning 200 | Simpler handler code | Duplicate messages from retries; Z-API marks deliveries as failed | Never in production |
| Skipping RLS on tables during development | Faster prototyping | Data leakage between squads in production; hard to add later | Only in local dev, never deployed |
| Pointing Z-API webhook at Vercel endpoint | No VPS to configure | Cold starts cause timeouts and duplicates | Never |

---

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| Z-API webhooks | Returning 200 only after database write completes | Return 200 immediately; process DB write and Realtime broadcast asynchronously |
| Z-API webhooks | No deduplication on `messageId` | Add `UNIQUE` constraint on `messages.external_id`; check before insert |
| Z-API outbound sends | Treating 200 response from send endpoint as confirmed delivery | Track actual delivery via `onMessageStatus` webhook events |
| Z-API session | No health monitoring | Poll `/status` endpoint every 5 minutes from VPS cron; write result to DB |
| Supabase Auth + Next.js | Initializing Supabase client at module scope in Server Components | Initialize inside request handler every time |
| Supabase Auth + Next.js | Using `getSession()` to protect server routes | Always use `getUser()` on the server — it re-validates the token |
| Supabase Realtime | Subscribing to Postgres Changes with RLS on high-traffic tables | Use Broadcast channels, push events server-side from the VPS handler |
| Supabase RLS | Writing policies after the application is built | Write RLS policies before writing application queries |
| VPS cron + Vercel | Running SLA cron on Vercel (short timeout, no persistent state) | Run cron on VPS with a persistent process manager (pm2/systemd) |

---

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| Supabase Realtime Postgres Changes + RLS on `messages` table | Inbox updates delayed 5-30s; worsens with more agents | Switch to Broadcast pattern pushed from VPS webhook handler | ~10 concurrent agents |
| No index on `conversation_id` foreign key in `messages` | Inbox query slow when conversation has many messages | Add index on `messages.conversation_id` and `messages.created_at` | ~500 messages per conversation |
| No index on RLS policy columns (`squad_id`, `user_id` in membership table) | All queries slow down; RLS evaluation bottleneck | Index every column referenced in RLS policy WHERE clauses | From day one in production |
| Loading all messages for a conversation upfront | Initial page load slow; 100+ messages fetch | Paginate messages (last 50, load-more); cursor-based pagination | ~50 messages per conversation |
| SLA cron checking every conversation on every tick | Cron takes longer than its interval; overlapping runs | Query only conversations where `last_message_at` is within the SLA window and status is open | ~200 open conversations |

---

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Exposing `service_role` key in browser bundle or client-side code | Any user can bypass RLS and read all data from all squads | Use `service_role` only in server-side code (VPS, Next.js Server Actions, API routes); use `anon` key on the client |
| No HTTPS on VPS webhook endpoint | Z-API refuses to deliver webhooks; MITM attack possible | Configure SSL on VPS (Let's Encrypt / Certbot); Z-API requires HTTPS |
| No Z-API webhook token validation | Any HTTP caller can inject fake messages | Set a secret token in Z-API and validate `X-Z-API-Token` header on every incoming webhook |
| Trusting `user_metadata` JWT claims in RLS policies | Users can modify their own metadata and escalate privileges to Admin or Líder | Store roles in a server-controlled `profiles` table; read role from DB in RLS, not from JWT metadata |
| Squad membership checked only in UI, not in RLS | An agent bypasses the UI (e.g., direct API call) and reads any squad's data | RLS policies must enforce squad visibility at the database layer regardless of UI state |
| Supabase anon key with no RLS as a "temporary" measure | Full database exposure through the public API | Enable RLS on all tables before the first deployment to any environment beyond localhost |

---

## UX Pitfalls

| Pitfall | User Impact | Better Approach |
|---------|-------------|-----------------|
| No visual indicator when WhatsApp session is disconnected | Agents send messages that silently fail; contacts don't respond; agents don't know why | Show a persistent warning banner: "WhatsApp disconnected — messages not being delivered. Contact admin." |
| Sending message without agent name prefix is possible | Contacts receive messages with no identity; breaks accountability | Enforce prefix at the API layer (server-side), not just in the UI — never trust the client to add the prefix |
| Inbox does not show which squad a conversation belongs to | Agents with multiple squad memberships lose context | Always display squad badge on conversation list items |
| SLA alert fires but there is no visual urgency in inbox | Agents don't notice overdue conversations | Show red/orange color coding and sort overdue conversations to the top of the inbox list |
| No optimistic UI on message send | 300-500ms perceived lag on every message send | Insert the message locally with a "sending" state immediately; reconcile with server confirmation |
| Conversations not sorted by most recent message | Agents miss new messages in long conversation lists | Always sort inbox by `last_message_at DESC`, not by conversation creation date |

---

## "Looks Done But Isn't" Checklist

- [ ] **Webhook receiver:** Returns HTTP 200 before processing — verify Z-API delivery success rate in the dashboard
- [ ] **Message deduplication:** UNIQUE constraint exists on `messages.external_id` — verify with a duplicate webhook replay test
- [ ] **RLS enforcement:** Tables have policies AND RLS is enabled — verify by querying as a non-admin user for cross-squad data
- [ ] **Agent name prefix:** Added server-side in the API route, not in the frontend — verify by sending via direct API call without the UI
- [ ] **SLA timer:** Uses business hours in BRT, not raw UTC diff — verify by creating a message at 11:55 AM and checking the alert fires after 1 business hour, not 1 clock hour
- [ ] **WhatsApp session health:** Status is visible in the UI and monitored by a cron — verify by manually disconnecting Z-API and checking the banner appears
- [ ] **Inbox Realtime:** Uses Broadcast, not Postgres Changes with RLS — verify by checking Supabase Realtime dashboard under load
- [ ] **Cross-squad isolation:** An agent in Squad A cannot see Squad B conversations — verify with an explicit API test using Squad A credentials requesting Squad B data
- [ ] **Z-API webhook URL:** Points to VPS, not Vercel — verify in Z-API dashboard configuration
- [ ] **Supabase client init:** No module-level client in Server Components — verify with code review of all `createClient()` call sites

---

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| Z-API account banned | HIGH | 1. Wait 48-72h for temp ban to lift. 2. If permanent, register new number or migrate to official WhatsApp Business API. 3. Restore conversation history from DB — data is safe, only the WhatsApp link is lost. |
| RLS not enabled — data leaked between squads | HIGH | 1. Enable RLS immediately. 2. Write policies. 3. Audit logs to assess what was accessible. 4. Notify affected users if data was accessed. |
| Supabase session leakage via ISR | HIGH | 1. Add `export const dynamic = 'force-dynamic'` to all affected routes immediately. 2. Invalidate all active sessions. 3. Force re-login for all users. |
| Duplicate messages in conversations | MEDIUM | 1. Add the UNIQUE constraint on `external_id`. 2. Write a one-time migration to deduplicate: keep the oldest row, delete newer duplicates with the same `external_id`. |
| SLA timers firing incorrectly | MEDIUM | 1. Fix the timezone calculation function. 2. Re-run the SLA evaluation for all open conversations. 3. Clear and re-trigger any incorrectly fired alerts. |
| Webhook cold start duplicates (if Z-API was on Vercel) | MEDIUM | 1. Move webhook endpoint to VPS. 2. Update Z-API webhook URL. 3. Deduplicate existing messages with migration. |

---

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| Z-API session disconnects silently | Infrastructure / VPS setup | Health-check endpoint returns live status; banner visible when Z-API is manually disconnected |
| Z-API account ban risk | Architecture decision (before build) | Rate limiter in place; no reconnect loops; stakeholder sign-off on risk |
| Supabase RLS skipped | Auth + permissions phase | Cross-squad API test with non-admin credentials returns 0 rows |
| Supabase session leakage via ISR | Auth + session management phase | All protected routes have `dynamic = 'force-dynamic'`; client init is inside handlers |
| Webhook duplicate messages | Webhook receiver phase (VPS) | UNIQUE constraint exists; duplicate webhook replay returns 200 but inserts 0 rows |
| SLA timer timezone bugs | SLA alert phase | Unit tests for `isBusinessHour()` covering BRT edge cases all pass |
| Supabase Realtime RLS bottleneck | Inbox / Realtime phase | Load test with 10+ agents shows <500ms inbox update latency |
| Vercel cold start on webhook | Infrastructure phase | Z-API webhook URL points to VPS; verified in Z-API dashboard |

---

## Sources

- Z-API official docs — bans and blocks: https://developer.z-api.io/en/tips/blockednumbernew
- Z-API official docs — webhook on message received: https://developer.z-api.io/en/webhooks/on-message-received
- Z-API official docs — unofficial vs official comparison: https://developer.z-api.io/en/tips/Z-APIvsAPI-OFICIAL
- Supabase docs — Realtime Postgres Changes: https://supabase.com/docs/guides/realtime/postgres-changes
- Supabase docs — Realtime limits: https://supabase.com/docs/guides/realtime/limits
- Supabase docs — RLS performance best practices: https://supabase.com/docs/guides/troubleshooting/rls-performance-and-best-practices-Z5Jjwv
- Supabase docs — Next.js server-side auth: https://supabase.com/docs/guides/auth/server-side/nextjs
- Supabase blog — Realtime RLS announcement: https://supabase.com/blog/realtime-row-level-security-in-postgresql
- Chatwoot discussion — duplicate webhook events: https://github.com/orgs/chatwoot/discussions/7575
- Vercel KB — serverless function timeout: https://vercel.com/kb/guide/what-can-i-do-about-vercel-serverless-functions-timing-out
- whatsapp-web.js GitHub — session disconnect issues: https://github.com/pedroslopez/whatsapp-web.js/issues/3224
- HookDeck — WhatsApp webhooks best practices: https://hookdeck.com/webhooks/platforms/guide-to-whatsapp-webhooks-features-and-best-practices
- Leanware — Supabase best practices: https://www.leanware.co/insights/supabase-best-practices
- Medium — Supabase Realtime RLS fix: https://medium.com/@kidane10g/supabase-realtime-stops-working-when-rls-is-enabled-heres-the-fix-154f0b43c69a

---
*Pitfalls research for: WhatsApp Customer Service Platform (DigisacSquad)*
*Researched: 2026-03-25*
