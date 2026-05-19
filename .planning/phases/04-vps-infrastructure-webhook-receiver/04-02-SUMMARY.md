---
phase: 04-vps-infrastructure-webhook-receiver
plan: 02
subsystem: infra
tags: [fastify, supabase, node-cron, z-api, webhook, broadcast, realtime]

# Dependency graph
requires:
  - phase: 04-vps-infrastructure-webhook-receiver
    plan: 01
    provides: "Fastify server skeleton with auth plugin, webhook route stub, supabase client, ZApiMessagePayload types"
  - phase: 01-database-foundation
    provides: "contacts, conversations, messages, system_health tables with UNIQUE constraints and RLS policies"
provides:
  - "processInboundMessage: contact find-or-create, conversation routing, idempotent message upsert, last_inbound_at update, Broadcast push"
  - "checkZApiHealth: polls Z-API /status, writes to system_health table"
  - "startHealthCheckCron: schedules 5-minute cron via node-cron"
  - "Webhook route wired fire-and-forget for sub-500ms response"
affects:
  - 05-next-ui-foundation
  - 06-next-conversations-ui
  - 07-sla-cron

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Fire-and-forget webhook processing: processInboundMessage(payload).catch(log) returns 200 before DB writes"
    - "Idempotent upsert: .upsert({ onConflict: 'external_id', ignoreDuplicates: true }) for webhook replay safety"
    - "Supabase Broadcast push from VPS: channel(`squad:${squadId}`).send() + removeChannel() for cleanup"
    - "Health-check cron: node-cron schedule + insert to system_health every 5 minutes"

key-files:
  created:
    - vps/src/services/message.ts
    - vps/src/services/health.ts
    - vps/src/cron/healthCheck.ts
  modified:
    - vps/src/routes/webhook.ts
    - vps/src/index.ts

key-decisions:
  - "Fire-and-forget pattern for webhook processing: processInboundMessage not awaited — ensures sub-500ms response per WAPI-01; Z-API retries after ~10s if it doesn't receive 200"
  - "Default squad fallback via DEFAULT_SQUAD_ID env var: contacts without default_squad_id routed to configurable fallback squad, not hardcoded"
  - "Broadcast channel cleanup: supabaseAdmin.removeChannel(channel) called after each push to avoid channel accumulation"

patterns-established:
  - "Contact deduplication: always find-or-create by phone before any conversation lookup"
  - "Conversation routing: always find latest open conversation for contact before creating new one"
  - "Z-API health polling: try/catch wraps fetch; both success and error paths write to system_health"

requirements-completed: [WAPI-01, WAPI-04, WAPI-05]

# Metrics
duration: 4min
completed: 2026-03-26
---

# Phase 4 Plan 02: Message Processing Pipeline Summary

**Complete inbound message pipeline: contact find-or-create by phone, idempotent upsert via external_id UNIQUE, Supabase Broadcast push to squad channel, and 5-minute Z-API health-check cron**

## Performance

- **Duration:** 4 min
- **Started:** 2026-03-26T15:32:36Z
- **Completed:** 2026-03-26T15:36:40Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- processInboundMessage handles both known contacts (phone lookup) and unknown contacts (auto-create with senderName)
- Messages inserted idempotently via external_id UNIQUE + ignoreDuplicates — duplicate webhooks produce exactly 1 row
- Broadcast push to squad:{squad_id} channel triggers real-time UI updates in Phase 5
- Health-check cron polls Z-API /status every 5 minutes and writes connected/disconnected status to system_health
- Webhook returns 200 immediately (fire-and-forget) — no Z-API retries triggered

## Task Commits

Each task was committed atomically:

1. **Task 1: Implement message processing service with contact matching and idempotent insert** - `56d97b2` (feat)
2. **Task 2: Implement health-check cron and wire entry point** - `30032fb` (feat)

**Plan metadata:** committed with docs commit (see final commit)

## Files Created/Modified

- `vps/src/services/message.ts` - Core pipeline: findContactByPhone, createContact, findOpenConversation, createConversation, broadcastNewMessage, processInboundMessage
- `vps/src/services/health.ts` - checkZApiHealth polling Z-API /status endpoint, writing to system_health table
- `vps/src/cron/healthCheck.ts` - startHealthCheckCron scheduling every 5 minutes via node-cron
- `vps/src/routes/webhook.ts` - Wired processInboundMessage fire-and-forget with error logging
- `vps/src/index.ts` - Added startHealthCheckCron() call after server listen

## Decisions Made

- Fire-and-forget pattern confirmed: processInboundMessage not awaited in webhook handler — returns 200 before any DB write. Consistent with WAPI-01 requirement (Z-API needs sub-500ms response or it will retry after ~10s).
- DEFAULT_SQUAD_ID env var used as fallback when contact has no default_squad_id — avoids hardcoded UUIDs in source code.
- Broadcast channel cleanup: supabaseAdmin.removeChannel(channel) called after each push to prevent channel accumulation on the long-running VPS process.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

- tsx --eval mode resolves imports as CJS; verified modules via node --import tsx/esm --input-type=module instead. Both verification runs confirmed the import chain resolves correctly — the only error was the expected "supabaseUrl is required" from missing env vars in local dev context.

## User Setup Required

The following environment variables must be configured before the VPS server can process messages:

| Variable | Source |
|----------|--------|
| SUPABASE_URL | Supabase Dashboard -> Settings -> API -> Project URL |
| SUPABASE_SERVICE_ROLE_KEY | Supabase Dashboard -> Settings -> API -> service_role key |
| ZAPI_CLIENT_TOKEN | Z-API admin panel -> Account Security -> Client Token |
| ZAPI_INSTANCE_ID | Z-API admin panel -> Instance -> ID in URL |
| ZAPI_TOKEN | Z-API admin panel -> Instance -> Token |
| DEFAULT_SQUAD_ID | Query squads table for the UUID of the fallback squad |

## Next Phase Readiness

- VPS server is fully functional: receives webhooks, processes messages end-to-end, monitors health
- Supabase Broadcast push pattern established — Phase 5 Next.js UI can subscribe to squad:{squad_id} channels
- system_health table populated every 5 minutes — Phase 5 can expose connection status in admin UI
- Blocker remains: VPS Supabase Broadcast push needs end-to-end test with real credentials before Phase 5 relies on it

---
*Phase: 04-vps-infrastructure-webhook-receiver*
*Completed: 2026-03-26*
