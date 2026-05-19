---
phase: 01-database-foundation
plan: 02
subsystem: database
tags: [supabase, postgres, rls, row-level-security, sql]

# Dependency graph
requires:
  - phase: 01-database-foundation/01-01
    provides: 8 tables with RLS enabled (profiles, squads, squad_members, contacts, conversations, messages, sla_alerts, system_health)
provides:
  - 26 RLS policies covering all 8 tables for SELECT, INSERT, UPDATE, DELETE where applicable
  - Squad-scoped visibility enforcement at database layer (CONV-06)
  - Performant cached scalar subquery pattern via (select auth.uid())
affects:
  - All phases that query any of the 8 tables (phases 2-8)
  - Authentication and authorization layer (phase 2)
  - Inbox and conversation features (phases 3, 5)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "(select auth.uid()) scalar subquery caching — used on every RLS policy instead of raw auth.uid()"
    - "Non-correlated squad membership: squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = (select auth.uid()))"
    - "Separate policies per role (OR'd by Postgres) — no single complex CASE policy"
    - "Role source always public.profiles, never JWT metadata"

key-files:
  created:
    - supabase/migrations/20260325000002_create_rls_policies.sql
  modified: []

key-decisions:
  - "contacts table uses authenticated_read_contacts (true) because agents need to display contact names in their inbox — restricting contact visibility to squad-scope would require a correlated join that adds complexity with little security gain at this layer"
  - "squads table uses authenticated_read_squads (true) to allow squad selector UI to function for all roles without additional privilege checks"
  - "admins_see_all_conversations uses exists() profile subquery rather than squad membership — admins may not be members of any squad but need global visibility"

patterns-established:
  - "Performance: always (select auth.uid()) — never raw auth.uid() — to cache the call at statement level"
  - "Visibility: squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = ...) — forward direction, non-correlated"
  - "Role gate: exists (select 1 from public.profiles where user_id = (select auth.uid()) and role = '...') — consistent across all role checks"

requirements-completed: [CONV-06]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 1 Plan 02: RLS Policies Summary

**26 Postgres RLS policies across all 8 tables enforcing squad-scoped conversation visibility at the database layer with (select auth.uid()) caching**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T17:39:55Z
- **Completed:** 2026-03-26T17:41:55Z
- **Tasks:** 1
- **Files modified:** 1

## Accomplishments

- Complete RLS policy set for all 8 tables: profiles, squads, squad_members, contacts, conversations, messages, sla_alerts, system_health
- CONV-06 enforced at database layer: agents can only SELECT conversations from squads they belong to; admins see all
- All 26 policies use `(select auth.uid())` scalar subquery caching — zero unwrapped `auth.uid()` calls
- Squad membership subquery uses correct non-correlated direction: `squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = ...)`

## Task Commits

Each task was committed atomically:

1. **Task 1: Write RLS policies migration** - `84bc809` (feat)

**Plan metadata:** (pending docs commit)

## Files Created/Modified

- `supabase/migrations/20260325000002_create_rls_policies.sql` - 26 RLS policies for all 8 tables covering SELECT, INSERT, UPDATE, DELETE where applicable

## Decisions Made

- `contacts` table: policy uses `using (true)` — agents need contact names in their inbox UI; restricting contacts to squad scope would require a correlated join with diminishing security returns at this layer, since conversation visibility (the actual sensitive data) is already squad-scoped.
- `squads` table: policy uses `using (true)` — squad selector UI requires all authenticated users to list available squads before filtering by membership.
- `admins_see_all_conversations`: uses `exists()` profile check rather than squad membership — admins may have no squad_members rows yet still need global visibility.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required. Policies will be applied via `supabase db push` or `supabase migration up` as part of the Supabase toolchain bootstrapped in plan 01-01.

## Next Phase Readiness

- RLS layer is complete; all application queries will be automatically filtered by squad membership
- Phase 2 (Auth) can now provision users into `profiles` table — the `admins_insert_profiles` policy is in place
- Phase 3 (Inbox) can query `conversations` directly — squad filtering happens transparently via RLS

---
*Phase: 01-database-foundation*
*Completed: 2026-03-26*
