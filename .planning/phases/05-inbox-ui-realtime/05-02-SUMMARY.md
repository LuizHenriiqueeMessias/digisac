---
phase: 05-inbox-ui-realtime
plan: 02
subsystem: inbox-data-layer
tags: [typescript, zustand, supabase, react-query, full-text-search, cursor-pagination]

# Dependency graph
requires:
  - phase: 05-inbox-ui-realtime plan 01
    provides: unread_count column and body_tsv tsvector on messages
  - phase: 01-database-foundation
    provides: conversations, messages, contacts, squads, squad_members, sla_alerts tables
provides:
  - src/types/inbox.ts: ConversationWithContact, MessageRow, SquadRow, InboxBroadcastPayload
  - src/lib/inbox/store.ts: useInboxStore (Zustand) with activeConversationId, squadFilter, unreadMap
  - src/lib/inbox/queries.ts: fetchConversations, fetchMessagePage, searchConversations, fetchUserSquads, resetUnreadCount
affects:
  - 05-inbox-ui-realtime (plans 03+): all inbox UI components import from these modules

# Tech tracking
tech-stack:
  added:
    - zustand v5 (Zustand store for inbox UI state)
  patterns:
    - Zustand v5 double-call pattern: create<T>()()
    - Cursor-based pagination newest-first with array reversal for chronological render
    - Supabase nested joins with .limit(1, { referencedTable }) for last_message preview
    - Full-text search via .textSearch('body_tsv', term, { type: 'plain', config: 'portuguese' })
    - Two-path search merge (ILIKE contact name + body_tsv) with deduplication by conversation id

key-files:
  created:
    - src/types/inbox.ts
    - src/lib/inbox/store.ts
    - src/lib/inbox/queries.ts

key-decisions:
  - "queries.ts accepts SupabaseClient as parameter to avoid module-scope instantiation — prevents session leakage in SSR context"
  - "fetchMessagePage reverses results server-side before return so callers always receive oldest-first order"
  - "searchConversations uses plainto_tsquery (via type:plain) not to_tsquery to safely handle arbitrary user input without operator syntax"
  - "fetchUserSquads admin branch queries squads directly; member branch queries squad_members join — single function, two code paths"

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 05 Plan 02: Inbox Data Layer (Types + Store + Queries) Summary

**Three foundational modules created for inbox UI: UI-layer TypeScript types, Zustand client state store, and all five Supabase query functions — zero TypeScript errors across all three files**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T17:28:21Z
- **Completed:** 2026-03-26T17:30:21Z
- **Tasks:** 3
- **Files created:** 3

## Accomplishments

- `src/types/inbox.ts` — exports `ConversationWithContact`, `MessageRow`, `SquadRow`, `InboxBroadcastPayload`; these are the contracts Plans 03/04 import from
- `src/lib/inbox/store.ts` — `useInboxStore` Zustand store with `activeConversationId`, `squadFilter`, `unreadMap` plus `setActiveConversation`, `setSquadFilter`, `incrementUnread`, `clearUnread` actions
- `src/lib/inbox/queries.ts` — five exported functions: `fetchConversations`, `fetchMessagePage`, `searchConversations`, `fetchUserSquads`, `resetUnreadCount`
- Installed `zustand` package (was missing from dependencies)
- All three files compile with zero TypeScript errors

## Task Commits

1. **Task 1: src/types/inbox.ts + zustand install** - `488dc67` (feat)
2. **Task 2: src/lib/inbox/store.ts** - `97e58cf` (feat)
3. **Task 3: src/lib/inbox/queries.ts** - `6e7fa5a` (feat)

## Exported Symbols

### src/types/inbox.ts
- `ConversationWithContact` — interface with `contact`, `squad`, `last_message[]`, `sla_alert[]` nested join shapes
- `MessageRow` — type alias for `Tables<'messages'>` (includes `body_tsv`)
- `SquadRow` — type alias for `Tables<'squads'>`
- `InboxBroadcastPayload` — VPS broadcast event shape (channel `squad:{squad_id}`, event `new_message`)

### src/lib/inbox/store.ts
- `useInboxStore` — Zustand hook; state: `activeConversationId`, `squadFilter`, `unreadMap`; actions: `setActiveConversation`, `setSquadFilter`, `incrementUnread`, `clearUnread`

### src/lib/inbox/queries.ts
- `InboxSupabaseClient` — `SupabaseClient<Database>` type alias for parameter typing
- `fetchConversations(supabase, squadFilter)` — open conversations with full join; `squadFilter='ALL'` skips the WHERE clause
- `fetchMessagePage(supabase, conversationId, cursor)` — 50 messages newest-first, reversed; `cursor=null` = first page
- `searchConversations(supabase, term)` — ILIKE contact name + `body_tsv` full-text, merged, max 20
- `fetchUserSquads(supabase, userId, isAdmin)` — all squads (admin) or own squads via `squad_members` join
- `resetUnreadCount(supabase, conversationId)` — `UPDATE conversations SET unread_count = 0`

## Notes on Supabase Query Shape

**Nested joins key pattern** — Supabase returns nested rows as arrays even for to-one relations:
```typescript
// last_message is Array<{body, created_at, direction}> — access via last_message[0] ?? null
// sla_alert is Array<{id, triggered_at}> — access via sla_alert[0] ?? null
// contact is {id, name, phone} (singular) — to-one FK join
// squad is {id, name} (singular) — to-one FK join
```

**Search merge pattern** — `searchConversations` makes two parallel queries (contact ILIKE + message body_tsv) and deduplicates by `conversation_id` before returning max 20 results. The body search requires `conversations!inner(...)` to join back up the relationship chain.

**Cursor pagination** — `fetchMessagePage` fetches newest-first (`.order('created_at', { ascending: false })`), then `.reverse()` before returning. The cursor for the next page is `results[0].created_at` (oldest in the current page).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Missing Dependency] Installed zustand package**
- **Found during:** Task 2 (store.ts)
- **Issue:** `zustand` was not in `package.json` dependencies; `import { create } from 'zustand'` would fail at build time
- **Fix:** Ran `npm install zustand` before creating store.ts; included `package.json` and `package-lock.json` in Task 1 commit
- **Files modified:** `package.json`, `package-lock.json`
- **Commit:** `488dc67`

## Self-Check: PASSED

- `src/types/inbox.ts` — FOUND
- `src/lib/inbox/store.ts` — FOUND
- `src/lib/inbox/queries.ts` — FOUND
- Commits `488dc67`, `97e58cf`, `6e7fa5a` — FOUND in git log
- `ConversationWithContact` exported — VERIFIED
- `useInboxStore` exported — VERIFIED
- `fetchConversations` with `status='open'` filter — VERIFIED
- `body_tsv` in `searchConversations` — VERIFIED
- `npx tsc --noEmit` exits with zero errors — VERIFIED

---
*Phase: 05-inbox-ui-realtime*
*Completed: 2026-03-26*
