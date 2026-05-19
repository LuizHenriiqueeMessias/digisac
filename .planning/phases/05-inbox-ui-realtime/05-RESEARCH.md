# Phase 5: Inbox UI + Realtime — Research

**Researched:** 2026-03-26
**Domain:** WhatsApp Web-style inbox UI, Supabase Broadcast Realtime, React state management, reverse infinite scroll
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

- **Layout:** Split 30% lista / 70% chat — padrão WhatsApp Web
- **Estado vazio:** Ilustração simples + texto "Selecione uma conversa" no painel direito
- **Mobile:** Só lista, chat abre como página separada (sem split)
- **Filtro de squad:** Dropdown no topo da lista de conversas
- **Info visível por conversa:** Nome do contato + preview da última mensagem + horário + badge de não lida
- **Ordenação:** Última mensagem recebida (mais recente primeiro)
- **Conversa com alerta SLA:** Background amarelo claro + ícone ⚠ à esquerda do nome
- **Ao fechar conversa:** Desaparece da lista (filtro padrão = conversas abertas)
- **Balões de mensagem:** Estilo WhatsApp (contato à esquerda, agente à direita) com horário embaixo
- **Nome do agente:** Em negrito acima do balão — no WhatsApp aparece como `*Nome:*` no início do texto
- **Mídia:** Imagens exibidas inline no balão, documentos como link clicável
- **Scroll infinito reverso:** Scroll para cima carrega mensagens antigas
- **Realtime:** Supabase Broadcast (VPS pusha eventos) — sem Postgres Changes (performance)
- **Nova mensagem:** Se conversa está aberta, msg aparece + auto-scroll. Se não, badge na lista
- **Busca:** Barra no topo da lista, busca por nome de contato e conteúdo de mensagem, resultados inline
- **Debounce:** 300ms na busca

### Claude's Discretion

- Componentes shadcn/ui específicos a usar
- State management approach (Zustand, React context, etc.)
- Estrutura de hooks para Realtime subscriptions
- Implementação de paginação reversa

### Deferred Ideas (OUT OF SCOPE)

- Envio de mensagens (Fase 6 — esta fase é read-only)
- Alertas SLA visuais completos (Fase 7 — esta fase só prepara o highlight visual com background amarelo + ⚠)
- Notificações push do navegador (Fase 7)
- Quick replies / respostas rápidas (v2)
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| CONV-02 | Agent sees only conversations from squads they are a member of | RLS on `conversations` table already established in Phase 1 — Supabase anon client with user JWT will enforce automatically |
| CONV-03 | Leader sees only conversations from squads they lead | Same RLS policy as CONV-02 — `squad_members` table has a `role` column distinguishing leaders; policy uses membership, not role specifically, so leader visibility is handled identically |
| CONV-04 | Admin sees all conversations across all squads | `profiles.role = 'admin'` check in RLS policy already written — admin bypasses squad filter at DB level |
| CONV-05 | Conversation has status: open or closed | `conversations.status` column exists in schema. Inbox default filter = `status = 'open'`. Query param `?status=open` in the conversations fetch |
| INBX-01 | Inbox displays conversation list + chat panel (WhatsApp Web layout) | 30/70 CSS grid split, two panels as described in decisions |
| INBX-02 | Conversation list filterable by squad | Dropdown driven by user's `squad_members` rows; `ALL` option for admin. Filter is a WHERE clause, not client-side JS |
| INBX-03 | Unread message indicator on conversations | Requires a `read_at` or `unread_count` column — NOT currently in schema. See Open Questions. |
| INBX-04 | Real-time message updates via Supabase Realtime | Broadcast channel `squad:{squad_id}` — VPS already pushes via `channel.send()` from Phase 4 |
| INBX-05 | Full conversation thread with message history | Paginated query on `messages` table ordered by `created_at ASC`, reverse-loaded (cursor-based, newest first then reverse) |
| INBX-06 | Search conversations by contact name or message content | Postgres full-text search or ILIKE on `contacts.name` + `messages.body` with JOIN |
</phase_requirements>

---

## Summary

