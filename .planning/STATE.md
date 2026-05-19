---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: completed
stopped_at: Completed quick-260330-ec5-PLAN.md
last_updated: "2026-03-30T00:00:00Z"
last_activity: "2026-03-30 — Completed quick task 260330-ec5: Envio de mídia e marcação de usuários com @ no inbox"
progress:
  total_phases: 9
  completed_phases: 7
  total_plans: 35
  completed_plans: 33
  percent: 91
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-03-25)

**Core value:** Atendentes veem apenas as conversas dos squads aos quais estão vinculados, garantindo organização e privacidade entre equipes que compartilham o mesmo número de WhatsApp.
**Current focus:** Phase 7 — SLA Alert System (Plan 05 remaining)

## Current Position

Phase: 8 of 9 (next phase)
Plan: Phase 7 complete (5/5 plans done)
Status: Phase 7 complete — SLA Alert System fully integrated
Last activity: 2026-03-26 — Phase 7 complete: SLA inbox integration (useSlaAlerts hook, PushPermissionBanner, amber highlight, alerted-first sort)

Progress: [████████░░] 91%

## Performance Metrics

**Velocity:**
- Total plans completed: 1
- Average duration: 2 min
- Total execution time: 0.03 hours

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 01-database-foundation | 1 | 2 min | 2 min |

**Recent Trend:**
- Last 5 plans: 01-01 (2 min)
- Trend: —

