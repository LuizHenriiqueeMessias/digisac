# Project Research Summary

**Project:** DigisacSquad — WhatsApp Customer Service Platform
**Domain:** Multi-agent WhatsApp inbox with squad-based segmentation
**Researched:** 2026-03-25
**Confidence:** HIGH

## Executive Summary

DigisacSquad is an internal customer service platform that replaces Digisac for a team operating a shared WhatsApp number. The core architectural challenge is routing inbound WhatsApp messages — received via Z-API, an unofficial Brazilian WhatsApp automation API — to the correct squad's inbox, while enforcing strict visibility isolation at the database layer. Every major competitor (Digisac, Zenvia, Take Blip) supports multi-agent inboxes and team segmentation, but none enforces per-squad conversation visibility at the database level; this is the primary differentiator and must be implemented with Supabase Row-Level Security, not UI filters.

The recommended approach is a dual-server architecture: the main application runs on Next.js 16 (App Router) deployed to Vercel, while a lightweight Fastify server on a Hostinger VPS handles Z-API webhooks and SLA cron jobs. This split is not optional — it is dictated by hard constraints: Z-API requires a stable static IP for webhook delivery (Vercel's serverless URLs are unsuitable), and SLA business-hours calculations require a persistent cron runner (Vercel has no persistent processes). Supabase handles authentication, PostgreSQL storage with RLS policies, and Realtime push notifications to connected agents.

The top risks are operational and architectural, not purely technical. Z-API is an unofficial API built on WhatsApp Web automation and carries a real account ban risk. Supabase Realtime's Postgres Changes feature degrades severely under load with RLS-enabled tables — the correct pattern is Broadcast channels pushed server-side from the VPS, not per-row Postgres Changes subscriptions. Both of these patterns must be established in the first phases of the build; retrofitting them later is expensive. Security decisions — particularly keeping `service_role` keys out of the browser and writing RLS policies before application queries — must be non-negotiable conventions from day one.

---

## Key Findings

### Recommended Stack

The stack is tightly constrained by project requirements (Next.js, Supabase, Z-API, Vercel, Hostinger VPS) and the research confirms these constraints are sound. Next.js 16 (App Router, Turbopack, React 19.2 with stable React Compiler) is the current stable version with one critical breaking change: `cookies()` and `headers()` are now async and require `await`. The deprecated `middleware.ts` is renamed to `proxy.ts` in v16. Tailwind v4 + shadcn/ui is fully compatible as of February 2025. Zod v4 is 6-14x faster than v3 but requires `@hookform/resolvers` v5 — a version pairing that must not be mixed.

On the VPS, Fastify 5.x outperforms Express at webhook throughput and has first-class TypeScript support. `node-cron` is preferred over Supabase `pg_cron` for SLA alerts because the business-hours logic (Monday-Friday 9:00-12:00 / 13:30-18:00 BRT, with lunch pause) is complex conditional logic better expressed in TypeScript than SQL. All timestamps must be stored as UTC; BRT conversion happens at calculation time only.

**Core technologies:**
- **Next.js 16 (App Router):** Full-stack framework — Turbopack default, React 19.2, async request APIs required
- **Supabase (JS 2.99.x):** PostgreSQL + Auth + Realtime — single SDK; `@supabase/ssr` replaces deprecated `auth-helpers`
- **Tailwind CSS v4 + shadcn/ui:** Styling — CSS-first config, full compatibility with React 19 since Feb 2025
- **Zustand 5.x:** Client state for inbox UI (active conversation, squad filter, draft) — avoids prop drilling without Redux overhead
- **Fastify 5.x (VPS):** Webhook receiver — 2-3x Express throughput, static IP guarantees Z-API delivery
- **node-cron 3.x (VPS):** SLA scheduler — persistent cron, business-hours logic in TypeScript
- **date-fns 4.x:** Business-hours calculation — modular, no DST issues (Brazil dropped DST in 2019)
- **Zod 4.x + @hookform/resolvers 5.x:** Validation — 6-14x faster than Zod v3; resolver version pairing is critical
- **TanStack React Query 5.x:** Server state + Supabase Realtime complement for initial data fetch + live updates

**What not to use:** Pages Router, `@supabase/auth-helpers-nextjs` (deprecated), Moment.js, `serverRuntimeConfig`/`publicRuntimeConfig` (removed in v16), Vercel Cron Jobs (1/min max, insufficient for SLA), `service_role` key in client code.

### Expected Features

Research was cross-referenced against Digisac, Zenvia, Take Blip, WATI, and DelightChat. All features in the v1 MVP are table stakes for this category — without them the tool cannot replace Digisac.

**Must have (table stakes — v1 launch):**
- Auth with three roles (Admin, Squad Leader, Agent) — nothing is safe without identity
- Squad CRUD with member assignment — core organizational unit
- Contact CRUD with default squad assignment — who agents talk to
- WhatsApp receive via Z-API webhook — inbound messages land in the system
- WhatsApp send via Z-API REST with agent name prefix (`*Name:* message`) — agents can reply
- Shared inbox with squad-scoped visibility enforced by Supabase RLS — the core product
- Supabase Realtime live inbox updates — without this the inbox feels like email
- Conversation status (open / resolved) — operational hygiene
- SLA alert: flag unanswered conversations after 1 business hour — stated operational pain point
- Dashboard: open conversations, avg response time, alerts fired, message volume, agent ranking

**Should have (competitive — v1.x after validation):**
- Quick replies / canned responses — triggered when agents complain about repetitive typing
- Conversation search — triggered when inbox exceeds ~200 historical conversations
- Advanced inbox filters (status, date range beyond squad) — triggered when multiple squads run simultaneously
- Internal notes (agent-only comments) — triggered when squad leads ask for coordination tools

**Defer (v2+):**
- Conversation transfer between squads (ownership model complexity)
- NPS/CSAT surveys (Meta template approval required)
- AI suggested replies / summarization (needs volume data to justify cost)
- Chatbot / automated flows (fundamentally different product scope — do not build in v1)
- Mobile PWA (web-first covers the use case)

**Anti-features to explicitly exclude from v1:** Chatbot flows, multi-channel (Telegram/Instagram/email), broadcast/bulk messages, real-time typing indicators (Z-API does not expose them), NPS surveys.

### Architecture Approach

The system is a dual-server architecture with clear responsibility boundaries. Vercel hosts the Next.js UI and authenticated API routes. The Hostinger VPS runs two long-lived processes: a Fastify webhook receiver (receives Z-API POST events, writes to Supabase via `service_role`) and a `node-cron` SLA checker (queries open conversations every 5 minutes, writes pre-computed `sla_alerts` rows). Supabase is the single source of truth: PostgreSQL with RLS, Auth with JWT, and Realtime for push events. The Realtime pattern must use Broadcast channels (pushed server-side from the VPS webhook handler), not Postgres Changes subscriptions — this is critical for performance at scale.

**Major components:**
1. **VPS Fastify Webhook Receiver** — receives Z-API events; responds HTTP 200 immediately; upserts contacts, finds/creates conversations, inserts messages via `service_role`
2. **VPS node-cron SLA Checker** — fires every 5 minutes; calculates elapsed business hours in BRT; writes pre-computed `sla_alerts` rows; never runs on Vercel
3. **Supabase PostgreSQL + RLS** — source of truth; RLS policies enforce squad visibility at DB layer (not UI); indexes required on `squad_id`, `contact_id`, `last_inbound_at` before launch
4. **Supabase Realtime (Broadcast)** — VPS handler broadcasts to `squad:{squad_id}` channels; browsers subscribe only to their squad channels; bypasses the Postgres Changes + RLS bottleneck
5. **Next.js Route Handlers** — authenticated send-message, CRUD squads/contacts; user JWT applies RLS; `service_role` key never touches client code
6. **Next.js React Client** — inbox UI (Client Components with Zustand state, Realtime subscribers); admin panels; dashboard

**Build order dictated by dependencies:** DB schema + RLS → Auth + session → Squad + Contact CRUD → VPS Webhook Receiver → Inbox UI + Realtime → Outbound send → SLA cron → Dashboard metrics

### Critical Pitfalls

1. **Z-API silent session disconnects** — Subscribe to `onDisconnected`/`onConnected` webhooks; maintain `whatsapp_status` in DB; show persistent banner in UI when disconnected. Health-check cron every 5 minutes. A 200 from the send endpoint is not confirmed delivery — track via `onMessageStatus` webhook.

2. **Supabase Realtime Postgres Changes + RLS bottleneck** — With 10+ concurrent agents, inbox updates slow to 5-30 seconds. Use Broadcast channels (VPS pushes events to `squad:{squad_id}` after inserting a message) instead of per-row Postgres Changes subscriptions. Must be the initial implementation choice — retrofitting is painful.

3. **Webhook duplicate messages without idempotency** — Z-API delivers webhooks at-least-once. Return HTTP 200 immediately; process asynchronously. Add `UNIQUE` constraint on `messages.external_id` (Z-API message ID) as a safety net. Without this, duplicate messages and double SLA alerts are inevitable.

4. **Supabase RLS skipped during development, absent in production** — Enable RLS on every table at creation time. Write policies before application queries. Test with non-admin credentials. Never deploy even to staging without RLS enabled.

5. **Supabase session leakage via module-level client or ISR** — Initialize Supabase client inside every request handler, never at module scope. Use `getUser()` not `getSession()` on the server. Disable ISR (`export const dynamic = 'force-dynamic'`) on all auth-touching routes.

6. **SLA timer timezone bugs** — Server runs UTC; business hours are BRT (UTC-3, fixed — Brazil dropped DST in 2019). Use `date-fns-tz` for all business-hour math. Store all timestamps as UTC. Write `isBusinessHour(timestamp)` utility with unit tests covering edge cases (exactly 9:00, 12:00, 13:30, Friday 18:00) before building the cron.

7. **Z-API account ban risk** — Z-API violates Meta ToS. Never send bulk messages through it. Rate-limit outbound sends (~1 per 3 seconds per contact). Use exponential backoff on reconnects (no reconnect loops). Treat as a known operational risk with documented stakeholder sign-off.

---

## Implications for Roadmap

Based on the dependency graph from ARCHITECTURE.md and the pitfall-to-phase mapping from PITFALLS.md, research suggests an 8-phase build order. Each phase delivers a working vertical slice; no phase is optional or can be reordered without breaking a downstream dependency.

### Phase 1: Database Foundation + RLS
**Rationale:** Everything else depends on schema and RLS. Writing policies before application queries is the single most important convention — retrofitting RLS after queries are written causes regressions and security gaps.
**Delivers:** Complete DB schema migrations, RLS policies on all tables, indexes on `squad_id`/`contact_id`/`last_inbound_at`, Supabase types generated via CLI.
**Addresses:** Auth (role model locked), Squad/Contact/Conversation/Message/SLA tables defined.
**Avoids:** Pitfall 3 (RLS skipped), Pitfall 7 (missing indexes).
**Research flag:** Standard patterns — Supabase RLS docs are high-quality and official.

### Phase 2: Authentication + Session Management
**Rationale:** No protected route or API can be built before identity is established. Role model (Admin/Leader/Agent) must be locked here — changing it later breaks all RLS policies.
**Delivers:** Login page, Supabase Auth integration via `@supabase/ssr`, `proxy.ts` middleware session guard, three-role model stored in `profiles` table (not JWT metadata), all protected routes behind session check.
**Addresses:** Auth + roles (P1 feature), admin-managed account creation (no self-signup).
**Avoids:** Pitfall 4 (module-level client / ISR session leakage), security mistake of trusting JWT `user_metadata` for roles.
**Research flag:** Standard patterns — `@supabase/ssr` docs are authoritative; Next.js 16 `proxy.ts` rename must be applied.

### Phase 3: Squad + Contact CRUD
**Rationale:** Squad and contact management are prerequisites for conversation assignment and RLS filtering. Simple CRUD but must be correct before anything subscribes to it.
**Delivers:** Admin UI for squads (create, assign members), contact management (create, link to default squad), all API routes behind role checks.
**Addresses:** Squad CRUD (P1), Contact CRUD (P1), squad-scoped visibility setup.
**Avoids:** None specific — but incorrect squad-member relations here will silently break RLS policies in all downstream phases.
**Research flag:** Standard patterns — CRUD with Zod validation and react-hook-form is well-documented.

### Phase 4: VPS Infrastructure + Webhook Receiver
**Rationale:** Inbound messages cannot enter the system until the VPS receiver is running. This is the first phase with external dependencies (Z-API, Hostinger, HTTPS/SSL). Must be proven end-to-end before the inbox UI is built on top of it.
**Delivers:** Fastify 5 server on VPS with PM2 process manager, HTTPS via Let's Encrypt/Caddy, Z-API webhook endpoint registered and validated, idempotent message insertion (UNIQUE constraint on `external_id`, async processing, HTTP 200 before DB work), Z-API connection health-check cron writing to `system_health` table.
**Addresses:** WhatsApp receive (P1), agent name prefix enforced server-side, Z-API session monitoring.
**Avoids:** Pitfall 1 (Z-API silent disconnects), Pitfall 5 (webhook duplicates), Pitfall 8 (Vercel cold starts on webhook — this is why the VPS exists).
**Research flag:** Needs research-phase during planning — Z-API webhook payload shapes, VPS provisioning steps, SSL configuration specifics, and Fastify integration patterns need verification against current Z-API docs.

### Phase 5: Inbox UI + Realtime
**Rationale:** The core product. Requires schema (Phase 1), auth (Phase 2), squad setup (Phase 3), and real message data (Phase 4) to be meaningful. The Realtime pattern (Broadcast, not Postgres Changes) must be the initial implementation.
**Delivers:** Conversation list with squad filter (Zustand), message thread view, Supabase Realtime Broadcast subscriptions on `squad:{squad_id}` channels, conversation status (open/resolved), unread indicators, inbox sorted by `last_message_at DESC`.
**Addresses:** Shared inbox (P1), real-time updates (P1), squad-scoped visibility (P1), conversation status (P1).
**Avoids:** Pitfall 7 (Postgres Changes + RLS bottleneck — use Broadcast from day one), UX pitfall of missing squad badge on conversation list items.
**Research flag:** Standard patterns — Supabase Broadcast channel pattern is documented; Zustand inbox state is well-understood.

### Phase 6: Outbound Message Sending
**Rationale:** Agents can receive but not reply until this phase. Short phase but separating it makes the inbox smoke-testable with real inbound data before adding send complexity.
**Delivers:** POST `/api/messages/send` Route Handler (validate session, check squad membership, prepend `*Name:* ` server-side, call Z-API REST, write to DB), optimistic UI on message send, message delivery tracking via `onMessageStatus` webhook on VPS.
**Addresses:** WhatsApp send (P1), agent name prefix (P1, server-enforced).
**Avoids:** UX pitfall of allowing send without name prefix; security pitfall of trusting client-side prefix addition.
**Research flag:** Standard patterns — Z-API send-text endpoint is documented.

### Phase 7: SLA Alert System
**Rationale:** Depends on inbox message data (Phase 5-6) and requires validated business-hours utility before the cron is built.
**Delivers:** `isBusinessHour(timestamp, timezone='America/Sao_Paulo')` utility with full unit test coverage, VPS `node-cron` SLA checker firing every 5 minutes (queries only open conversations with unanswered messages, skips outside business hours and lunch), pre-computed `sla_alerts` table rows, Realtime Broadcast alerting the inbox and dashboard.
**Addresses:** SLA alert system (P1), business-hours-aware timer (differentiator).
**Avoids:** Pitfall 6 (SLA timezone bugs — unit tests cover BRT edge cases before cron is written), performance trap of calculating SLA at query time (pre-compute via cron).
**Research flag:** Needs validation — `date-fns-tz` vs `luxon` for BRT interval arithmetic; confirm Brazil/Sao_Paulo IANA timezone behavior; verify `node-cron` expression for every-5-minutes.

### Phase 8: Dashboard + Metrics
**Rationale:** Last phase because it is derived data — needs message events from Phase 5-6 and alert data from Phase 7. Dashboard queries are read-only against pre-computed tables; relatively low implementation risk.
**Delivers:** Dashboard page with: open conversations count, average first-response time per agent, SLA alerts fired/resolved, message volume by squad, agent performance ranking (leaderboard), visual urgency for overdue conversations (color coding, sort to top).
**Addresses:** Metrics dashboard (P1), agent performance ranking (differentiator).
**Avoids:** Building dashboard without event data (phases 5-7 provide this).
**Research flag:** Standard patterns — TanStack Query for data fetching, shadcn/ui chart components, aggregation queries against existing tables.

### Phase Ordering Rationale

- **DB first, always:** Every feature's correctness depends on schema and RLS. This is the most expensive to retrofit.
- **Auth before any feature:** Role model drives RLS policies, API authorization, and UI visibility. Changing roles mid-build breaks all of the above.
- **VPS before inbox:** The inbox is only useful with real data. Proving the VPS → Supabase → Realtime pipeline end-to-end before building UI prevents building on an unvalidated foundation.
- **Realtime pattern locked at Phase 5:** Broadcast vs. Postgres Changes is an architectural choice that cannot be easily swapped later. Research is unambiguous: use Broadcast.
- **SLA before dashboard:** Dashboard displays SLA alert counts and response times. It has nothing to show without Phase 7 data.
- **No phase can skip RLS validation:** Every phase that introduces a new table or query must verify non-admin credentials cannot access cross-squad data.

### Research Flags

Phases likely needing `/gsd:research-phase` during planning:
- **Phase 4 (VPS + Webhook Receiver):** Z-API webhook payload shapes may have changed; VPS provisioning and SSL setup have environment-specific steps; Fastify 5 integration with `@supabase/supabase-js` for async queue patterns needs verification.
- **Phase 7 (SLA System):** Business-hours interval arithmetic with `date-fns-tz` edge cases; confirm `America/Sao_Paulo` IANA identifier returns fixed UTC-3 (no DST); verify that `node-cron` `*/5 * * * *` expression behaves correctly under PM2 restart.

Phases with standard, well-documented patterns (skip research-phase):
- **Phase 1 (DB + RLS):** Supabase RLS docs are authoritative and complete.
- **Phase 2 (Auth):** `@supabase/ssr` Next.js App Router guide is the definitive reference; `proxy.ts` rename is documented in the Next.js 16 upgrade guide.
- **Phase 3 (CRUD):** react-hook-form + Zod v4 + shadcn/ui patterns are standard and well-documented.
- **Phase 5 (Inbox + Realtime):** Supabase Broadcast channel pattern is documented; the pattern choice is clear.
- **Phase 6 (Outbound Send):** Z-API send-text endpoint is stable and documented.
- **Phase 8 (Dashboard):** Read-only aggregation queries; standard chart components.

---

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | All versions verified against npm and official docs as of 2026-03-25. Version pairings (Zod v4 / resolvers v5, Tailwind v4 / shadcn/ui, Fastify 5 / Node 20) are explicitly confirmed. |
| Features | HIGH | Cross-referenced against 5+ competitor platforms. MVP scope is conservative and clearly justified. Anti-features section prevents scope creep. |
| Architecture | HIGH | Dual-server split is dictated by hard technical constraints (Z-API static IP, persistent cron). RLS patterns and Realtime Broadcast recommendation are verified against official Supabase docs. |
| Pitfalls | HIGH | 8 critical pitfalls documented with prevention strategies, warning signs, and recovery costs. All verified via official docs, community post-mortems, and Z-API documentation. |

**Overall confidence:** HIGH

### Gaps to Address

- **Z-API webhook payload schema:** The exact JSON structure of Z-API's `onMessageReceived` payload (field names, nesting, optional fields) needs hands-on verification during Phase 4 implementation. The docs describe it at a high level; normalization code should be written defensively.
- **Z-API Broadcast channel naming:** The exact Supabase Broadcast channel naming convention (`squad:{squad_id}`) and whether the VPS Supabase client can push Broadcast events from server-side is assumed based on Supabase docs — confirm this pattern works with `supabase-js` service_role client before committing to it in Phase 5.
- **Supabase plan limits for Realtime:** At 20+ concurrent agents, Supabase's free/pro plan concurrent connection limits may become a factor. Verify the Supabase plan in use against Realtime connection limits before Phase 5 launch.
- **Z-API rate limit specifics:** The "~1 message per 3 seconds" rate limit recommendation is a community-derived safe threshold, not an officially published Z-API limit. Verify with Z-API support or test empirically during Phase 6.

---

## Sources

### Primary (HIGH confidence)
- [Next.js 16 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-16) — v16.2.1, async APIs, `proxy.ts` rename, Turbopack default
- [Supabase JS npm](https://www.npmjs.com/package/@supabase/supabase-js) — v2.99.3, Node 18 dropped at 2.79
- [Supabase Realtime with Next.js](https://supabase.com/docs/guides/realtime/realtime-with-nextjs) — Broadcast vs Postgres Changes patterns
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — RLS policy patterns and squad visibility
- [Supabase SSR Next.js Auth](https://supabase.com/docs/guides/auth/server-side/nextjs) — session management, `getUser()` vs `getSession()`
- [Z-API Developer Docs](https://developer.z-api.io/en) — REST + webhook architecture, Client-Token auth, HTTPS requirement
- [Z-API Webhooks Introduction](https://developer.z-api.io/en/webhooks/introduction) — event types, at-least-once delivery
- [Z-API Account Ban Risk](https://developer.z-api.io/en/tips/blockednumbernew) — ban conditions and avoidance
- [shadcn/ui Tailwind v4 Docs](https://ui.shadcn.com/docs/tailwind-v4) — compatibility confirmed February 2025
- [Zod v4 Release Notes](https://zod.dev/v4) — 4.3.6, `@hookform/resolvers` v5 required
- [Vercel Cron Job Limitations](https://vercel.com/docs/cron-jobs) — no persistent processes, 1/min max
- [Supabase Realtime Limits](https://supabase.com/docs/guides/realtime/limits) — concurrent connection caps
- [Supabase RLS Performance Best Practices](https://supabase.com/docs/guides/troubleshooting/rls-performance-and-best-practices-Z5Jjwv) — Realtime + RLS bottleneck

### Secondary (MEDIUM confidence)
- [Fastify vs Express 2025](https://betterstack.com/community/guides/scaling-nodejs/fastify-express/) — throughput comparison
- [Multi-Tenant RLS on Supabase](https://dev.to/blackie360/-enforcing-row-level-security-in-supabase-a-deep-dive-into-lockins-multi-tenant-architecture-4hd2) — squad isolation pattern
- [Digisac Manual](https://digisac.gitbook.io/manual-digisac-2-0/chat-de-atendimento) — competitor feature reference
- [7 Best WhatsApp Multi-Agent Platforms 2025](https://www.delightchat.io/blog/whatsapp-multiple-agent) — competitor analysis
- [Supabase Realtime RLS Fix](https://medium.com/@kidane10g/supabase-realtime-stops-working-when-rls-is-enabled-heres-the-fix-154f0b43c69a) — Broadcast pattern community validation

### Tertiary (LOW confidence — needs validation during implementation)
- Z-API outbound rate limit of ~1 msg/3s — community-derived threshold, not officially documented
- `supabase-js` service_role Broadcast push from VPS — inferred from docs, needs end-to-end test

---
*Research completed: 2026-03-25*
*Ready for roadmap: yes*
