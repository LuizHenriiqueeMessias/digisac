---
phase: 05-inbox-ui-realtime
plan: "04"
subsystem: inbox-ui
tags: [inbox, realtime, react-query, infinite-scroll, supabase-broadcast]
dependency_graph:
  requires: [05-02]
  provides: [MessageBubble, MessageThread, ConversationPanel, useMessageRealtime]
  affects: [inbox-layout, phase-06-outbound]
tech_stack:
  added: []
  patterns:
    - useInfiniteQuery with cursor-based reverse pagination
    - useLayoutEffect scroll anchoring (delta = newScrollHeight - prevScrollHeight)
    - IntersectionObserver sentinel at top of list for reverse infinite scroll
    - Supabase Broadcast subscription with React Query setQueryData cache append
key_files:
  created:
    - src/components/inbox/MessageBubble.tsx
    - src/components/inbox/MessageThread.tsx
    - src/components/inbox/ConversationPanel.tsx
    - src/components/inbox/hooks/useMessageRealtime.ts
  modified: []
decisions:
  - "useLayoutEffect for scroll anchoring (not useEffect) — fires before paint to prevent visible jump"
  - "IntersectionObserver sentinel div at top of message list triggers fetchNextPage"
  - "staleTime: Infinity on messages query — Broadcast keeps cache fresh, no background refetch needed"
  - "isNearBottom() guard — auto-scroll only when user is within 100px of bottom"
  - "No innerHTML anywhere — plain text only for XSS prevention on WhatsApp message bodies"
  - "Phase 6 scope boundary honored — ConversationPanel has no message input"
metrics:
  duration: "2 min"
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 4
  files_modified: 0
---

# Phase 05 Plan 04: Conversation Panel + Message Thread Summary

**One-liner:** Reverse infinite scroll message thread with Supabase Broadcast real-time append and scroll anchoring via useLayoutEffect delta tracking.

## Files Created

| File | Purpose |
|------|---------|
| `src/components/inbox/MessageBubble.tsx` | Single message bubble: left (inbound) / right (outbound), timestamps, inline images, document links, plain text only |
| `src/components/inbox/MessageThread.tsx` | Scrollable thread: useInfiniteQuery cursor pagination, useLayoutEffect scroll anchoring, IntersectionObserver sentinel |
| `src/components/inbox/ConversationPanel.tsx` | Right panel: empty state ("Selecione uma conversa") or MessageThread |
| `src/components/inbox/hooks/useMessageRealtime.ts` | Broadcast subscription that appends new messages to React Query infinite cache |

## useInfiniteQuery Setup

- **queryKey:** `['messages', conversationId]`
- **initialPageParam:** `null` (first page = most recent 50 messages)
- **getNextPageParam:** returns `firstPageOfGroup[0].created_at` (oldest message's timestamp) when page has PAGE_SIZE items, `undefined` otherwise — stops pagination
- **pageParam flow:** null → fetch newest 50 → cursor = oldest.created_at → fetch next 50 older → ...
- **Pages array order:** `[oldest_page, ..., newest_page]` — flat() gives chronological display
- **staleTime: Infinity** — Broadcast channel keeps cache live; no background refetch polling

## Scroll Anchoring (useLayoutEffect)

The critical pattern for reverse infinite scroll without position jump:

1. **Before fetchNextPage:** `prevScrollHeight.current = scrollRef.current.scrollHeight` (captured in IntersectionObserver callback)
2. **After pages prepend:** `useLayoutEffect` fires synchronously before paint:
   ```
   scrollTop += newScrollHeight - prevScrollHeight
   ```
3. `prevScrollHeight.current = 0` resets the sentinel to prevent spurious adjustments

`useLayoutEffect` is mandatory here — `useEffect` fires after paint, causing a visible jump.

## Real-time Message Append

`useMessageRealtime` subscribes to `messages:{conversationId}` Broadcast channel and calls `queryClient.setQueryData` to append to the last page of the infinite cache. This avoids a full refetch on every new message. Cleanup via `supabase.removeChannel` on unmount.

## Deviations from Plan

None — plan executed exactly as written.

## Self-Check: PASSED

- `src/components/inbox/MessageBubble.tsx` — EXISTS
- `src/components/inbox/MessageThread.tsx` — EXISTS
- `src/components/inbox/ConversationPanel.tsx` — EXISTS
- `src/components/inbox/hooks/useMessageRealtime.ts` — EXISTS
- Task 1 commit: d4a4aa2 — EXISTS
- Task 2 commit: 4b995e4 — EXISTS
- `npx tsc --noEmit` — PASSED (0 errors)
