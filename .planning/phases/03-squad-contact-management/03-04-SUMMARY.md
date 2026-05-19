---
phase: 03-squad-contact-management
plan: 04
subsystem: ui
tags: [next.js, supabase, shadcn, react-hook-form, zod, server-actions]

# Dependency graph
requires:
  - phase: 03-squad-contact-management plan 02
    provides: squad CRUD server actions, squad-actions.ts, addMemberSchema in validations
  - phase: 03-squad-contact-management plan 01
    provides: squad_members table with RLS policies (INSERT/UPDATE/DELETE admin-only, SELECT scoped)
provides:
  - addMember server action (form action, handles 23505 duplicate error)
  - removeMember server action (direct call)
  - updateMemberRole server action (direct call)
  - MemberTable client component with readOnly prop for role badges and write actions
  - AddMemberForm dialog with available-users filtering and error display
  - Admin squad member management page at (admin)/squads/[id]/members
  - Leader read-only member view at (leader)/squads/[id]/members with membership authorization
affects: [phase-05-conversations, phase-06-outbound-message, any feature using squad membership]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - readOnly prop pattern — single shared component (MemberTable) serves both admin write and leader read-only views
    - Direct server action calls (useTransition) for non-form mutations (removeMember, updateMemberRole)
    - Membership authorization in server component before rendering — redirect('/unauthorized') if not member
    - availableUsers filtering in server component — memberUserIds Set, filter before passing to client form

key-files:
  created:
    - src/components/squads/member-table.tsx
    - src/components/squads/add-member-form.tsx
    - src/app/(admin)/squads/[id]/members/page.tsx
    - src/app/(leader)/squads/[id]/members/page.tsx
  modified:
    - src/actions/squad-actions.ts

key-decisions:
  - "MemberTable uses readOnly prop instead of separate AdminMemberTable/LeaderMemberTable components — single source of truth for table UI, conditional rendering of Acoes column"
  - "removeMember/updateMemberRole called via useTransition (not useActionState) — they are direct calls without form binding, matches deleteSquad pattern from Plan 02"
  - "Leader membership authorization in server component (check squad_members before rendering) — redirect to /unauthorized if leader not in squad, prevents data exposure via URL manipulation"
  - "availableUsers computed server-side by filtering allProfiles against memberUserIds Set — avoids client-side filtering, no extra round-trip"

patterns-established:
  - "readOnly prop: shared table components conditionally hide write controls based on caller's permission level"
  - "MemberRow as internal component: isolates useTransition/useState per row to avoid shared state across rows"

requirements-completed: [SQUD-02, SQUD-03, SQUD-04]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 03 Plan 04: Squad Member Management Summary

**Admin CRUD member management (add/remove/role-change) at (admin)/squads/[id]/members and leader read-only view at (leader)/squads/[id]/members with membership authorization guard**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T14:08:58Z
- **Completed:** 2026-03-26T14:11:45Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments

- Three new server actions (addMember, removeMember, updateMemberRole) added to squad-actions.ts with duplicate-member 23505 error handling
- MemberTable client component with readOnly prop — full DropdownMenu + AlertDialog actions for admin, badge-only view for leader
- AddMemberForm dialog filters available users server-side so already-members don't appear in the dropdown
- Leader route at (leader)/squads/[id]/members verifies membership before rendering (redirects to /unauthorized if not a member)

## Task Commits

1. **Task 1: Add member management Server Actions** - `9549c15` (feat)
2. **Task 2: Admin member page + leader read-only page + shared components** - `23c075f` (feat)

## Files Created/Modified

- `src/actions/squad-actions.ts` — Extended with MemberActionState type + addMember, removeMember, updateMemberRole actions
- `src/components/squads/member-table.tsx` — Client component with readOnly prop, role badges, DropdownMenu actions, AlertDialog for remove
- `src/components/squads/add-member-form.tsx` — Dialog form with useActionState(addMember), user/role selects, duplicate error display
- `src/app/(admin)/squads/[id]/members/page.tsx` — Server component fetching squad, members, availableUsers; full write controls
- `src/app/(leader)/squads/[id]/members/page.tsx` — Server component with membership auth check; MemberTable readOnly={true}

## Decisions Made

- MemberTable uses single `readOnly` prop rather than two separate components. The Acoes column header and cells are conditionally omitted, keeping one source of truth for table layout.
- `removeMember` and `updateMemberRole` use `useTransition` (not `useActionState`) since they are direct function calls, not form actions — consistent with `deleteSquad` pattern established in Plan 02.
- Leader membership authorization happens in the server component itself (before any data fetch for members), redirecting to `/unauthorized` if the authenticated user's `user_id` has no matching row in `squad_members` for the requested squad.
- Available users for the add-member dropdown are filtered server-side using a `Set<string>` of current member user_ids — no client-side filtering needed.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- SQUD-02 (add/remove members), SQUD-03 (assign leader role), and SQUD-04 (leader views own squad members) are complete
- Squad membership is fully operational — agents can now be assigned to squads, enabling conversation visibility scoping in Phase 5
- No blockers for Phase 5 (conversations) or Phase 6 (outbound messages)

---
*Phase: 03-squad-contact-management*
*Completed: 2026-03-26*