Phase 5 delivers the core user-facing screen. The inbox is a read-only WhatsApp Web-style layout (30/70 split) with a live conversation list on the left and a message thread on the right. Real-time updates arrive via Supabase Broadcast — the VPS (Phase 4) already pushes `new_message` events to `squad:{squad_id}` channels when a webhook is processed. The inbox subscribes to those channels on the client.

The critical technical challenge is the reverse infinite scroll in the message thread: loading the most recent 50 messages first, then fetching older pages as the user scrolls toward the top. This requires careful scroll-position anchoring to prevent the viewport from jumping when older messages are prepended. The second challenge is unread count tracking, which requires a schema addition (a `conversation_reads` table or an `unread_count` denormalized column on `conversations`) because no such data exists in Phase 1 tables.

State management recommendation: Zustand for inbox state (active conversation ID, squad filter, unread map). React Query for the conversations list and message thread with cursor-based pagination. Supabase Broadcast subscriptions managed in `useEffect` hooks with cleanup on unmount.

**Primary recommendation:** Use Zustand for UI state + React Query for server state + Supabase Broadcast client subscriptions in dedicated `use*Realtime` hooks. The RLS-enforced queries handle squad visibility; the UI needs zero client-side filtering.

---

## Standard Stack

### Core (already installed from prior phases)

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Next.js App Router | 16.2.1 | Page routing, RSC for initial data fetch | Project constraint |
| @supabase/supabase-js | 2.99.x | DB queries + Realtime Broadcast subscription | Project constraint |
| @supabase/ssr | latest | Server-side client for initial data fetch | Project constraint |
| Tailwind CSS | 4.x | Layout, balão styling, responsive split | Project constraint |
| shadcn/ui | latest CLI | Dropdown, Input, Badge, ScrollArea components | Project constraint |
| Zustand | 5.0.x | Inbox client state (active conv, filter, unread map) | Already in project stack |
| @tanstack/react-query | 5.x | Conversations list + paginated message thread | Already in project stack |
| date-fns | 4.x | Timestamp formatting (HH:mm, "hoje", "ontem") | Already in project stack |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| use-debounce | 4.0.x | 300ms debounce on search input | Wrap search state update. Avoids re-importing `setTimeout` management. Tiny, zero-dependency. |

**Installation (only new dependency):**
```bash
npm install use-debounce
```

**Version verification:**
```bash
npm view use-debounce version
# Expected: 4.0.x (verified 2026-03-26)
```

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| use-debounce | Manual useEffect + setTimeout | use-debounce is typed, handles edge cases (component unmount mid-debounce), trivial to add |
| React Query cursor pagination | Manual useState page tracking | React Query's `useInfiniteQuery` handles cache invalidation and deduplication automatically |
| Zustand for inbox state | React Context | Context causes full-tree rerenders when active conversation changes; Zustand selectors are fine-grained |

---

## Architecture Patterns

### Recommended File Structure (additions to existing src/)

```
src/
├── app/
│   └── (protected)/
│       └── inbox/
│           ├── page.tsx                  # RSC: prefetch conversations, pass to client
│           └── [id]/
│               └── page.tsx              # Mobile: full-page chat view
├── components/
│   └── inbox/
│       ├── InboxLayout.tsx               # "use client" — 30/70 grid, orchestrates panels
│       ├── ConversationList.tsx          # Left panel: list + filter + search
│       ├── ConversationItem.tsx          # Single row: avatar, name, preview, badge, SLA icon
│       ├── ConversationPanel.tsx         # Right panel: empty state or MessageThread
│       ├── MessageThread.tsx             # Scrollable thread, loads pages, auto-scroll
│       ├── MessageBubble.tsx             # Single bubble: left/right, content, timestamp
│       ├── SquadFilter.tsx               # Dropdown above list
│       ├── SearchBar.tsx                 # Input with 300ms debounce
│       └── hooks/
│           ├── useConversationRealtime.ts # Broadcast subscription for conv list updates
│           ├── useMessageRealtime.ts      # Broadcast subscription for active thread
│           └── useUnreadMap.ts            # Derive + update unread state
├── lib/
│   └── inbox/
│       ├── queries.ts                    # Supabase queries: conversations, messages, search
│       └── store.ts                      # Zustand store: activeConvId, squadFilter, unreadMap
└── types/
    └── inbox.ts                          # Derived types: ConversationWithContact, MessageRow
```

