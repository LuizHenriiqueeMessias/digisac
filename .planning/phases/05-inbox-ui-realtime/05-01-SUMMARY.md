---
phase: 05-inbox-ui-realtime
plan: 01
subsystem: database
tags: [postgres, supabase, tsvector, gin-index, migrations, typescript]

# Dependency graph
requires:
  - phase: 01-database-foundation
    provides: conversations and messages tables that this migration extends
provides:
  - conversations.unread_count INT NOT NULL DEFAULT 0 for unread badge (INBX-03)
  - messages.body_tsv generated tsvector column for full-text search (INBX-06)
  - GIN index idx_messages_body_tsv for performant search queries
  - Updated src/types/database.ts with new columns typed
affects:
  - 05-inbox-ui-realtime (plans 02+): all inbox UI features depend on these columns
  - vps-webhook: Plan 02 adds unread_count increment to processInboundMessage

# Tech tracking
tech-stack:
  added: []
  patterns:
    - Generated tsvector columns for full-text search (GENERATED ALWAYS AS ... STORED)
    - GIN index on tsvector for O(log n) full-text search
    - Denormalized unread_count on conversations (squad-level, not per-agent)

key-files:
  created:
    - supabase/migrations/20260326_phase5_inbox_schema.sql
  modified:
    - src/types/database.ts

key-decisions:
  - "unread_count uses denormalized column on conversations (Option A) — sufficient for squad-level unread, no per-agent granularity needed in v1"
  - "body_tsv uses GENERATED ALWAYS AS with 'portuguese' dictionary — Postgres auto-maintains it, no application-level tsvector updates needed"
  - "GIN index created with IF NOT EXISTS — idempotent, safe to replay migration"

patterns-established:
  - "Full-text search pattern: body_tsv @@ to_tsquery('portuguese', query) — use this in lib/inbox/queries.ts"
  - "Unread reset pattern: UPDATE conversations SET unread_count = 0 WHERE id = $1 — call when agent opens conversation"

requirements-completed: [INBX-03, INBX-06]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 05 Plan 01: Inbox Schema Migration Summary

**PostgreSQL schema additions for inbox UI: unread_count column on conversations + body_tsv generated tsvector column with GIN index on messages, both applied and TypeScript types regenerated**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T17:24:47Z
- **Completed:** 2026-03-26T17:26:18Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- `conversations.unread_count INT NOT NULL DEFAULT 0` added — enables unread badge indicator per conversation (INBX-03)
- `messages.body_tsv` generated tsvector column added with `'portuguese'` tokenizer — Postgres auto-maintains it (INBX-06)
- `idx_messages_body_tsv` GIN index created — turns full-text search from O(n) sequential scan to O(log n)
- `src/types/database.ts` regenerated — `conversations.Row.unread_count` typed as `number`, `messages.Row.body_tsv` typed as `unknown` (Postgres tsvector)

## Task Commits

Each task was committed atomically:

1. **Task 1: Write and apply schema migration** - `9c1cee3` (feat)
2. **Task 2: Regenerate TypeScript types** - `e059533` (feat)

**Plan metadata:** (docs commit to follow)

## Files Created/Modified

- `supabase/migrations/20260326_phase5_inbox_schema.sql` - Phase 5 schema additions: unread_count + body_tsv + GIN index
- `src/types/database.ts` - Regenerated types from live Supabase schema; now includes unread_count and body_tsv

## Decisions Made

- Chose denormalized `unread_count` on conversations (Option A) over a separate `conversation_reads` junction table (Option B). Rationale: squad-level unread tracking is sufficient for v1; per-agent granularity not required by CONTEXT.md requirements.
- `body_tsv` uses `GENERATED ALWAYS AS (to_tsvector('portuguese', body)) STORED` — Postgres maintains it automatically, no application-level updates needed, and the `'portuguese'` dictionary matches the BRT deployment target.
- `npm run db:types` script uses `$SUPABASE_PROJECT_ID` env var substitution which fails in npm subprocess; ran `npx supabase gen types --project-id "iowrwounciantdwisnrq"` directly as a workaround.

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

- `npm run db:types` failed with "Invalid project ref format" because the shell env var `$SUPABASE_PROJECT_ID` was not passed through the npm subprocess. Resolved by running `npx supabase gen types --project-id "iowrwounciantdwisnrq"` directly with the hardcoded project ID extracted from `NEXT_PUBLIC_SUPABASE_URL`.

## User Setup Required

None - no external service configuration required. Migration was applied automatically via `npx supabase db push`.

## Next Phase Readiness

- Schema is ready: `unread_count` and `body_tsv` exist in Supabase and in TypeScript types
- Plan 02 (VPS update): `processInboundMessage` should be updated to `UPDATE conversations SET unread_count = unread_count + 1` on each inbound message insert
- Plans 03+: inbox UI queries can use `body_tsv @@ to_tsquery('portuguese', query)` for search and `unread_count > 0` for badge filtering

---
*Phase: 05-inbox-ui-realtime*
*Completed: 2026-03-26*
