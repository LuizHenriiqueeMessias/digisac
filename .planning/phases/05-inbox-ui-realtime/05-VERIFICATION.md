---
phase: 05-inbox-ui-realtime
verified: 2026-03-26T18:30:00Z
status: human_needed
score: 17/17 must-haves verified
re_verification: false
human_verification:
  - test: "Squad visibility via RLS — agent sees only their squad conversations"
    expected: "Agent login shows only conversations from their squads; no other squad rows returned by network request"
    why_human: "RLS enforcement is database-level and cannot be verified by file inspection alone"
  - test: "Realtime broadcast updates conversation list without page refresh"
    expected: "VPS sends a new_message broadcast; conversation moves to top of list within 2 seconds"
    why_human: "Requires live Supabase connection and VPS webhook trigger"
  - test: "Reverse infinite scroll scroll-position anchoring"
    expected: "Scrolling to top of thread loads older messages; reading position does not jump"
    why_human: "useLayoutEffect scroll-anchoring behavior requires browser rendering to verify"
  - test: "Unread badge appears and clears correctly"
    expected: "Conversation with unread_count > 0 shows green badge; selecting conversation clears it"
    why_human: "Requires real conversation data with unread_count > 0 in database"
  - test: "Search debounce works correctly"
    expected: "Typing triggers query only after 300ms pause; clearing search restores full list"
    why_human: "Timing behavior requires manual interaction to confirm"
---

# Phase 05: Inbox UI + Realtime — Verification Report

**Phase Goal:** WhatsApp Web-style inbox with conversation list, message thread, squad filtering, unread indicators, search, and Supabase Broadcast realtime updates
**Verified:** 2026-03-26T18:30:00Z
**Status:** human_needed
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths

| #  | Truth                                                                                     | Status     | Evidence                                                                 |
|----|-------------------------------------------------------------------------------------------|------------|--------------------------------------------------------------------------|
| 1  | conversations.unread_count column exists with default 0 and is NOT NULL                  | VERIFIED  | `supabase/migrations/20260326_phase5_inbox_schema.sql` line 7: `unread_count INT NOT NULL DEFAULT 0` |
| 2  | messages.body_tsv tsvector column and GIN index exist                                     | VERIFIED  | Migration file lines 13-19: generated column + `CREATE INDEX IF NOT EXISTS idx_messages_body_tsv` |
| 3  | TypeScript types regenerated — unread_count in conversations Row type                    | VERIFIED  | `src/types/database.ts` line 61: `unread_count: number`                  |
| 4  | InboxStore Zustand exports useInboxStore with activeConversationId, squadFilter, unreadMap | VERIFIED  | `src/lib/inbox/store.ts` — all three fields plus setters present, Zustand v5 double-call pattern |
| 5  | fetchConversations filters by status='open' and respects squadFilter                     | VERIFIED  | `src/lib/inbox/queries.ts` lines 35, 41-43: `.eq('status', 'open')` + conditional `.eq('squad_id', squadFilter)` |
| 6  | fetchMessages uses cursor-based pagination (newest first, 50 per page)                   | VERIFIED  | `src/lib/inbox/queries.ts` lines 63-75: `.order('created_at', { ascending: false }).limit(PAGE_SIZE)` + cursor lt |
| 7  | searchConversations uses body_tsv full-text search                                        | VERIFIED  | `src/lib/inbox/queries.ts` line 129: `.textSearch('body_tsv', term, { type: 'plain', config: 'portuguese' })` |
| 8  | ConversationList renders items ordered by last_inbound_at, uses React Query               | VERIFIED  | `src/components/inbox/ConversationList.tsx` — uses `useQuery`, wires `fetchConversations` |
| 9  | Each ConversationItem shows contact name, last message preview, timestamp, unread badge  | VERIFIED  | `src/components/inbox/ConversationItem.tsx` — all four elements rendered; badge at line 71 |
| 10 | Conversations with active SLA alert show yellow-50 background and warning icon           | VERIFIED  | `ConversationItem.tsx` line 46: `bg-yellow-50`, line 52: `⚠` icon       |
| 11 | SquadFilter shows admin all squads; agent/leader only their squads                       | VERIFIED  | `src/components/inbox/SquadFilter.tsx` + `fetchUserSquads` in queries.ts branching on isAdmin |
| 12 | SearchBar debounces 300ms via use-debounce                                                | VERIFIED  | `src/components/inbox/SearchBar.tsx` line 5: `useDebounce` from `use-debounce`, 300ms on line 15 |
| 13 | useConversationRealtime subscribes to squad:{id} Broadcast channels and invalidates cache | VERIFIED  | `src/components/inbox/hooks/useConversationRealtime.ts`: channel pattern + `invalidateQueries({ queryKey: ['conversations'] })` |
| 14 | MessageThread: reverse infinite scroll with scroll-position anchoring via useLayoutEffect | VERIFIED  | `src/components/inbox/MessageThread.tsx`: `useInfiniteQuery`, `useLayoutEffect` for scroll anchoring, `prevScrollHeight` ref, `IntersectionObserver` sentinel |
| 15 | useMessageRealtime appends new messages to React Query cache for active conversation      | VERIFIED  | `src/components/inbox/hooks/useMessageRealtime.ts`: `queryClient.setQueryData` appends to last page |
| 16 | ConversationPanel shows 'Selecione uma conversa' empty state                             | VERIFIED  | `src/components/inbox/ConversationPanel.tsx` line 24: exact text present |
| 17 | /inbox route 30/70 split wired: InboxPage RSC → InboxLayout → ConversationList + ConversationPanel | VERIFIED  | `src/app/(protected)/inbox/page.tsx` passes userId+role to InboxLayout; InboxLayout uses `md:w-[30%]` + `hidden md:flex flex-1` |

