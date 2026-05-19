---
phase: 07-sla-alert-system
plan: 03
subsystem: vps, api, actions
tags: [sla, push-notifications, web-push, cron, realtime, server-actions]

# Dependency graph
requires:
  - phase: 07-sla-alert-system/07-01
    provides: calcBusinessMinutes + isBusinessMinute in vps/src/services/sla.ts
  - phase: 07-sla-alert-system/07-02
    provides: push_subscriptions table, get_sla_candidates RPC, sla_alerts partial unique index
  - phase: 06-outbound-message-sending
    provides: src/app/api/conversations/[id]/messages/route.ts outbound message endpoint

provides:
  - SLA detection cron running every minute on VPS (startSlaCheckerCron)
  - checkSlaAlerts function: RPC candidates -> business minutes check -> insert alert -> broadcast -> push
  - resolveSlaAlert function: marks resolved_at, broadcasts sla_resolved on squad channel
  - sendSlaAlertPush: web-push fan-out with Promise.allSettled + 410 stale cleanup
  - resolveSlaAlertAction: Next.js server action that resolves DB alert on outbound message
  - Route wiring: outbound message API calls resolveSlaAlertAction after insert

affects:
  - 07-sla-alert-system/07-04 (push subscription UI — push delivery now works end-to-end)
  - 07-sla-alert-system/07-05 (inbox highlight — sla_triggered broadcast now fires)