### Pattern 1: Broadcast Subscription in Client Hook

**What:** A `useEffect` hook creates a Supabase Broadcast subscription on a `squad:{squad_id}` channel. When the VPS pushes a `new_message` event, the hook updates Zustand unread state and/or the React Query cache.

**When to use:** Any component that needs live updates from the VPS message pipeline.

**Important:** The VPS from Phase 4 already calls `channel.send()` with `type: 'broadcast'` after each message insert. The client only needs to subscribe and react.

```typescript
// Source: https://supabase.com/docs/guides/realtime/broadcast
// src/components/inbox/hooks/useConversationRealtime.ts
'use client'
import { useEffect } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useQueryClient } from '@tanstack/react-query'
import type { Database } from '@/types/database'

export function useConversationRealtime(squadIds: string[]) {
  const queryClient = useQueryClient()

  useEffect(() => {
    const supabase = createBrowserClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    )

    const channels = squadIds.map((squadId) =>
      supabase
        .channel(`squad:${squadId}`)
        .on('broadcast', { event: 'new_message' }, (payload) => {
          // Invalidate conversation list so React Query refetches
          queryClient.invalidateQueries({ queryKey: ['conversations'] })
          // If the active conversation is open, append message directly
          // (handled in useMessageRealtime hook)
        })
        .subscribe()
    )

    return () => {
      channels.forEach((ch) => supabase.removeChannel(ch))
    }
  }, [squadIds.join(',')])
}
```

### Pattern 2: React Query Cursor-Based Message Pagination (Reverse)

**What:** `useInfiniteQuery` fetches message pages in reverse — newest first. The first page is the most recent 50 messages. Fetching older pages (triggered by IntersectionObserver at the top of the thread) prepends to the list.

**When to use:** Message thread component. Prevents loading all messages at once.

```typescript
// Source: TanStack Query v5 docs — useInfiniteQuery
// src/lib/inbox/queries.ts
import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/database'

const PAGE_SIZE = 50

export async function fetchMessagePage({
  conversationId,
  cursor,
}: {
  conversationId: string
  cursor: string | null
}) {
  const supabase = createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )

  let query = supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })  // newest first for pagination
    .limit(PAGE_SIZE)

  if (cursor) {
    query = query.lt('created_at', cursor)
  }

  const { data, error } = await query
  if (error) throw error
  // Reverse so oldest-in-page renders first (chronological display)
  return (data ?? []).reverse()
}

// In component (useInfiniteQuery):
// getNextPageParam: (lastPage) =>
//   lastPage.length === PAGE_SIZE ? lastPage[0].created_at : undefined
// Pages are prepended, not appended
```

### Pattern 3: Scroll Anchoring for Reverse Infinite Scroll

**What:** When older messages are prepended to the thread, the scroll position must be anchored to the previously-visible bottom message, not reset to the top. Uses `scrollTop` adjustment after DOM update.

**When to use:** `MessageThread.tsx` — whenever a new page of old messages is loaded at top.

```typescript
// Scroll position preservation pattern for prepend
// In MessageThread.tsx
const scrollRef = useRef<HTMLDivElement>(null)
const prevScrollHeight = useRef<number>(0)

// Before prepending new page, capture current scroll height
prevScrollHeight.current = scrollRef.current?.scrollHeight ?? 0

// After React re-renders with prepended messages:
useLayoutEffect(() => {
  if (scrollRef.current && prevScrollHeight.current > 0) {
    const newScrollHeight = scrollRef.current.scrollHeight
    scrollRef.current.scrollTop += newScrollHeight - prevScrollHeight.current
    prevScrollHeight.current = 0
  }
}, [messages]) // runs after every new page prepend

// Auto-scroll to bottom when new message arrives for active conversation:
// Only scroll if user is already at (or near) the bottom
const isNearBottom = () => {
  const el = scrollRef.current
  if (!el) return false
  return el.scrollHeight - el.scrollTop - el.clientHeight < 100
}
```

### Pattern 4: Zustand Inbox Store

