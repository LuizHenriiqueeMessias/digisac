---
phase: 07-sla-alert-system
plan: "04"
subsystem: ui
tags: [push-notifications, service-worker, web-push, react, next.js]

# Dependency graph
requires:
  - phase: 07-02
    provides: push_subscriptions table and SW registration foundation
provides:
  - subscribeToPush server action upserts PushSubscription for all user squads
  - unsubscribeFromPush server action deletes all user push subscriptions
  - usePushSubscription hook for SW registration and PushManager subscription lifecycle
  - PushPermissionBanner component with PT-BR copy, sessionStorage dismissal, denied state
  - SlaAlertBadge amber badge component with sla-alert design tokens
affects:
  - 07-05-inbox-integration

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Push server actions upsert per squad membership via squad_members join"
    - "usePushSubscription hook encapsulates SW register -> permission -> PushManager -> server action"
    - "PushPermissionBanner renders null on server, reads Notification.permission in useEffect"
    - "urlBase64ToUint8Array returns ArrayBuffer (not Uint8Array) for PushManager.subscribe applicationServerKey TS compatibility"

key-files:
  created:
    - src/actions/push.ts
    - src/components/inbox/PushSubscriber.tsx
    - src/components/inbox/PushPermissionBanner.tsx
    - src/components/inbox/SlaAlertBadge.tsx
  modified: []

key-decisions:
  - "urlBase64ToUint8Array returns ArrayBuffer (not Uint8Array<ArrayBufferLike>) — TypeScript strict mode requires ArrayBuffer for PushSubscriptionOptionsInit.applicationServerKey"

patterns-established:
  - "Push subscription: upsert per squad membership row, not single global row — enables squad-level push filtering on VPS"
  - "PushPermissionBanner: null on SSR, permission check in useEffect — prevents hydration mismatch with Notification API"

requirements-completed:
  - SLA-04
  - SLA-05

# Metrics
duration: 3min
completed: 2026-03-26
---

# Phase 7 Plan 04: Push Notification Subscription Flow and SLA Visual Components Summary

**Push subscription server actions (subscribe/unsubscribe), usePushSubscription hook with SW + PushManager lifecycle, dismissable PushPermissionBanner, and amber SlaAlertBadge — all Next.js-side push delivery pieces.**

## Performance

- **Duration:** 3 min
- **Started:** 2026-03-26T18:54:32Z
- **Completed:** 2026-03-26T18:57:30Z
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments
- Push server actions handle subscribe (upserts for all user squads via squad_members join) and unsubscribe (deletes all rows for user)
- usePushSubscription hook registers /sw.js, awaits navigator.serviceWorker.ready, subscribes via PushManager, calls subscribeToPush server action
- PushPermissionBanner renders all three permission states: default (opt-in CTA), denied (blocked message), granted (hidden) — with sessionStorage dismissal
- SlaAlertBadge renders amber "SLA" badge using sla-alert CSS token ready for inbox integration in Plan 05

## Task Commits

Each task was committed atomically:

1. **Task 1: Push server actions + SlaAlertBadge** - `b31b434` (feat)
2. **Task 2: PushSubscriber + PushPermissionBanner** - `5751618` (feat)

**Plan metadata:** (docs commit follows)

## Files Created/Modified
- `src/actions/push.ts` - subscribeToPush (upserts per squad) and unsubscribeFromPush server actions
- `src/components/inbox/PushSubscriber.tsx` - usePushSubscription hook with full SW + PushManager lifecycle
- `src/components/inbox/PushPermissionBanner.tsx` - Dismissable permission banner with PT-BR copy and all three states
- `src/components/inbox/SlaAlertBadge.tsx` - Amber SLA badge component with sla-alert design tokens

## Decisions Made
- `urlBase64ToUint8Array` returns `ArrayBuffer` instead of `Uint8Array<ArrayBufferLike>` — TypeScript strict mode requires the narrower `ArrayBuffer` type for `PushSubscriptionOptionsInit.applicationServerKey`. Fixed by returning `outputArray.buffer as ArrayBuffer`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Fixed urlBase64ToUint8Array return type for TypeScript compatibility**
- **Found during:** Task 2 (PushSubscriber component)
- **Issue:** `Uint8Array<ArrayBufferLike>` not assignable to `BufferSource` — TypeScript strict mode rejects `Uint8Array.buffer` (typed as `ArrayBufferLike`) for `applicationServerKey`
- **Fix:** Changed return type to `ArrayBuffer`, cast `outputArray.buffer as ArrayBuffer`
- **Files modified:** src/components/inbox/PushSubscriber.tsx
- **Verification:** `npx tsc --noEmit` passes with no errors in new files
- **Committed in:** 5751618 (Task 2 commit)

---

**Total deviations:** 1 auto-fixed (Rule 1 - type bug)
**Impact on plan:** Necessary for TypeScript compilation. No behavior change.

## Issues Encountered
- Pre-existing TypeScript errors in `route.test.ts` (missing route module) and `slaChecker.ts` (missing export) — out of scope, not introduced by this plan.

## Next Phase Readiness
- Push subscription infrastructure complete (server actions + client hook + UI)
- PushPermissionBanner ready to mount in InboxLayout below the inbox header
- SlaAlertBadge ready for ConversationItem integration in Plan 05
- VAPID public key must be set as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` env var before push subscriptions work in production

## Self-Check: PASSED

All files verified present. All commits verified in git log.

---
*Phase: 07-sla-alert-system*
*Completed: 2026-03-26*