**Score:** 17/17 truths verified

### Required Artifacts

| Artifact                                                         | Expected                                     | Status     | Details                                                              |
|------------------------------------------------------------------|----------------------------------------------|------------|----------------------------------------------------------------------|
| `supabase/migrations/20260326_phase5_inbox_schema.sql`           | Schema additions for unread_count + FTS      | VERIFIED  | 20 lines, unread_count + body_tsv + GIN index                       |
| `src/types/inbox.ts`                                             | UI-layer derived types                       | VERIFIED  | Exports ConversationWithContact, MessageRow, SquadRow, InboxBroadcastPayload |
| `src/lib/inbox/store.ts`                                         | Zustand inbox state                          | VERIFIED  | useInboxStore with all required fields                              |
| `src/lib/inbox/queries.ts`                                       | All Supabase queries for inbox               | VERIFIED  | 5 functions: fetchConversations, fetchMessagePage, searchConversations, fetchUserSquads, resetUnreadCount |
| `src/components/inbox/ConversationList.tsx`                      | Left panel: list + filter + search + realtime | VERIFIED  | Full implementation, React Query, Zustand, realtime hook wired      |
| `src/components/inbox/ConversationItem.tsx`                      | Single conversation row                      | VERIFIED  | Contact name, message preview, timestamp, unread badge, SLA highlight |
| `src/components/inbox/SquadFilter.tsx`                           | Squad filter dropdown                        | VERIFIED  | Conditional admin ALL option, Zustand setSquadFilter wired          |
| `src/components/inbox/SearchBar.tsx`                             | Debounced search input                       | VERIFIED  | use-debounce 300ms, onSearch callback                               |
| `src/components/inbox/hooks/useConversationRealtime.ts`          | Broadcast subscription for list updates      | VERIFIED  | squad:{id} channel, invalidateQueries, incrementUnread, removeChannel cleanup |
| `src/components/inbox/MessageBubble.tsx`                         | Single message bubble                        | VERIFIED  | Inbound/outbound alignment, image/link/text rendering, no innerHTML |
| `src/components/inbox/MessageThread.tsx`                         | Reverse infinite scroll thread               | VERIFIED  | useInfiniteQuery, useLayoutEffect scroll anchoring, IntersectionObserver sentinel, isNearBottom guard |
| `src/components/inbox/hooks/useMessageRealtime.ts`               | Broadcast subscription for active thread     | VERIFIED  | setQueryData appends to last page, removeChannel cleanup            |
| `src/components/inbox/ConversationPanel.tsx`                     | Right panel: empty state or MessageThread    | VERIFIED  | "Selecione uma conversa" empty state, delegates to MessageThread    |
| `src/components/inbox/InboxLayout.tsx`                           | 30/70 split grid orchestrator                | VERIFIED  | md:w-[30%] + hidden md:flex flex-1, mobile right panel hidden       |
| `src/app/(protected)/inbox/page.tsx`                             | Desktop inbox RSC                            | VERIFIED  | get_my_profile RPC, auth guard redirect, passes userId+role         |
| `src/app/(protected)/inbox/[id]/page.tsx`                        | Mobile full-page chat view                   | VERIFIED  | RLS guard redirect(/inbox), MessageThread rendered with params.id   |

