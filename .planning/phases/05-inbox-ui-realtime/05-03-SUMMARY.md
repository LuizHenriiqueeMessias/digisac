---
phase: 05-inbox-ui-realtime
plan: "03"
subsystem: inbox-left-panel
tags: [inbox, realtime, react-query, zustand, broadcast, squad-filter, search]
dependency_graph:
  requires: [05-02]
  provides: [ConversationList, ConversationItem, SquadFilter, SearchBar, useConversationRealtime]
  affects: [inbox-page]
tech_stack:
  added: [use-debounce@10.1.0, date-fns, "@tanstack/react-query@5.95.2"]
  patterns: [react-query-invalidation, zustand-selector, broadcast-subscription, debounced-search]
key_files:
  created:
    - src/components/inbox/SquadFilter.tsx
    - src/components/inbox/SearchBar.tsx
    - src/components/inbox/ConversationItem.tsx
    - src/components/inbox/ConversationList.tsx
    - src/components/inbox/hooks/useConversationRealtime.ts
    - src/components/providers.tsx
  modified:
    - src/app/layout.tsx
    - package.json
decisions:
  - "use-debounce v10 exports useDebounce (not useDebouncedValue) — aliased as useDebouncedValue in SearchBar import"
  - "QueryClientProvider added to root layout via Providers component — required for useQuery/useQueryClient hooks"
  - "useConversationRealtime uses squadIds.join(',') as effect dep to avoid array reference re-renders"
metrics:
  duration: "5min"
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 6
  files_modified: 2
---

# Phase 05 Plan 03: Inbox Left Panel — Conversation List Summary

**One-liner:** Five-component left panel with squad filter dropdown, debounced search, SLA highlights, unread badges, and Supabase Broadcast realtime via React Query invalidation.

## Tasks Completed

| Task | Description | Commit |
|------|-------------|--------|
| 1 | SquadFilter, SearchBar, useConversationRealtime | cf9382e |
| 2 | ConversationItem, ConversationList + QueryClientProvider | acf847b |

## Files Created

| File | Purpose |
|------|---------|
| `src/components/inbox/SquadFilter.tsx` | Dropdown populated from user squads; admin sees ALL, agents see their squads |
| `src/components/inbox/SearchBar.tsx` | Input with 300ms debounce via use-debounce |
| `src/components/inbox/hooks/useConversationRealtime.ts` | Subscribes to squad:{id} Broadcast channels; invalidates React Query cache |
| `src/components/inbox/ConversationItem.tsx` | Single row: contact name, last message, timestamp, unread badge, SLA highlight |
| `src/components/inbox/ConversationList.tsx` | Left panel composing all above; useQuery for conversations data |
| `src/components/providers.tsx` | QueryClientProvider wrapper for root layout |

## Files Modified

| File | Change |
|------|--------|
| `src/app/layout.tsx` | Wrapped body in `<Providers>` for React Query context |
| `package.json` | Added use-debounce, date-fns, @tanstack/react-query |

## Architecture Notes

- **RLS enforced at DB**: ConversationList passes squadFilter to Supabase query; no client-side filtering layered on top
- **React Query keys**: `['conversations', squadFilter]` for normal mode, `['conversations-search', searchTerm]` for search — Broadcast events invalidate `['conversations']` prefix
- **Broadcast subscription**: useConversationRealtime subscribes to one channel per squad ID; cleans up on unmount to prevent browser memory leaks
- **Unread tracking**: Zustand unreadMap is the source of truth for display; DB reset is fire-and-forget via resetUnreadCount

## Deviations from Plan

### Auto-fixed Issues (Rule 3 - Blocking)

**1. [Rule 3 - Missing Deps] Installed use-debounce, date-fns, @tanstack/react-query**
- **Found during:** Task 1 pre-flight
- **Issue:** Three packages referenced in plan were absent from package.json
- **Fix:** `npm install use-debounce date-fns @tanstack/react-query`
- **Files modified:** package.json, package-lock.json
- **Commit:** cf9382e

**2. [Rule 3 - API Mismatch] use-debounce v10 exports useDebounce not useDebouncedValue**
- **Found during:** Task 1 implementation
- **Issue:** Plan code uses `useDebouncedValue` from use-debounce, but v10 only exports `useDebounce`
- **Fix:** `import { useDebounce as useDebouncedValue } from 'use-debounce'` — aliased for clarity, behavior identical
- **Files modified:** src/components/inbox/SearchBar.tsx

**3. [Rule 3 - Missing Provider] QueryClientProvider not set up in app**
- **Found during:** Task 2 — ConversationList uses useQuery which requires QueryClientProvider in tree
- **Issue:** No React Query context provider existed anywhere in the app
- **Fix:** Created `src/components/providers.tsx` with QueryClientProvider; wrapped root layout body
- **Files modified:** src/components/providers.tsx, src/app/layout.tsx
- **Commit:** acf847b

## TypeScript

`npx tsc --noEmit` exits 0 — no errors in any of the 5 inbox files or providers.

## Self-Check: PASSED

All 6 created files found on disk. Both task commits (cf9382e, acf847b) confirmed in git log.