**What:** Centralized client state for the inbox. Keeps active conversation ID, current squad filter, and an unread count map (conversation_id → unread_count). No server data — that lives in React Query cache.

**Recommendation:** Use Zustand for inbox state (not React Context, to avoid full-tree rerenders when active conversation changes).

```typescript
// Source: Zustand v5 docs (create<T>()() double-call pattern)
// src/lib/inbox/store.ts
import { create } from 'zustand'

interface InboxState {
  activeConversationId: string | null
  squadFilter: string | 'ALL'
  unreadMap: Record<string, number>  // conv_id -> count
  setActiveConversation: (id: string | null) => void
  setSquadFilter: (squadId: string | 'ALL') => void
  setUnread: (convId: string, count: number) => void
  clearUnread: (convId: string) => void
}

export const useInboxStore = create<InboxState>()((set) => ({
  activeConversationId: null,
  squadFilter: 'ALL',
  unreadMap: {},
  setActiveConversation: (id) => set({ activeConversationId: id }),
  setSquadFilter: (squadId) => set({ squadFilter: squadId }),
  setUnread: (convId, count) =>
    set((s) => ({ unreadMap: { ...s.unreadMap, [convId]: count } })),
  clearUnread: (convId) =>
    set((s) => {
      const next = { ...s.unreadMap }
      delete next[convId]
      return { unreadMap: next }
    }),
}))
```

### Anti-Patterns to Avoid

- **Client-side squad filtering:** Never `conversations.filter(c => mySquadIds.includes(c.squad_id))`. RLS handles it — the query never returns unauthorized rows.
- **Module-level Supabase client in Client Components:** Initialize inside `useEffect` or use `createBrowserClient()` per component, never at module scope. Prevents session leakage.
- **Subscribing to Postgres Changes for messages:** Confirmed bottleneck with RLS (see PITFALLS.md Pitfall 7). Use Broadcast exclusively.
- **Not cleaning up Broadcast channels:** Always call `supabase.removeChannel(channel)` in `useEffect` cleanup. Channels accumulate otherwise (memory leak on long-running VPS and stale subscriptions in browser).
- **Mutating scroll position synchronously in useEffect:** Use `useLayoutEffect` for scroll anchoring — `useEffect` fires after paint and causes visible jump.
- **Fetching all messages for a conversation on open:** Always paginate from the start. A conversation with 2,000 messages will freeze the browser.

---

## Schema Gap: Unread Count Tracking

### Current State (Phase 1 schema)

The `conversations` table has `last_inbound_at` and `last_outbound_at` but no concept of "last read by agent". The `messages` table has no `read_by` or `read_at` field.

### Required for INBX-03

INBX-03 requires unread message indicators per conversation. Two implementation options:

**Option A (Recommended): Denormalized `unread_count` on `conversations`**
- Add column: `conversations.unread_count INT NOT NULL DEFAULT 0`
- VPS increments it on each inbound message insert (via UPDATE)
- Agent viewing a conversation resets it to 0 (via Route Handler or Server Action)
- Pros: one column, fast, no JOIN
- Cons: requires update logic in two places (VPS webhook + inbox UI on open)

