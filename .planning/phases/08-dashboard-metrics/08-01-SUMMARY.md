---
phase: 08-dashboard-metrics
plan: "01"
subsystem: dashboard-data-layer
tags: [recharts, shadcn, supabase-rpc, server-queries, typescript]
dependency_graph:
  requires: []
  provides: [recharts, chart-component, skeleton-component, dashboard-rpc, dashboard-queries]
  affects: [08-02]
tech_stack:
  added: [recharts@2.15.4]
  patterns: [supabase-rpc, server-only-module, brt-day-boundary]
key_files:
  created:
    - src/components/ui/chart.tsx
    - src/components/ui/skeleton.tsx
    - supabase/migrations/20260326000006_dashboard_rpc.sql
    - src/lib/dashboard/queries.ts
  modified:
    - package.json
    - src/types/database.ts
decisions:
  - "getPeriodStart('day') uses setUTCHours(3,0,0,0) for BRT midnight — fixed UTC-3 offset, no DST in Brazil since 2019"
  - "first_response_time_stats is SECURITY INVOKER (default) so RLS policies apply automatically"
  - "getOpenConversationCounts groups client-side using Map — result set is one row per open conversation, small enough to avoid extra RPC"
metrics:
  duration: "8min"
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_changed: 6
---

# Phase 8 Plan 01: Dashboard Data Layer Summary

**One-liner:** Recharts + shadcn chart/skeleton installed, Postgres RPC `first_response_time_stats` deployed, and 7 server-only query functions exported from `src/lib/dashboard/queries.ts`.

## Tasks Completed

| Task | Name | Commit | Key Files |
|------|------|--------|-----------|
| 1 | Install recharts + shadcn chart + skeleton | a176cd8 | package.json, chart.tsx, skeleton.tsx |
| 2 | Create Postgres RPC migration + dashboard queries module | cbc4e59 | 20260326000006_dashboard_rpc.sql, queries.ts, database.ts |

## What Was Built

### Task 1 — recharts + shadcn components
- `npm install recharts@^2.15.4` — chart rendering library
- `npx shadcn add chart` — created `src/components/ui/chart.tsx` with `ChartContainer`, `ChartTooltip`, `ChartTooltipContent` exports
- `npx shadcn add skeleton` — created `src/components/ui/skeleton.tsx` with `Skeleton` component for loading states

### Task 2 — Postgres RPC + queries module
- `supabase/migrations/20260326000006_dashboard_rpc.sql`: `first_response_time_stats(p_period, p_squad_id, p_agent_name)` — computes per-agent first response times using BRT-aware day boundary (America/Sao_Paulo), excludes null sender_name, joins conversations for squad filtering
- `src/types/database.ts`: regenerated from live schema — includes RPC return type
- `src/lib/dashboard/queries.ts`: `import 'server-only'` module with 7 exports:
  - `getPeriodStart(period)` — BRT-aware period boundary (setUTCHours(3,0,0,0) for day)
  - `getSquadOptions(supabase, userId, role)` — admin sees all squads, leader sees only their squads
  - `getAgentOptions(supabase, squadId?)` — squad-scoped or all non-admin agents
  - `getOpenConversationCounts(supabase, filters)` — open conversations grouped by squad
  - `getResponseTimeStats(supabase, filters)` — calls first_response_time_stats RPC
  - `getSlaAlertStats(supabase, filters)` — triggered/resolved/active SLA counts
  - `getAgentRanking(supabase, filters)` — ranked agent list from RPC (1-indexed)

## Deviations from Plan

None — plan executed exactly as written.

## Self-Check: PASSED

- `src/components/ui/chart.tsx`: FOUND
- `src/components/ui/skeleton.tsx`: FOUND
- `supabase/migrations/20260326000006_dashboard_rpc.sql`: FOUND
- `src/lib/dashboard/queries.ts`: FOUND (7 exported functions)
- `tsc --noEmit`: PASSED
- Commit a176cd8: FOUND
- Commit cbc4e59: FOUND
