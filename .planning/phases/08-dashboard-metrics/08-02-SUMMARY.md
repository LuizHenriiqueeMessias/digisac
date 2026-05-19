---
phase: 08-dashboard-metrics
plan: "02"
subsystem: dashboard-ui
tags: [dashboard, ui-components, recharts, shadcn, filters]
dependency_graph:
  requires: ["08-01"]
  provides: ["dashboard-ui-components"]
  affects: ["08-03"]
tech_stack:
  added: []
  patterns:
    - "Server components for static-data display (MetricCard, SlaSummaryCard, AgentRankingTable)"
    - "Client components for interactivity (ResponseTimeChart, OpenConvChart, DashboardFilters)"
    - "shadcn ChartContainer wrapping Recharts with CSS variable color tokens"
    - "URL-based filter state via router.replace + URLSearchParams"
key_files:
  created:
    - src/components/dashboard/metric-card.tsx
    - src/components/dashboard/sla-summary-card.tsx
    - src/components/dashboard/agent-ranking-table.tsx
    - src/components/dashboard/response-time-chart.tsx
    - src/components/dashboard/open-conv-chart.tsx
    - src/components/dashboard/dashboard-filters.tsx
  modified: []
decisions:
  - "Server components for pure display (no interactivity needed): MetricCard, SlaSummaryCard, AgentRankingTable"
  - "DashboardFilters uses router.replace (not push) to avoid growing browser history on every filter change"
  - "Agent filter cleared server-side via params.delete('agent') when squad changes — agent list is squad-dependent"
metrics:
  duration: "5min"
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 6
  files_modified: 0
---

# Phase 08 Plan 02: Dashboard UI Components Summary

6 dashboard UI components built with shadcn primitives and Recharts chart library — MetricCard, SlaSummaryCard, AgentRankingTable as server components, ResponseTimeChart, OpenConvChart, DashboardFilters as client components.

## Tasks Completed

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | MetricCard, SlaSummaryCard, AgentRankingTable | 9ec8971 | metric-card.tsx, sla-summary-card.tsx, agent-ranking-table.tsx |
| 2 | ResponseTimeChart, OpenConvChart, DashboardFilters | 7e84ea7 | response-time-chart.tsx, open-conv-chart.tsx, dashboard-filters.tsx |

## What Was Built

**Task 1 — Server Components:**
- `MetricCard`: Card with icon + label header and large value display; optional `badgeVariant` prop wraps value in Badge when set
- `SlaSummaryCard`: 3-column grid card (Disparados / Resolvidos / Ativos agora); shows em-dash for zero values; active count wrapped in Badge variant="outline" when > 0
- `AgentRankingTable`: Full table with rank, agent name, formatted response time, message count; rank #1 gets Badge variant="default"; empty state message when no data

**Task 2 — Client Components:**
- `ResponseTimeChart`: Horizontal bar chart (`layout="vertical"`) using Recharts BarChart + shadcn ChartContainer; uses `--chart-1` CSS variable; empty state when data is empty
- `OpenConvChart`: Vertical bar chart (standard orientation) with squad names on X axis; uses `--chart-2` CSS variable; empty state when data is empty
- `DashboardFilters`: Three Select controls (period/squad/agent) that update URL via `router.replace`; selecting "Todos..." removes param; changing squad also clears agent param since agent list is squad-dependent

## Deviations from Plan

None — plan executed exactly as written.

## Verification

- `npx tsc --noEmit` passes with 0 errors after both tasks
- All 6 files exist in `src/components/dashboard/`
- Chart components (`response-time-chart.tsx`, `open-conv-chart.tsx`) have `'use client'` directive
- `dashboard-filters.tsx` has `'use client'` directive and uses `router.replace`
- Server components (`metric-card.tsx`, `sla-summary-card.tsx`, `agent-ranking-table.tsx`) have no `'use client'`
- All PT-BR copy matches UI-SPEC contract

## Self-Check: PASSED

Files confirmed present:
- FOUND: src/components/dashboard/metric-card.tsx
- FOUND: src/components/dashboard/sla-summary-card.tsx
- FOUND: src/components/dashboard/agent-ranking-table.tsx
- FOUND: src/components/dashboard/response-time-chart.tsx
- FOUND: src/components/dashboard/open-conv-chart.tsx
- FOUND: src/components/dashboard/dashboard-filters.tsx

Commits confirmed:
- FOUND: 9ec8971
- FOUND: 7e84ea7
