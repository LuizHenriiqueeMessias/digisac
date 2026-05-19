---
phase: 06-outbound-message-sending
plan: 02
subsystem: ui
tags: [react, useOptimistic, supabase-broadcast, lucide-react, sonner, typescript]

# Dependency graph
requires:
  - phase: 06-01
    provides: POST /api/conversations/[id]/messages route handler returning MessageRow on 201
  - phase: 05-inbox-ui-realtime
    provides: MessageThread, MessageBubble, ConversationPanel inbox components
provides:
  - MessageComposer with useOptimistic/startTransition for instant send feedback and automatic rollback
  - DeliveryStatusIcon mapping pending/sent/delivered/read/failed to lucide icons with PT-BR labels
  - useMessageStatusRealtime hook subscribing to squad Broadcast for real-time delivery tick updates
affects: [05-inbox-ui-realtime, 06-03]

# Tech tracking
tech-stack:
  added: [sonner (toast notifications)]
  patterns:
    - useOptimistic with addOptimistic prop pattern — parent holds useOptimistic, passes addOptimistic to composer
    - startTransition wrapping async fetch for automatic optimistic rollback on error
    - Dynamic import of sonner toast inside try/catch for graceful fallback

key-files:
  created:
    - src/components/inbox/MessageComposer.tsx
    - src/components/inbox/DeliveryStatusIcon.tsx
    - src/components/inbox/hooks/useMessageStatus.ts
  modified:
    - package.json (added sonner)

key-decisions:
  - "addOptimistic passed as prop from parent — parent owns useOptimistic state, composer just calls addOptimistic inside startTransition"
  - "body_tsv set to null in optimistic MessageRow — generated column not needed for optimistic display"
  - "onStatusUpdate excluded from useMessageStatusRealtime deps — parent must provide stable ref via useCallback"
  - "sonner installed (not in project) — plan explicitly referenced it; dynamic import in try/catch for graceful degradation"

patterns-established:
  - "Pattern 1: useOptimistic parent-owns pattern — composer receives addOptimistic + onMessageSent; automatic rollback when transition settles without server update"
  - "Pattern 2: Broadcast hook cleanup — useEffect returns () => supabase.removeChannel(channel) to prevent channel accumulation"

requirements-completed: [WAPI-02, WAPI-03]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 6 Plan 02: Outbound Messaging UI Summary

**MessageComposer with useOptimistic send feedback, DeliveryStatusIcon with 5-state tick rendering, and useMessageStatusRealtime Broadcast subscription for real-time delivery ticks**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T17:56:08Z
- **Completed:** 2026-03-26T17:58:08Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- MessageComposer client component: textarea with Enter-to-send, optimistic bubble via addOptimistic inside startTransition, auto-rollback on error, PT-BR error toasts via sonner
- DeliveryStatusIcon covers all 5 states: pending (Loader2 spinner), sent (single Check, gray), delivered (double CheckCheck, gray), read (double CheckCheck, blue/primary), failed (X, red/destructive)
- useMessageStatusRealtime subscribes to squad:{squadId} Supabase Broadcast channel and forwards message_status events to parent via callback

## Task Commits

Each task was committed atomically:

1. **Task 1: MessageComposer with useOptimistic send** - `0ad0130` (feat)
2. **Task 2: DeliveryStatusIcon + useMessageStatusRealtime hook** - `35feca2` (feat)

**Plan metadata:** (docs commit below)

## Files Created/Modified

- `src/components/inbox/MessageComposer.tsx` - Client component: textarea + send button, addOptimistic + startTransition pattern, Enter to send / Shift+Enter for newline, accessible 44px touch targets
- `src/components/inbox/DeliveryStatusIcon.tsx` - Presentational component rendering correct lucide icon + color + PT-BR aria-label per delivery status
- `src/components/inbox/hooks/useMessageStatus.ts` - useMessageStatusRealtime hook subscribing to squad Broadcast for message_status events
- `package.json` + `package-lock.json` - Added sonner dependency

## Decisions Made

- **addOptimistic as prop**: Parent component will own `useOptimistic` and pass `addOptimistic` down to the composer. This keeps the hook co-located with the state that drives the message list render, avoiding prop drilling of the full optimistic list.
- **body_tsv: null in optimistic row**: The `body_tsv` column is a GENERATED ALWAYS AS column (postgres full-text search vector). It's not needed for the optimistic bubble display, so set to null for the temporary row.
- **onStatusUpdate excluded from useEffect deps**: The callback should be stable (wrapped in useCallback by the parent). Adding it would cause re-subscriptions on every render cycle — documented with eslint-disable comment.
- **sonner installed**: The plan explicitly called for `toast from sonner`, but sonner was not in package.json. Installed as a Rule 3 (blocking dependency) deviation.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] body_tsv field missing from optimistic MessageRow**
- **Found during:** Task 1 (MessageComposer with useOptimistic send)
- **Issue:** `database.ts` MessageRow type includes `body_tsv: unknown` (GENERATED column), not in the plan's optimistic message object literal — TypeScript error TS2741
- **Fix:** Added `body_tsv: null` to the optimistic message object in MessageComposer
- **Files modified:** src/components/inbox/MessageComposer.tsx
- **Verification:** `npx tsc --noEmit` passes with no errors
- **Committed in:** 0ad0130 (Task 1 commit)

**2. [Rule 3 - Blocking] sonner package not installed**
- **Found during:** Task 1 (MessageComposer toast imports)
- **Issue:** `sonner` module not in package.json; TypeScript TS2307 cannot find module
- **Fix:** Ran `npm install sonner`
- **Files modified:** package.json, package-lock.json
- **Verification:** `npx tsc --noEmit` passes with no errors
- **Committed in:** 0ad0130 (Task 1 commit)

---

**Total deviations:** 2 auto-fixed (1 type bug, 1 missing dependency)
**Impact on plan:** Both auto-fixes necessary for TypeScript compilation. No scope creep.

## Issues Encountered

None beyond the auto-fixed deviations above.

## User Setup Required

None - no external service configuration required for this plan. Toast setup: add `<Toaster />` from sonner to the root layout when wiring up Phase 6 UI.

## Next Phase Readiness

- MessageComposer ready to be wired into ConversationPanel (add `<MessageComposer>` below `<MessageThread>`)
- DeliveryStatusIcon ready to be added to MessageBubble for outbound messages
- useMessageStatusRealtime ready to be added to MessageThread or ConversationPanel with squadId prop
- Parent component must call `useOptimistic(messages, reducer)` and pass `addOptimistic` + `onMessageSent` to MessageComposer

---
*Phase: 06-outbound-message-sending*
*Completed: 2026-03-26*