### Key Link Verification

| From                                     | To                                       | Via                                      | Status     | Details                                                                  |
|------------------------------------------|------------------------------------------|------------------------------------------|------------|--------------------------------------------------------------------------|
| `conversations.unread_count`             | `src/lib/inbox/queries.ts`               | Selected in fetchConversations           | WIRED     | `unread_count` in SELECT and in resetUnreadCount UPDATE                  |
| `messages.body_tsv`                      | `searchConversations`                    | `.textSearch('body_tsv', ...)`           | WIRED     | queries.ts line 129                                                      |
| `src/lib/inbox/store.ts useInboxStore`   | `ConversationList.tsx`                   | `useInboxStore()` hook call              | WIRED     | ConversationList.tsx line 12+32                                          |
| `fetchConversations`                     | `ConversationList`                       | `useQuery({ queryKey: ['conversations'] })` | WIRED  | ConversationList.tsx lines 52-60                                         |
| `useConversationRealtime`                | React Query cache                        | `queryClient.invalidateQueries`          | WIRED     | useConversationRealtime.ts line 38                                       |
| `MessageThread IntersectionObserver`     | `fetchNextPage (useInfiniteQuery)`        | sentinel div at top triggers fetchNextPage | WIRED   | MessageThread.tsx lines 92-108                                           |
| `useMessageRealtime`                     | React Query infinite cache               | `queryClient.setQueryData`               | WIRED     | useMessageRealtime.ts line 52                                            |
| `MessageThread useLayoutEffect`          | `scrollRef.current.scrollTop`            | `prevScrollHeight` delta                 | WIRED     | MessageThread.tsx lines 67-75                                            |
| `InboxPage RSC`                          | `InboxLayout`                            | passes userId, userRole as props         | WIRED     | inbox/page.tsx line 22                                                   |
| `InboxLayout`                            | `ConversationList + ConversationPanel`   | grid layout with 30/70 column split      | WIRED     | InboxLayout.tsx lines 43-49                                              |
| `QueryClientProvider`                    | All React Query hooks                    | `Providers` component in root layout     | WIRED     | `src/app/layout.tsx` wraps with `<Providers>`, which wraps `<QueryClientProvider>` |

### Requirements Coverage

| Requirement | Source Plan(s) | Description                                          | Status           | Evidence                                                       |
|-------------|----------------|------------------------------------------------------|------------------|----------------------------------------------------------------|
| CONV-02     | 05-02, 05-03, 05-05 | Agent sees only conversations from their squads  | SATISFIED        | RLS enforced via Supabase; fetchConversations passes through RLS-scoped client |
| CONV-03     | 05-02, 05-03, 05-05 | Leader sees only conversations from their squads  | SATISFIED        | Same RLS path as CONV-02                                       |
| CONV-04     | 05-02, 05-03, 05-05 | Admin sees all conversations across all squads    | SATISFIED        | fetchUserSquads returns all squads for isAdmin=true; fetchConversations with squadFilter='ALL' |
| CONV-05     | 05-02, 05-03, 05-05 | Conversation has status: open or closed           | SATISFIED        | fetchConversations hardcodes `.eq('status', 'open')` as default |
| INBX-01     | 05-03, 05-04, 05-05 | Inbox displays conversation list + chat panel (WhatsApp Web layout) | SATISFIED | InboxLayout.tsx 30/70 split; mobile right panel hidden |
| INBX-02     | 05-03, 05-05        | Conversation list filterable by squad             | SATISFIED        | SquadFilter.tsx + Zustand squadFilter + fetchConversations conditional filter |
| INBX-03     | 05-01, 05-03        | Unread message indicator on conversations         | SATISFIED        | ConversationItem.tsx unread badge; unreadMap in Zustand; unread_count in DB schema |
| INBX-04     | 05-03, 05-04, 05-05 | Real-time message updates via Supabase Realtime   | SATISFIED        | useConversationRealtime + useMessageRealtime both subscribe to Broadcast channels |
| INBX-05     | 05-04, 05-05        | Full conversation thread with message history     | SATISFIED        | MessageThread.tsx useInfiniteQuery with cursor pagination      |
| INBX-06     | 05-01, 05-02, 05-03 | Search conversations by contact name or message content | SATISFIED   | searchConversations uses ILIKE (name) + body_tsv full-text (content) |