# Tech tracking
tech-stack:
  added: [web-push (VPS npm dep), @types/web-push (VPS dev dep)]
  patterns:
    - fire-and-forget broadcast + push after alert insert (don't block cron iteration)
    - 23505 unique_violation guard instead of pre-check (avoids TOCTOU race)
    - Promise.allSettled for push fan-out (one failure doesn't block others)
    - 410 Gone stale subscription cleanup after push delivery
    - vitest setupFiles for env var injection before module init (prevents supabase URL validation error)
    - 'use server' action for SLA resolution from API route (Next.js server action pattern)

key-files:
  created:
    - vps/src/services/pushNotification.ts
    - vps/src/cron/slaChecker.ts
    - src/actions/sla.ts
    - vps/src/test-setup.ts
  modified:
    - vps/package.json (web-push + @types/web-push added)
    - vps/src/services/sla.ts (checkSlaAlerts + resolveSlaAlert + broadcastSlaEvent added)
    - vps/src/index.ts (startSlaCheckerCron registered)
    - vps/src/types/database.ts (push_subscriptions table type + get_sla_candidates RPC type added)
    - vps/vitest.config.ts (setupFiles added)
    - src/app/api/conversations/[id]/messages/route.ts (resolveSlaAlertAction wired)

key-decisions:
  - "broadcastSlaEvent is fire-and-forget (catch) inside checkSlaAlerts — cron must not fail due to a broadcast delivery issue"
  - "sendSlaAlertPush is fire-and-forget inside checkSlaAlerts — same reasoning, push delivery failures should not block alert insertion"
  - "resolveSlaAlert in VPS handles broadcast of sla_resolved; resolveSlaAlertAction in Next.js only updates DB (no broadcast) — resolution broadcast is less critical than insertion"
  - "vitest setupFiles with real VAPID keys (not secret) prevents web-push module init failure in tests"
  - "VPS database.ts updated with push_subscriptions and get_sla_candidates types to satisfy TypeScript — types were missing after Plan 02 migration"

# Metrics
duration: 7min
completed: 2026-03-26
---

# Phase 7 Plan 03: VPS SLA Cron, Push Fan-Out, and Alert Resolution Summary

**SLA detection cron with every-minute business-hours check, web-push fan-out to squad members, and automatic alert resolution when agent replies**

## Performance

- **Duration:** 7 min
- **Started:** 2026-03-26T19:54:27Z
- **Completed:** 2026-03-26T20:01:28Z
- **Tasks:** 2
- **Files modified:** 10

## Accomplishments

- web-push installed in VPS; `sendSlaAlertPush` service created with Promise.allSettled fan-out and 410 stale subscription cleanup
- `startSlaCheckerCron` registered in vps/src/index.ts (every minute via node-cron)
- `checkSlaAlerts` added to vps/src/services/sla.ts: queries get_sla_candidates RPC, calculates business minutes, inserts alert with 23505 duplicate guard, broadcasts sla_triggered, sends push
- `resolveSlaAlert` added to vps/src/services/sla.ts: updates resolved_at, broadcasts sla_resolved
- `resolveSlaAlertAction` server action created in src/actions/sla.ts
- Outbound message route wired to call resolveSlaAlertAction after message insert
- VPS database types updated with push_subscriptions and get_sla_candidates
- All 23 existing VPS tests pass

## Task Commits

Each task was committed atomically:

1. **Task 1: Install web-push + create pushNotification service + SLA cron + wire to index.ts** - `69a5302` (feat)
2. **Task 2: Extend sla.ts with checkSlaAlerts + resolveSlaAlert + add resolution hook to message.ts** - `293bca2` (feat)

**Plan metadata:** (docs commit — see below)

## Files Created/Modified

- `vps/src/services/pushNotification.ts` - web-push fan-out with Promise.allSettled, 410 stale cleanup
- `vps/src/cron/slaChecker.ts` - every-minute cron calling checkSlaAlerts with try/catch
- `vps/src/services/sla.ts` - extended with checkSlaAlerts, resolveSlaAlert, broadcastSlaEvent
- `src/actions/sla.ts` - resolveSlaAlertAction server action (clears DB alert row)
- `vps/src/index.ts` - startSlaCheckerCron() registered after startHealthCheckCron()
- `vps/package.json` - web-push + @types/web-push added
- `vps/src/types/database.ts` - push_subscriptions table type + get_sla_candidates RPC type
- `vps/vitest.config.ts` - setupFiles: ['./src/test-setup.ts'] added
- `vps/src/test-setup.ts` - env var injection for SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID keys
- `src/app/api/conversations/[id]/messages/route.ts` - resolveSlaAlertAction called after message insert

## Decisions Made

- `broadcastSlaEvent` and `sendSlaAlertPush` are fire-and-forget inside `checkSlaAlerts` — cron iteration must not fail if one broadcast/push delivery has an issue; errors are logged but don't abort processing other candidates.
- `resolveSlaAlert` in VPS handles the sla_resolved broadcast; `resolveSlaAlertAction` in Next.js only updates the DB row. The broadcast is the VPS's responsibility since it owns the realtime channels.
- VPS `database.ts` was not regenerated (no `supabase gen types` in VPS) — types added manually to unblock TypeScript.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Types] VPS database.ts missing push_subscriptions and get_sla_candidates types**
- **Found during:** Task 1 (pushNotification.ts accesses push_subscriptions table)
- **Issue:** vps/src/types/database.ts did not include push_subscriptions table or get_sla_candidates RPC — Plan 02 regenerated src/types/database.ts (Next.js) but not the VPS copy
- **Fix:** Added push_subscriptions table type and get_sla_candidates RPC return type to vps/src/types/database.ts manually
- **Files modified:** vps/src/types/database.ts
- **Committed in:** 69a5302

**2. [Rule 1 - Bug] Vitest test suite failure after supabase import added to sla.ts**
- **Found during:** Task 2 verification (npx vitest run)
- **Issue:** sla.ts now imports supabaseAdmin at module level; sla.test.ts imports from sla.ts without env vars, causing "supabaseUrl is required" error at import time
- **Fix:** Added vps/src/test-setup.ts with placeholder env vars (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID keys using real project keys); added setupFiles to vitest.config.ts
- **Files modified:** vps/src/test-setup.ts (created), vps/vitest.config.ts
- **Committed in:** 293bca2

---

**Total deviations:** 2 auto-fixed (1 missing types, 1 test env bug)
**Impact on plan:** Both fixes were required for TypeScript compilation and test passage. No scope creep.

## Self-Check

- `vps/src/services/pushNotification.ts` — FOUND
- `vps/src/cron/slaChecker.ts` — FOUND
- `src/actions/sla.ts` — FOUND
- `vps/src/test-setup.ts` — FOUND
- Commit 69a5302 — FOUND
- Commit 293bca2 — FOUND
- `npx tsc --noEmit` — PASSED
- `npx vitest run` — 23 tests PASSED

## Self-Check: PASSED