**Option B: `conversation_reads` junction table**
- `(conversation_id, user_id, last_read_at)` — each agent tracks their own read horizon
- Unread count = count of messages after `last_read_at`
- Pros: per-agent granularity (if squad member A reads it, B's badge stays until B reads)
- Cons: extra table, extra JOIN on every conversation list query

**Decision for planner:** Option A is simpler and sufficient for v1 (squad-level inbox, not per-agent unread). Option B is needed only if per-agent unread badges are required. CONTEXT.md says "badge de não lida" per conversation — Option A is adequate.

**Migration needed in Phase 5 Wave 0:**
```sql
ALTER TABLE conversations ADD COLUMN unread_count INT NOT NULL DEFAULT 0;
```

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Debounce on search input | `useState + useEffect + setTimeout` | `useDebouncedValue` from `use-debounce` | Handles cleanup, typing, component unmount edge cases |
| Infinite scroll trigger | Scroll event listener + offset math | `IntersectionObserver` via a sentinel `<div ref>` | Native browser API, no scroll event overhead |
| Message timestamp formatting | Custom date diff logic | `date-fns` `format`, `isToday`, `isYesterday` | Edge cases around midnight, locale, etc. |
| Reverse pagination state | Custom cursor tracking | `@tanstack/react-query` `useInfiniteQuery` | Handles deduplication, loading states, error recovery |
| Channel subscription lifecycle | Custom subscribe/unsubscribe logic | Standard `useEffect` + `supabase.removeChannel()` | Well-documented pattern; hand-rolled versions miss cleanup |
| HTML-safe message body render | Sanitization logic | Plain text rendering only (no innerHTML) — messages are plain text | WhatsApp messages are plain text; no XSS surface |

**Key insight:** The inbox's complexity is in composition and state coordination, not in any individual library feature. The primitives (React Query, Zustand, Supabase) handle all the hard parts when used correctly together.

---

## Common Pitfalls

### Pitfall 1: Broadcast Event Not Received by Client

**What goes wrong:** VPS pushes `channel.send()` after message insert, but the browser receives nothing. The inbox appears frozen even though messages arrive in the database.

**Why it happens:** Three root causes: (1) The browser client subscribed to channel `squad:uuid-A` but the VPS pushed to `squad:uuid-B` (UUID mismatch, case sensitivity). (2) The Supabase Broadcast channel requires the `service_role` key on the VPS to push — if the VPS accidentally used the `anon` key, the push silently fails. (3) The browser subscription was set up before the user's JWT was valid, resulting in a rejected WebSocket connection.

**How to avoid:** In the VPS `processInboundMessage`, log the channel name used for broadcast and verify it matches the `squad_id` in the database. On the client, log the subscription status callback — it should transition to `'SUBSCRIBED'`, not `'CHANNEL_ERROR'`.

**Warning signs:** Supabase Realtime dashboard shows 0 messages on the channel. Browser console shows `CHANNEL_ERROR` status.

### Pitfall 2: Auto-Scroll Fights User Scroll

**What goes wrong:** When a new Broadcast message arrives and the user has scrolled up to read older messages, the auto-scroll forcefully returns them to the bottom, losing their position.

**Why it happens:** Unconditional `scrollRef.current.scrollTop = scrollRef.current.scrollHeight` on every new message.

**How to avoid:** Only auto-scroll if the user is already within 100px of the bottom (`isNearBottom()` check). If not near bottom, increment the unread badge in the thread header instead of scrolling.

### Pitfall 3: Search Query Scans Full Message Body Table

**What goes wrong:** `ILIKE '%term%'` on `messages.body` across hundreds of thousands of rows causes 5-30 second query times. Search feels broken.

**Why it happens:** `ILIKE '%term%'` with a leading wildcard cannot use a B-tree index.

**How to avoid:** Two options: (1) For v1, search only `contacts.name` (always fast via ILIKE on a small table) + `messages.body` with a Postgres full-text index (`tsvector` column on messages). (2) Limit search to conversations visible to the user (RLS already does this), add GIN index on `messages.body` for full-text. A GIN index for the Phase 5 migration is a Wave 0 task.

```sql
-- Add GIN index for full-text search on messages.body
ALTER TABLE messages ADD COLUMN body_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese', body)) STORED;
CREATE INDEX idx_messages_body_tsv ON messages USING GIN(body_tsv);
```

For the search query:
```sql
SELECT DISTINCT c.* FROM conversations c
JOIN contacts ct ON ct.id = c.contact_id
LEFT JOIN messages m ON m.conversation_id = c.id
WHERE ct.name ILIKE '%term%'
   OR m.body_tsv @@ to_tsquery('portuguese', 'term')
ORDER BY c.last_inbound_at DESC NULLS LAST
LIMIT 20
```

### Pitfall 4: Squad Filter Shows Squads User Doesn't Belong To

**What goes wrong:** The dropdown populates from all squads in the `squads` table. An agent sees squad names they have no access to and can select them, resulting in an empty list (RLS returns nothing) with no clear explanation.

**How to avoid:** Populate the squad filter dropdown by querying `squad_members WHERE user_id = auth.uid()` and joining `squads`. Admin role gets a separate query for all squads. Never query all squads for agent/leader dropdown.

### Pitfall 5: Message Thread Scroll Position Jumps on Page Prepend

**What goes wrong:** When the user scrolls to the top, older messages are fetched and prepended. The scroll position jumps to the very top of the expanded list instead of staying at the previously-first-visible message.

**Why it happens:** React updates the DOM and the scrollTop remains at 0 (absolute top), but the container grew upward.

**How to avoid:** Use `useLayoutEffect` (not `useEffect`) to adjust `scrollTop` immediately after DOM update, before the browser paints. Calculate delta: `newScrollHeight - prevScrollHeight` and add to current `scrollTop`. Capture `prevScrollHeight` just before the new page is added to state.

### Pitfall 6: Supabase Client Created at Module Scope in Client Component

**What goes wrong:** Session from one user leaks into another user's renders (documented in PITFALLS.md Pitfall 4).

**How to avoid:** Always call `createBrowserClient()` inside the component or hook, not at module level. The `@supabase/ssr` pattern wraps this in a `useMemo` or creates it fresh per call.

---

## Code Examples

### Conversations List Query

```typescript
// Source: Supabase JS v2 docs — select with joins
// src/lib/inbox/queries.ts
export async function fetchConversations({
  squadFilter,
  supabase,
}: {
  squadFilter: string | 'ALL'
  supabase: ReturnType<typeof createBrowserClient>
}) {
  let query = supabase
    .from('conversations')
    .select(`
      id,
      status,
      last_inbound_at,
      last_outbound_at,
      unread_count,
      squad_id,
      contact:contacts(id, name, phone),
      squad:squads(id, name),
      last_message:messages(body, created_at, direction)
    `)
    .eq('status', 'open')
    .order('last_inbound_at', { ascending: false, nullsFirst: false })
    .limit(1, { foreignTable: 'messages' })  // only last message for preview
    .order('created_at', { ascending: false, foreignTable: 'messages' })

  if (squadFilter !== 'ALL') {
    query = query.eq('squad_id', squadFilter)
  }

  const { data, error } = await query
  if (error) throw error
  return data ?? []
}
```

### SLA Highlight in ConversationItem

```typescript
// CONTEXT.md decision: yellow background + ⚠ icon
// src/components/inbox/ConversationItem.tsx
// sla_alert prop comes from join with sla_alerts (resolved_at IS NULL)
function ConversationItem({ conversation, isActive, hasSlaAlert }: Props) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-muted/50 transition-colors',
        isActive && 'bg-muted',
        hasSlaAlert && 'bg-yellow-50 dark:bg-yellow-950/20'
      )}
    >
      {hasSlaAlert && (
        <span className="text-yellow-500 shrink-0" aria-label="SLA alert">⚠</span>
      )}
      {/* ... rest of item */}
    </div>
  )
}
```

### 300ms Debounced Search

```typescript
// Source: use-debounce docs
// src/components/inbox/SearchBar.tsx
'use client'
import { useState } from 'react'
import { useDebouncedValue } from 'use-debounce'

export function SearchBar({ onSearch }: { onSearch: (term: string) => void }) {
  const [value, setValue] = useState('')
  const [debouncedValue] = useDebouncedValue(value, 300)

  // Pass debouncedValue to parent for query
  useEffect(() => { onSearch(debouncedValue) }, [debouncedValue])

  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      placeholder="Buscar conversa..."
      className="..."
    />
  )
}
```

### VPS Broadcast Push (reference — already implemented in Phase 4)

```typescript
// Phase 4 already has this pattern. Phase 5 client subscribes to this channel.
// VPS: src/services/broadcast.ts (Phase 4)
// channel name: squad:${squad_id}, event: new_message
const channel = supabase.channel(`squad:${squadId}`)
await channel.send({
  type: 'broadcast',
  event: 'new_message',
  payload: {
    conversation_id: conversationId,
    message_id: messageId,
    contact_name: contactName,
    preview: body.slice(0, 80),
  },
})
await supabase.removeChannel(channel)  // cleanup per Phase 4 decision
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Supabase Postgres Changes for Realtime | Supabase Broadcast (server-push) | 2023-2024 | Eliminates RLS bottleneck under concurrent agents — mandated in this project |
| Manual useEffect pagination | `useInfiniteQuery` from TanStack Query v5 | TQ v5 (2023) | Automatic deduplication, loading states, refetch-on-focus |
| Redux for inbox state | Zustand v5 | Zustand v5 stable (2024) | Zero boilerplate, selector-based fine-grained subscriptions |
| `pages/` Router + ISR for inbox | App Router + `force-dynamic` | Next.js 13+ stable | RSC for initial data, no ISR on auth routes |
| `getSession()` on server | `getUser()` on server | Supabase SSR (2023) | `getSession()` does not re-validate JWT — security fix |

**Deprecated/outdated:**
- `@supabase/auth-helpers-nextjs`: replaced by `@supabase/ssr` — never use on this project
- `supabase.from('messages').on('INSERT', callback)` (old v1 API): replaced by `.channel().on('postgres_changes', ...)` — but even that is replaced by Broadcast for this project

---

## Open Questions

1. **Unread count schema gap**
   - What we know: `conversations` table has no `unread_count` column. INBX-03 requires an unread badge.
   - What's unclear: Should unread be per-agent or per-conversation? CONTEXT.md says "badge de não lida" without specifying per-agent granularity.
   - Recommendation: Add `unread_count INT NOT NULL DEFAULT 0` to `conversations`. VPS increments on inbound insert. Viewing a conversation resets it via a Route Handler `PATCH /api/conversations/{id}/read`. This is per-conversation (not per-agent) but covers v1.

2. **SLA join in conversations list query**
   - What we know: `sla_alerts` table exists (Phase 1). `ConversationItem` needs to know if a conversation has an active (unresolved) alert.
   - What's unclear: Should the conversations query LEFT JOIN `sla_alerts` or should a separate query populate the SLA state?
   - Recommendation: LEFT JOIN `sla_alerts` filtered to `resolved_at IS NULL` in the conversations fetch. One query instead of N+1. Add a composite index on `(conversation_id, resolved_at)` to keep it fast.

3. **Search scope for Phase 5**
   - What we know: INBX-06 requires search by contact name AND message content.
   - What's unclear: Full-text search on `messages.body` requires a GIN index migration (Wave 0 task). Without it, ILIKE scans are too slow for production.
   - Recommendation: Wave 0 must include the `body_tsv` generated column + GIN index migration before any search feature is built.

4. **Phase 4 Broadcast payload shape**
   - What we know: Phase 4 VPS pushes events on `squad:{squad_id}` with event name `new_message`. Exact payload fields were designed in Phase 4 but not documented here.
   - Recommendation: Before implementing `useConversationRealtime`, read the Phase 4 VPS `broadcast.ts` to confirm the payload shape (`conversation_id`, `message_id`, `preview`, etc.) and type it accordingly.

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected — no jest.config, vitest.config, or test scripts in package.json |
| Config file | None — Wave 0 must create it |
| Quick run command | `npx vitest run --reporter=verbose` (after Wave 0 setup) |
| Full suite command | `npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CONV-02 | Agent query returns only their squads' conversations (RLS) | integration | Supabase local test with non-admin JWT | ❌ Wave 0 |
| CONV-03 | Leader query returns only led-squad conversations | integration | Same test suite, leader JWT fixture | ❌ Wave 0 |
| CONV-04 | Admin query returns all conversations | integration | Same test suite, admin JWT fixture | ❌ Wave 0 |
| CONV-05 | Default list shows only `status='open'` conversations | unit | `npx vitest run src/lib/inbox/queries.test.ts` | ❌ Wave 0 |
| INBX-01 | 30/70 layout renders without crash | smoke | `npx vitest run src/components/inbox/InboxLayout.test.tsx` | ❌ Wave 0 |
| INBX-02 | Squad filter passes WHERE clause (not client filter) | unit | Test `fetchConversations` with `squadFilter` param | ❌ Wave 0 |
| INBX-03 | Unread badge shows count > 0 when `unread_count > 0` | unit | `npx vitest run src/components/inbox/ConversationItem.test.tsx` | ❌ Wave 0 |
| INBX-04 | Broadcast event triggers React Query cache invalidation | unit | Mock Supabase channel, emit broadcast, assert invalidate called | ❌ Wave 0 |
| INBX-05 | Message pagination: page 1 = last 50 msgs, page 2 = next 50 older | unit | `npx vitest run src/lib/inbox/queries.test.ts` | ❌ Wave 0 |
| INBX-06 | Search by contact name returns correct conversations | unit | Mock Supabase, assert ILIKE/tsquery constructed | ❌ Wave 0 |

### Sampling Rate

- **Per task commit:** `npx vitest run src/components/inbox/ src/lib/inbox/`
- **Per wave merge:** `npx vitest run`
- **Phase gate:** Full suite green before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] `vitest.config.ts` — no test framework configured in package.json
- [ ] `package.json` test script: `"test": "vitest run"` — must be added
- [ ] `src/lib/inbox/queries.test.ts` — covers CONV-02 through CONV-05, INBX-02, INBX-05, INBX-06
- [ ] `src/components/inbox/ConversationItem.test.tsx` — covers INBX-03 (unread badge rendering)
- [ ] `src/components/inbox/InboxLayout.test.tsx` — covers INBX-01 (layout renders)
- [ ] `src/components/inbox/hooks/useConversationRealtime.test.ts` — covers INBX-04
- [ ] `supabase/migrations/YYYYMMDD_add_unread_count.sql` — adds `unread_count` column (schema gap)
- [ ] `supabase/migrations/YYYYMMDD_add_messages_fts.sql` — adds `body_tsv` generated column + GIN index
- [ ] Framework install: `npm install -D vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/jest-dom`