All 10 required requirement IDs satisfied. No orphaned requirements found for Phase 5.

### Anti-Patterns Found

| File                              | Line | Pattern  | Severity | Impact                                |
|-----------------------------------|------|----------|----------|---------------------------------------|
| `src/components/inbox/MessageBubble.tsx` | 65 | Comment mentions innerHTML | Info | Comment is a safety note AGAINST innerHTML use, not actual usage — correct practice |

No blockers or warnings found. All inbox components are substantive implementations with no stubs.

### Human Verification Required

The following items cannot be verified by static file inspection and require manual testing:

#### 1. Squad RLS Enforcement

**Test:** Log in as an agent belonging to Squad A only. Open `/inbox`. Check Network tab for the `conversations` request response.
**Expected:** Only Squad A conversations returned. No rows from other squads visible in network response or UI.
**Why human:** Row Level Security enforcement is database-side. File inspection confirms the query is RLS-scoped but cannot confirm the RLS policies are correctly configured in Supabase.

#### 2. Supabase Broadcast Realtime — Conversation List Refresh

**Test:** Have the VPS receive a new inbound webhook (or insert a test message row directly in Supabase). Watch the `/inbox` conversation list.
**Expected:** Conversation moves to top of list within ~2 seconds without page refresh.
**Why human:** Requires a live Supabase Realtime connection and VPS Broadcast emission. Cannot be verified by static analysis.

#### 3. Reverse Infinite Scroll — Scroll Anchoring

**Test:** Select a conversation with >50 messages. Scroll to the very top of the thread. Wait for older messages to load.
**Expected:** Reading position does not jump. Scroll position shifts up by the height of prepended messages.
**Why human:** `useLayoutEffect` scroll-anchoring behavior depends on browser paint timing and must be verified visually.

#### 4. Unread Badge Flow

**Test:** Ensure a conversation has `unread_count > 0` in the database. Open `/inbox`.
**Expected:** Green badge with count appears on that conversation row. Clicking the conversation clears the badge and resets DB count to 0.
**Why human:** Requires database state with unread_count > 0 and a live session to confirm the clearUnread + resetUnreadCount round-trip.

#### 5. Search Debounce Timing

**Test:** Type quickly in the search bar. Monitor Network tab for query requests.
**Expected:** Only one request fires after 300ms of inactivity — not one per keystroke. Clearing the input restores the full conversation list.
**Why human:** Debounce timing behavior must be confirmed through browser developer tools interaction.

### Gaps Summary

No gaps found. All 17 observable truths are verified by static code inspection. All 16 required artifacts exist with substantive implementations. All 11 key links are confirmed wired. All 10 requirement IDs are satisfied.

The only pending items are 5 runtime behaviors that require manual testing in a live environment. These are inherently non-automatable (RLS database enforcement, Supabase Realtime connection, browser rendering, database state).

**Note:** Plan 05-05 SUMMARY records "Human Verification Checkpoint: AWAITING VERIFICATION" — the human checkpoint task in plan 05-05 has not been completed. The automated portion of phase 5 is complete and correct; phase completion requires human sign-off per Plan 05-05 Task 2.

---

_Verified: 2026-03-26T18:30:00Z_
_Verifier: Claude (gsd-verifier)_