*Updated after each plan completion*
| Phase 01-database-foundation P02 | 2 | 1 tasks | 1 files |
| Phase 01-database-foundation P03 | 3min | 3 tasks | 5 files |
| Phase 04-vps-infrastructure-webhook-receiver P01 | 2min | 2 tasks | 10 files |
| Phase 04-vps-infrastructure-webhook-receiver P02 | 3min | 2 tasks | 5 files |
| Phase 02-authentication P01 | 15min | 2 tasks | 24 files |
| Phase 02-authentication P02 | 2min | 1 tasks | 0 files |
| Phase 02-authentication P03 | 2min | 2 tasks | 2 files |
| Phase 02-authentication P04 | 8min | 2 tasks | 7 files |
| Phase 02-authentication P05 | 10min | 2 tasks | 1 files |
| Phase 03-squad-contact-management P01 | 2min | 2 tasks | 9 files |
| Phase 03-squad-contact-management P03 | 4min | 2 tasks | 5 files |
| Phase 03-squad-contact-management P02 | 4min | 2 tasks | 4 files |
| Phase 03-squad-contact-management P04 | 2min | 2 tasks | 5 files |
| Phase 08-dashboard-metrics P01 | 8min | 2 tasks | 6 files |
| Phase 08-dashboard-metrics P02 | 5min | 2 tasks | 6 files |
| Phase 08-dashboard-metrics P03 | 3min | 1 tasks | 2 files |
| Phase 05-inbox-ui-realtime PP01 | 2min | 2 tasks | 2 files |
| Phase 05-inbox-ui-realtime P02 | 2min | 3 tasks | 3 files |
| Phase 05-inbox-ui-realtime P04 | 2min | 2 tasks | 4 files |
| Phase 05-inbox-ui-realtime PP03 | 5min | 2 tasks | 8 files |
| Phase 05-inbox-ui-realtime P05 | 5min | 1 tasks | 3 files |
| Phase 06-outbound-message-sending P00 | 4min | 2 tasks | 8 files |
| Phase 06-outbound-message-sending P01 | 8min | 2 tasks | 6 files |
| Phase 06-outbound-message-sending P02 | 2min | 2 tasks | 5 files |
| Phase 07-sla-alert-system P02 | 4min | 2 tasks | 6 files |
| Phase 07-sla-alert-system P01 | 6min | 2 tasks | 4 files |
| Phase 07-sla-alert-system P04 | 3min | 2 tasks | 4 files |
| Phase 07-sla-alert-system P03 | 7min | 2 tasks | 10 files |
| Phase 07-sla-alert-system P05 | 3min | 2 tasks | 4 files |
| Phase 09-media-message-support P02 | 5min | 3 tasks | 5 files |
| Phase 09-media-message-support P03 | 5min | 1 tasks | 3 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- Architecture: Dual-server split — Vercel (Next.js) + Hostinger VPS (Fastify webhook + node-cron). Not optional; Z-API requires static IP.
- Realtime: Use Supabase Broadcast channels (VPS pushes to squad:{squad_id}), NOT Postgres Changes. Postgres Changes + RLS degrades severely under load.
- Auth: Roles stored in profiles table, not JWT metadata. Changing this later breaks all RLS policies.
- Schema: RLS enabled at table creation time, policies written before application queries. Non-negotiable.
- 01-01: conversations.squad_id is non-nullable FK to squads — conversation visibility is independent of contacts.default_squad_id (CONV-01 structural requirement)
- 01-01: messages.external_id is nullable text with UNIQUE constraint — nullable because outbound messages have no Z-API ID at insert time; UNIQUE for webhook idempotency
- [Phase 01-database-foundation]: 01-02: contacts and squads tables use open SELECT (true) for UI functionality — conversation visibility (the actual sensitive data) is squad-scoped via RLS on conversations table
- [Phase 01-database-foundation]: 01-02: RLS pattern established — always (select auth.uid()) for caching, squad_id IN (SELECT squad_id FROM squad_members ...) for membership checks, roles from public.profiles never JWT
- [Phase 01-database-foundation]: 01-03: Partial index WHERE status='open' on conversations — SLA cron excludes closed rows entirely; idx_squad_members_user_id critical for RLS subquery performance on every authenticated SELECT
- [Phase 01-database-foundation]: 01-03: src/types/database.ts generated from live Supabase schema via supabase gen types — never manually edited; npm run db:types script regenerates it
- [Phase 04-vps-infrastructure-webhook-receiver]: 04-01: VPS uses ESM (type:module) + Fastify 5 + tsx dev runner + tsc prod build; Client-Token validation via plugin preHandler hook; group/outbound return 200+skipped to prevent Z-API retries; service_role Supabase client with autoRefreshToken:false+persistSession:false
- [Phase 04-vps-infrastructure-webhook-receiver]: 04-02: Fire-and-forget webhook processing — processInboundMessage not awaited; returns 200 before DB writes for sub-500ms Z-API compliance
- [Phase 04-vps-infrastructure-webhook-receiver]: 04-02: DEFAULT_SQUAD_ID env var as fallback squad — contacts without default_squad_id routed to configurable fallback, not hardcoded UUID
- [Phase 04-vps-infrastructure-webhook-receiver]: 04-02: Broadcast channel cleanup via removeChannel() after each push to prevent channel accumulation on long-running VPS process
- [Phase 02-authentication]: Next.js 16 renamed middleware.ts to proxy.ts — use export async function proxy() in src/proxy.ts
- [Phase 02-authentication]: Tailwind v4 uses @tailwindcss/postcss plugin and @import tailwindcss in CSS instead of v3 directives
- [Phase 02-authentication]: jest.config.ts imports from next/jest.js (with .js extension) for ESM compatibility in Jest 30
- [Phase 02-authentication]: Next.js 16 src/proxy.ts pre-created in Plan 01 bootstrap — Plan 02 verified complete without new commits
- [Phase 02-authentication]: Login page wraps useSearchParams in Suspense boundary for Next.js static build compatibility
- [Phase 02-authentication]: Auth errors normalized to 'Email ou senha incorretos' to prevent user enumeration
- [Phase 02-authentication]: Protected layout uses getClaims() not getSession() for defense-in-depth auth check
- [Phase 02-authentication]: Admin users page uses table + modal pattern (not standalone page) per user decision
- [Phase 02-authentication]: Atomic user creation: deleteUser rollback if profile insert fails to prevent orphaned auth users
- [Phase 02-authentication]: Custom access token hook must be registered in Supabase Dashboard before role-protected routes work
- [Phase 02-authentication]: First admin user bootstrapped via Supabase Dashboard SQL editor — create-user API requires existing admin session
- [Phase 03-squad-contact-management]: Route group layouts use getUser() + profiles DB query for explicit role verification
- [Phase 03-squad-contact-management]: contactSchema transforms empty string to null for optional default_squad_id FK
- [Phase 03-squad-contact-management]: Separate contactFormSchema (input shape) from contactSchema (output shape with transform) to satisfy react-hook-form resolver types
- [Phase 03-squad-contact-management]: SquadForm uses single useState for create-mode open state; edit-mode controlled by SquadTable parent — avoids duplicate dialog instances
- [Phase 03-squad-contact-management]: deleteSquad called directly with useTransition (not useActionState) for pending state without form binding
- [Phase 03-squad-contact-management]: MemberTable uses readOnly prop to serve both admin write and leader read-only views from a single component
- [Phase 03-squad-contact-management]: Leader membership authorization done server-side before rendering — redirect to /unauthorized if not a squad member
- [Phase 03-squad-contact-management]: availableUsers for add-member dropdown filtered server-side using memberUserIds Set — no client filtering needed
- [Phase 08-dashboard-metrics]: getPeriodStart uses setUTCHours(3,0,0,0) for BRT midnight boundary — fixed UTC-3, no DST in Brazil since 2019
- [Phase 08-dashboard-metrics]: first_response_time_stats is SECURITY INVOKER so RLS policies apply automatically without bypassing auth
- [Phase 08-dashboard-metrics]: Server components for pure display (MetricCard, SlaSummaryCard, AgentRankingTable) — no client boundary needed since no interactivity
- [Phase 08-dashboard-metrics]: DashboardFilters uses router.replace (not push) to avoid growing browser history per filter change; squad change clears agent param
- [Phase 08-dashboard-metrics]: Dashboard page uses get_my_profile RPC and Suspense boundary around DashboardFilters for useSearchParams compatibility; weighted average for response time KPI
- [Phase 05-inbox-ui-realtime]: unread_count uses denormalized column on conversations (Option A) — sufficient for squad-level unread in v1, no per-agent granularity needed
- [Phase 05-inbox-ui-realtime]: body_tsv uses GENERATED ALWAYS AS with 'portuguese' dictionary — Postgres auto-maintains, no application-level tsvector updates needed
- [Phase 05-inbox-ui-realtime]: queries.ts accepts SupabaseClient as parameter to avoid module-scope instantiation — prevents session leakage in SSR context
- [Phase 05-inbox-ui-realtime]: searchConversations uses plainto_tsquery (type:plain) not to_tsquery to safely handle arbitrary user input
- [Phase 05-inbox-ui-realtime]: useLayoutEffect for scroll anchoring fires before paint to prevent jump on older-page prepend
- [Phase 05-inbox-ui-realtime]: staleTime: Infinity on messages query — Broadcast keeps cache fresh, no background refetch polling
- [Phase 05-inbox-ui-realtime]: use-debounce v10 exports useDebounce (not useDebouncedValue) — aliased in SearchBar import
- [Phase 05-inbox-ui-realtime]: QueryClientProvider added to root layout via Providers component — required for React Query hooks in inbox
- [Phase 05-inbox-ui-realtime]: squadIds.join(',') used as useEffect dep in useConversationRealtime to avoid array reference re-renders
- [Phase 05-inbox-ui-realtime]: InboxLayout is use client — reads activeConversationId from Zustand, fetches conversations via React Query
- [Phase 05-inbox-ui-realtime]: Mobile /inbox/[id] route fetches conversation server-side via RLS-enforced query; redirects to /inbox if unauthorized
- [Phase 06-outbound-message-sending]: vitest used in Phase 6 instead of jest — lighter config, native ESM, compatible with both Next.js root and Fastify vps
- [Phase 06-outbound-message-sending]: Wave-0 TDD pattern: test stubs created before production code; route.test.ts uses behavioral mocks; messageStatus.test.ts uses module-not-found RED
- [Phase 06-outbound-message-sending]: Admin RBAC bypass in POST messages: profiles.role === admin allows send without squad membership, matching admins-see-all-conversations RLS pattern
- [Phase 06-outbound-message-sending]: zaapId (not messageId) used as external_id for outbound messages — matches ids[] array in Z-API MessageStatusCallback webhook
- [Phase 06-outbound-message-sending]: VPS /webhook/status separate from /webhook/message — both share Client-Token preHandler via plugin scope
- [Phase 06-outbound-message-sending]: addOptimistic passed as prop from parent — parent owns useOptimistic, composer just calls addOptimistic inside startTransition
- [Phase 06-outbound-message-sending]: onStatusUpdate excluded from useMessageStatusRealtime deps — parent must provide stable ref via useCallback
- [Phase 06-outbound-message-sending]: body_tsv set to null in optimistic MessageRow — generated column not needed for optimistic display
- [Phase 07-sla-alert-system]: Migration numbered 20260326000007 (not 000006) because 000006 was already taken by dashboard_rpc from Phase 8
- [Phase 07-sla-alert-system]: get_sla_candidates uses security definer to bypass RLS for VPS cron cross-column queries
- [Phase 07-sla-alert-system]: Partial unique index on sla_alerts(conversation_id) WHERE resolved_at IS NULL prevents duplicate active alerts under concurrent cron
- [Phase 07-sla-alert-system]: America/Sao_Paulo via date-fns-tz safe for BRT: UTC-3 fixed, Brazil abolished DST in 2019
- [Phase 07-sla-alert-system]: calcBusinessMinutes uses window-skipping optimization: nextBusinessMinute jumps directly to next business window start
- [Phase 07-sla-alert-system]: urlBase64ToUint8Array returns ArrayBuffer (not Uint8Array<ArrayBufferLike>) — TypeScript strict mode requires ArrayBuffer for PushManager.subscribe applicationServerKey
- [Phase 07-sla-alert-system]: broadcastSlaEvent and sendSlaAlertPush are fire-and-forget in checkSlaAlerts — cron must not fail on individual delivery issues
- [Phase 07-sla-alert-system]: vitest setupFiles pattern with env var injection prevents module-level supabase/web-push init failures in tests
- [Phase 07-sla-alert-system]: useSlaAlerts receives squadId=null when ALL filter selected — no specific channel to subscribe
- [Phase 07-sla-alert-system]: hasSlaAlert = isSlaAlerted || DB join fallback — realtime prop dominates once connected; DB join provides correct initial state without waiting for broadcast
- [Phase 07-sla-alert-system]: InboxLayout is a Server Component; PushPermissionBanner handles its own client-side null render
- [Phase 07-sla-alert-system]: sortedConversations uses spread + sort to avoid mutating React Query cache array
- [Phase 09-media-message-support]: detectMedia is a pure function before processInboundMessage for easier testing
- [Phase 09-media-message-support]: uploadMediaFromUrl returns null on all error paths — webhook fire-and-forget must not propagate media errors
- [Phase 09-media-message-support]: Storage path pattern: {conversationId}/{messageId}.{ext} — deterministic and idempotent across duplicate webhooks
- [Phase 09-media-message-support]: MessageBubble uses typed media_type branching (image/audio/video/document/fallback) — isImageUrl and isUrl heuristics removed

### Pending Todos

None yet.

### Blockers/Concerns

- Phase 4: Z-API webhook payload schema needs hands-on verification during implementation — normalize defensively.
- Phase 4: VPS Supabase service_role Broadcast push pattern needs end-to-end test before committing to it in Phase 5.
- Phase 7: Confirm America/Sao_Paulo IANA identifier returns fixed UTC-3 (no DST) with date-fns-tz before writing SLA cron.

### Quick Tasks Completed

| # | Description | Date | Commit | Directory |
|---|-------------|------|--------|-----------|
| 260330-ec5 | Envio de mídia (fotos e vídeos) e marcação de usuários com @ no inbox do WhatsApp | 2026-03-30 | e3dfab6 | [260330-ec5-envio-de-midia-e-mencao-de-usuarios-no-i](.planning/quick/260330-ec5-envio-de-midia-e-mencao-de-usuarios-no-i/) |

## Session Continuity

Last session: 2026-04-30T13:38:00-03:00
Stopped at: Resumed April 2026 workstream; fixed Monday webhook test isolation; app and VPS tests/build pass locally.
Resume file: None
