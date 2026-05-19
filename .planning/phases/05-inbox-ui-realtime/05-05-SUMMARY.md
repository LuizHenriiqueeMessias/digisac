---
phase: 05-inbox-ui-realtime
plan: 05
subsystem: ui
tags: [nextjs, react-query, zustand, supabase, inbox, realtime]

# Dependency graph
requires:
  - phase: 05-03
    provides: ConversationList, ConversationItem, SquadFilter, SearchBar components
  - phase: 05-04
    provides: ConversationPanel, MessageThread, MessageBubble, realtime hooks
provides:
  - InboxLayout (30/70 desktop split, mobile full-width list)
  - /inbox route wired to InboxLayout with userId + role from RSC
  - /inbox/[id] mobile full-page conversation route
affects:
  - 06-outbound-message-sending

# Tech tracking
tech-stack:
  added: []
  patterns:
    - RSC passes userId and role to client components via props
    - Mobile route /inbox/[id] for full-page chat (no split)
    - RLS guard on dynamic route: redirect /inbox if conversation inaccessible

key-files:
  created:
    - src/components/inbox/InboxLayout.tsx
    - src/app/(protected)/inbox/[id]/page.tsx
  modified:
    - src/app/(protected)/inbox/page.tsx

key-decisions:
  - "InboxLayout is use client — reads activeConversationId from Zustand, fetches conversations via React Query"
  - "Mobile /inbox/[id] route fetches conversation server-side via RLS-enforced query; redirects to /inbox if unauthorized"
  - "h-[calc(100vh-var(--header-height,0px))] on InboxPage to fill available height without pushing layout"

patterns-established:
  - "InboxLayout pattern: RSC passes scalar props (userId, userRole), client component manages all interactive state"

requirements-completed: [INBX-01, INBX-02, INBX-03, INBX-04, INBX-05, INBX-06, CONV-02, CONV-03, CONV-04, CONV-05]

# Metrics
duration: 5min
completed: 2026-03-26
---

# Phase 05 Plan 05: Inbox Routing + Human Verification Summary

**30/70 split InboxLayout wired to Next.js App Router, /inbox RSC with role-based auth, and mobile /inbox/[id] full-page thread route**

## Performance

- **Duration:** ~5 min
- **Started:** 2026-03-26T17:40:00Z
- **Completed:** 2026-03-26T17:45:00Z
- **Tasks:** 1 of 2 (Task 2 is human checkpoint — pending verification)
- **Files modified:** 3

## Accomplishments
- Created InboxLayout.tsx with 30/70 desktop split using `md:w-[30%]` and `hidden md:flex flex-1`
- Replaced placeholder /inbox/page.tsx with RSC that fetches userId and role via `get_my_profile` RPC
- Created /inbox/[id]/page.tsx for mobile full-page conversation view with RLS guard

## Task Commits

1. **Task 1: InboxLayout + inbox/page.tsx + inbox/[id]/page.tsx** - `6fa0523` (feat)

## Files Created/Modified
- `src/components/inbox/InboxLayout.tsx` - 30/70 split grid orchestrator, use client, reads Zustand + React Query
- `src/app/(protected)/inbox/page.tsx` - RSC inbox page, auth guard, role fetch via RPC, passes props to InboxLayout
- `src/app/(protected)/inbox/[id]/page.tsx` - Mobile full-page route, server-side conversation fetch, RLS guard

## Decisions Made
- InboxLayout uses `createBrowserClient` inside the component body (not module scope) per established pattern from ConversationList
- Mobile route uses `h-[100dvh]` for full viewport height including browser chrome
- Back button uses plain `<a href="/inbox">` (not router.push) — compatible with server component context

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered
None — TypeScript passed with zero errors on first check.

## Human Verification Checkpoint

**Status: AWAITING VERIFICATION**

The checkpoint requires manual testing of the complete Phase 5 inbox feature set. See checkpoint details in CHECKPOINT REACHED message returned to orchestrator.

## Next Phase Readiness
- All inbox UI components from Phase 5 are wired to the router
- Phase 6 (outbound message sending) can extend InboxLayout by adding a message input below ConversationPanel
- Mobile route /inbox/[id] ready for send input in Phase 6

---
*Phase: 05-inbox-ui-realtime*
*Completed: 2026-03-26*