---

## Sources

### Primary (HIGH confidence)
- [Supabase Broadcast Docs](https://supabase.com/docs/guides/realtime/broadcast) — `.on('broadcast', { event })` subscribe pattern, server-side push via `channel.send()`, `removeChannel` cleanup
- [Supabase Realtime with Next.js](https://supabase.com/docs/guides/realtime/realtime-with-nextjs) — client subscription patterns, `createBrowserClient` usage
- [TanStack Query v5 useInfiniteQuery](https://tanstack.com/query/v5/docs/framework/react/reference/useInfiniteQuery) — cursor-based pagination, `getNextPageParam`
- [Zustand v5 docs](https://docs.pmnd.rs/zustand/getting-started/introduction) — `create<T>()()` double-call pattern for TypeScript
- `src/types/database.ts` — confirmed schema: `conversations` has `last_inbound_at`, `last_outbound_at`, `status`, `squad_id`. No `unread_count`. `messages` has `direction`, `sender_name`, `body`, `external_id`.
- `.planning/STATE.md` — confirmed: Phase 4 VPS uses Broadcast channel with `removeChannel` cleanup; channel name pattern is `squad:{squad_id}`; fire-and-forget processing

### Secondary (MEDIUM confidence)
- [use-debounce npm](https://www.npmjs.com/package/use-debounce) — `useDebouncedValue` hook, 300ms debounce pattern
- [Reverse Infinite Scroll with TanStack Virtual](https://medium.com/@rmoghariya7/reverse-infinite-scroll-in-react-using-tanstack-virtual-11a1fea24042) — scroll anchoring on prepend

### Tertiary (LOW confidence — needs validation)
- `useLayoutEffect` scroll anchoring pattern (scrollHeight delta approach) — widely used in chat UIs but exact implementation requires testing in the target component

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — all libraries from prior phases; only `use-debounce` is new (trivial addition)
- Broadcast pattern: HIGH — confirmed via official docs and Phase 4 implementation
- Schema gap (unread_count): HIGH — confirmed by reading `database.ts` directly; column does not exist
- Reverse infinite scroll anchoring: MEDIUM — pattern is well-known but `useLayoutEffect` scroll delta specifics need integration testing
- Search/FTS: MEDIUM — Postgres FTS pattern is standard; GIN index recommendation is well-documented but actual query plan should be verified with `EXPLAIN ANALYZE` on production data

**Research date:** 2026-03-26
**Valid until:** 2026-04-25 (stable stack; Supabase Broadcast API is stable)
