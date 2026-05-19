---
phase: 01-database-foundation
plan: 03
subsystem: database
tags: [supabase, postgresql, indexes, realtime, typescript, types]

# Dependency graph
requires:
  - phase: 01-database-foundation/01-01
    provides: 8 tables with inline RLS enabled
  - phase: 01-database-foundation/01-02
    provides: 26 RLS policies across all 8 tables
provides:
  - "11 performance indexes on conversations, messages, squad_members, profiles, sla_alerts"
  - "Partial index on conversations(status) WHERE status = 'open' for SLA cron queries"
  - "Partial index on sla_alerts(resolved_at) WHERE resolved_at IS NULL for active alerts"
  - "supabase_realtime publication including conversations and messages tables"
  - "src/types/database.ts — generated TypeScript types from live schema, single source of truth"
  - "All 3 migrations deployed to remote Supabase project (no pending migrations)"
affects:
  - All phases querying conversations or messages (Phase 3, 5, 7)
  - Phase 5 (Realtime — requires supabase_realtime publication)
  - All TypeScript source files (consume src/types/database.ts)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Partial indexes: WHERE status = 'open' and WHERE resolved_at IS NULL to exclude irrelevant rows from SLA queries"
    - "supabase gen types --lang=typescript --project-id for regenerating database.ts from live schema"
    - "supabase db push deploys all pending migrations in filename order"

key-files:
  created:
    - supabase/migrations/20260325000003_create_indexes.sql
    - src/types/database.ts
    - supabase/config.toml
    - supabase/.gitignore
  modified: []

key-decisions:
  - "Partial index on conversations(status) WHERE status = 'open' — SLA cron always filters open conversations; closed rows are irrelevant to every SLA query and should be excluded from the index entirely"
  - "Partial index on sla_alerts(resolved_at) WHERE resolved_at IS NULL — inbox highlighting query only needs active alerts; resolved alerts never queried in hot path"
  - "idx_squad_members_user_id is critical: every authenticated SELECT on conversations triggers a squad membership subquery — without this index, RLS becomes a full table scan on every request"
  - "src/types/database.ts is never edited manually — always regenerated via npm run db:types from live schema"

patterns-established:
  - "Partial index pattern: WHERE clause matches the exact filter used in production queries (SLA cron, inbox highlighting)"
  - "Type generation workflow: supabase gen types outputs to src/types/database.ts as the single source of truth for all TypeScript types"

requirements-completed: [CONV-01, CONV-06]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 1 Plan 03: Indexes, Realtime Publication, and TypeScript Types Summary

**11 performance indexes + Realtime publication deployed to Supabase; src/types/database.ts generated from live schema with Database interface for all 8 tables**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T12:23:00Z
- **Completed:** 2026-03-26T12:25:40Z
- **Tasks:** 3 (2 auto + 1 checkpoint auto-approved)
- **Files modified:** 5

## Accomplishments

- Created `supabase/migrations/20260325000003_create_indexes.sql` with 11 indexes including 2 partial indexes
- Linked Supabase CLI to remote DIGISAC project (iowrwounciantdwisnrq, South America - Sao Paulo)
- Deployed all 3 migrations (00001, 00002, 00003) to remote Supabase — confirmed via migration list (no pending)
- Generated `src/types/database.ts` (414 lines) from live schema with Database interface and all 8 table types
- Added `supabase_realtime` publication for conversations and messages tables (Phase 5 prerequisite)
- Checkpoint human-verify auto-approved (auto_advance=true)

## Task Commits

Each task was committed atomically:

1. **Task 1: Write indexes and Realtime migration** — `129a9e6` (feat)
2. **Task 2: Deploy migrations and generate TypeScript types** — `5b19354` (feat)

## Files Created/Modified

- `supabase/migrations/20260325000003_create_indexes.sql` — 11 indexes (9 standard + 2 partial) + Realtime publication adds
- `src/types/database.ts` — 414-line generated TypeScript types, Database interface with all 8 tables
- `supabase/config.toml` — Supabase CLI project config (from supabase init)
- `supabase/.gitignore` — Supabase CLI gitignore (from supabase init)

## Decisions Made

- Partial index on `conversations(status) WHERE status = 'open'`: SLA cron only queries open conversations; index excludes closed rows entirely — smaller index, faster scans
- Partial index on `sla_alerts(resolved_at) WHERE resolved_at IS NULL`: inbox highlighting only queries active alerts; resolved alerts never queried in hot path
- `idx_squad_members_user_id` is critical for RLS performance: every authenticated SELECT on conversations triggers a squad membership subquery against squad_members
- `src/types/database.ts` is generated, never manually edited — enforced by convention and the `npm run db:types` regeneration script

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Supabase CLI not linked — ran supabase init before linking**
- **Found during:** Task 2 (Deploy migrations)
- **Issue:** `supabase link` requires `config.toml` to exist first; the project only had a migrations directory but no `supabase init` had been run
- **Fix:** Ran `npx supabase init` to create `config.toml`, then `npx supabase link --project-ref iowrwounciantdwisnrq --password [password]`
- **Files modified:** supabase/config.toml, supabase/.gitignore (created by init)
- **Commit:** 5b19354

**2. [Rule 3 - Blocking] SUPABASE_PROJECT_ID not in environment — resolved from project list**
- **Found during:** Task 2 (Deploy migrations)
- **Issue:** No `.env` file existed with `SUPABASE_PROJECT_ID`; plan referenced it as an env var
- **Fix:** Ran `npx supabase projects list` to identify DIGISAC project ref `iowrwounciantdwisnrq` from the authenticated CLI session; used it directly
- **Impact:** Project ID is now documented in this summary; `.env` with `SUPABASE_PROJECT_ID=iowrwounciantdwisnrq` should be added for local development

## Phase 1 Verification Results

All must_haves satisfied:

- All 3 migrations apply in order without errors: confirmed via `supabase migration list` (all 3 show Local + Remote match)
- conversations and messages in supabase_realtime publication: confirmed in migration 00003
- Performance indexes present: 11 `create index` statements in 20260325000003_create_indexes.sql
- Partial index `WHERE status = 'open'` present: confirmed
- `src/types/database.ts` generated from live schema: confirmed (414 lines, all 8 tables)
- Human verification checkpoint: auto-approved (auto_advance=true)

## Self-Check: PASSED

- FOUND: supabase/migrations/20260325000003_create_indexes.sql
- FOUND: src/types/database.ts
- FOUND: supabase/config.toml
- FOUND: commit 129a9e6 (feat(01-03): write indexes and realtime publication migration)
- FOUND: commit 5b19354 (feat(01-03): deploy all 3 migrations and generate TypeScript types)

---
*Phase: 01-database-foundation*
*Completed: 2026-03-26*
