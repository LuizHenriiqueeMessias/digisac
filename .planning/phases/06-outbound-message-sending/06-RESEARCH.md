# Phase 6: Outbound Message Sending - Research

**Researched:** 2026-03-26
**Domain:** Z-API REST send-text, Next.js App Router Route Handlers, React useOptimistic, Supabase Broadcast, delivery-status webhook
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| WAPI-02 | Send WhatsApp messages via Z-API REST API | `POST /send-text` endpoint with `phone` + `message` fields; response gives `messageId` (Z-API internal) + `zaapId` (WhatsApp ID); call from a Next.js Route Handler that validates the agent's squad membership before forwarding to Z-API |
| WAPI-03 | Outgoing messages prefixed with agent name (e.g., *Eduardo:* message) | Prefix constructed server-side in the Route Handler before the Z-API call: `body = \`*${agentName}:* ${rawText}\``; stored in `messages.body` already prefixed; client never modifies the text |
</phase_requirements>

---

## Summary

Phase 6 adds a single user action: an agent types a message and sends it. The implementation spans three layers. First, a Next.js Route Handler (`POST /api/conversations/[id]/messages`) validates that the calling agent is a member of the conversation's squad (RBAC gate), constructs the prefixed message body server-side (`*Name:* text`), calls Z-API's `/send-text` endpoint, and inserts the outbound message row into Supabase. Second, the client uses React's `useOptimistic` hook so the message appears in the thread instantly without waiting for the round-trip. Third, Z-API posts delivery status updates (`SENT / RECEIVED / READ`) back to the VPS webhook receiver, which updates `messages.status` and broadcasts a `message_status` event so the inbox thread shows real delivery ticks.

The architecture fits cleanly into what already exists. The VPS already has a Fastify webhook server (Phase 4) — delivery status events arrive there as a new webhook event type and need only a new handler. The Next.js app already has Supabase client utilities and RLS policies — the Route Handler uses the session-aware server client to enforce squad membership. The inbox thread (Phase 5) already subscribes to Supabase Broadcast on `squad:{squad_id}` — a second event type `message_status` on the same channel communicates delivery tick updates.

**Primary recommendation:** Next.js Route Handler (not Server Action) for the send operation — Route Handlers give direct HTTP control needed for RBAC 403 responses and Z-API error forwarding. `useOptimistic` on the client for instant feedback. VPS webhook receives status updates and broadcasts them.

---

## Standard Stack

### Core (all already installed from prior phases)

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Next.js App Router | 16.2.1 | Route Handler for send-message endpoint | Project constraint — all API surface is Next.js |
| @supabase/supabase-js | 2.99.x | Insert outbound message row + Broadcast push from VPS | Project constraint |
| @supabase/ssr | latest | Session-aware server client in Route Handler | Project constraint — used in Phase 2 for auth |
| React `useOptimistic` | React 19 (bundled) | Instant message appearance before server confirms | Built into React; no extra install |
| Fastify (VPS) | 5.8.4 | New delivery-status webhook handler on existing VPS | Already installed in vps/ |

### No New Dependencies

All required libraries are already installed in the project. Phase 6 adds code, not packages.

**Verification:**
```bash
npm view @supabase/supabase-js version   # should be 2.99.x or 2.100.x
npm view @supabase/ssr version           # confirm present
```

---

## Architecture Patterns

### Recommended File Structure (additions to existing src/ and vps/)

```
src/
├── app/
│   └── api/
│       └── conversations/
│           └── [id]/
│               └── messages/
│                   └── route.ts          # POST — send outbound message
├── components/
│   └── inbox/
│       ├── MessageComposer.tsx           # "use client" — textarea + send button
│       └── hooks/
│           └── useMessageStatus.ts       # Broadcast subscription for status ticks

vps/
└── src/
    ├── routes/
    │   └── webhook.ts                    # Add: handle MessageStatusCallback type
    └── services/
        └── messageStatus.ts             # processStatusUpdate: update messages.status + broadcast
```

### Pattern 1: Route Handler with RBAC Gate (WAPI-02 + squad enforcement)

**What:** A `POST /api/conversations/[id]/messages` route handler that:
1. Reads the agent's session with `createServerClient` from `@supabase/ssr`
2. Fetches `conversations.squad_id` for the given conversation id
3. Checks that `squad_members` contains a row for `(squad_id, user_id)` — returns 403 if not
4. Constructs the prefixed body: `` `*${profile.full_name}:* ${text}` ``
5. Calls Z-API `/send-text` with the prefixed body
6. Inserts an outbound message row into `messages` with `direction: 'outbound'`, `external_id: zaapId` (from Z-API response), `status: 'sent'`
7. Updates `conversations.last_outbound_at`
8. Returns `201` with the new message row

**When to use:** This is the only outbound message endpoint in Phase 6.

```typescript
// Source: https://nextjs.org/docs/app/getting-started/route-handlers
// src/app/api/conversations/[id]/messages/route.ts
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import type { Database } from '@/types/database'

const ZAPI_BASE = `https://api.z-api.io/instances/${process.env.ZAPI_INSTANCE_ID}/token/${process.env.ZAPI_TOKEN}`

export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/conversations/[id]/messages'>
) {
  const { id: conversationId } = await ctx.params
  const { text } = await request.json() as { text: string }

  const cookieStore = await cookies()
  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } }
  )

  // Get current user
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Fetch conversation + squad_id
  const { data: conversation, error: convError } = await supabase
    .from('conversations')
    .select('id, squad_id, contact:contacts(phone)')
    .eq('id', conversationId)
    .single()
  if (convError || !conversation) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // RBAC: verify agent is member of this conversation's squad
  const { data: membership } = await supabase
    .from('squad_members')
    .select('id')
    .eq('squad_id', conversation.squad_id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Get agent display name for prefix
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('user_id', user.id)
    .single()
  const agentName = profile?.full_name ?? 'Agent'

  // Construct prefixed message body (WAPI-03) — server-side only
  const prefixedBody = `*${agentName}:* ${text.trim()}`

  // Call Z-API send-text
  const zapiRes = await fetch(`${ZAPI_BASE}/send-text`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Client-Token': process.env.ZAPI_CLIENT_TOKEN!,
    },
    body: JSON.stringify({ phone: conversation.contact.phone, message: prefixedBody }),
  })
  if (!zapiRes.ok) {
    const err = await zapiRes.text()
    return NextResponse.json({ error: `Z-API error: ${err}` }, { status: 502 })
  }
  const { zaapId, messageId: zapiMessageId } = await zapiRes.json() as { zaapId: string; messageId: string }

  // Insert outbound message row
  const { data: message, error: msgError } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      external_id: zaapId,        // Z-API's zaapId is the stable WhatsApp messageId for status updates
      direction: 'outbound',
      body: prefixedBody,
      sender_name: agentName,
      status: 'sent',
    })
    .select()
    .single()
  if (msgError) return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })

  // Update conversation.last_outbound_at (for SLA cron in Phase 7)
  await supabase
    .from('conversations')
    .update({ last_outbound_at: new Date().toISOString() })
    .eq('id', conversationId)

  return NextResponse.json(message, { status: 201 })
}
```

**Key note on zaapId vs messageId:** Z-API's `/send-text` response returns two IDs: `zaapId` (internal Z-API identifier) and `messageId` (WhatsApp-level ID). The delivery status webhook (`MessageStatusCallback`) uses the same ID format in its `ids` array. Testing required to confirm which — use `zaapId` as `external_id` because it appears in both send response and status callbacks based on documentation. Flag for hands-on verification.

### Pattern 2: Optimistic UI with useOptimistic (success criterion 1)

**What:** The `MessageComposer` client component uses `useOptimistic` to append a pending message to the thread immediately on submit, then fires the fetch to the Route Handler. If the server returns an error, the optimistic state is discarded (React's automatic rollback when the Action settles).

**When to use:** The message composer component only.

```typescript
// Source: https://react.dev/reference/react/useOptimistic
// src/components/inbox/MessageComposer.tsx
'use client'
import { useOptimistic, useRef, startTransition } from 'react'
import type { Database } from '@/types/database'

type MessageRow = Database['public']['Tables']['messages']['Row']

interface Props {
  conversationId: string
  messages: MessageRow[]
  onMessageSent: (msg: MessageRow) => void
}

export function MessageComposer({ conversationId, messages, onMessageSent }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)

  const [optimisticMessages, addOptimistic] = useOptimistic(
    messages,
    (current: MessageRow[], newMsg: MessageRow) => [...current, newMsg]
  )

  async function handleSend(formData: FormData) {
    const text = (formData.get('message') as string).trim()
    if (!text) return

    // Temporary optimistic row (no real id yet)
    const optimisticMsg: MessageRow = {
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      external_id: null,
      direction: 'outbound',
      body: text,           // raw text optimistically — server will apply prefix
      sender_name: null,
      status: 'sent',
      created_at: new Date().toISOString(),
    }

    startTransition(async () => {
      addOptimistic(optimisticMsg)

      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })

      if (res.ok) {
        const confirmed = await res.json() as MessageRow
        onMessageSent(confirmed)  // parent replaces optimistic with real row
      }
      // On error: optimistic state auto-reverts when transition completes
    })

    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <form action={handleSend} className="flex gap-2 p-3 border-t">
      <input ref={inputRef} name="message" className="flex-1 rounded border px-3 py-2" placeholder="Digite uma mensagem..." />
      <button type="submit" className="px-4 py-2 bg-green-600 text-white rounded">Enviar</button>
    </form>
  )
}
```

**Note on the optimistic body:** The optimistic bubble shows `text` (unprefixed). The confirmed row (from server) shows `*Name:* text`. This 1-2 second visual difference is acceptable; the alternative is passing agent name to the client which couples the component to auth state. The Phase 5 research established `sender_name` is displayed bold above the bubble — the thread will rerender with the server row as soon as the response arrives.

### Pattern 3: Delivery Status Webhook on VPS (success criterion 3)

**What:** Z-API posts `MessageStatusCallback` events to the same VPS webhook URL (or a separate configured URL). The VPS handler looks up the message by `external_id` (from `ids[0]`), maps Z-API status to the DB enum (`SENT→sent`, `RECEIVED→delivered`, `READ→read`), updates `messages.status`, then broadcasts a `message_status` event on `squad:{squad_id}` so the inbox reflects delivery ticks.

**When to use:** New handler inside `vps/src/routes/webhook.ts` (or a separate route) that discriminates on `payload.type === 'MessageStatusCallback'`.

```typescript
// Source: Z-API docs https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes
// vps/src/services/messageStatus.ts

import { supabaseAdmin } from '../lib/supabase.js'

const STATUS_MAP: Record<string, string> = {
  SENT: 'sent',
  RECEIVED: 'delivered',
  READ: 'read',
  READ_BY_ME: 'read',
  PLAYED: 'read',
}

export interface ZApiStatusPayload {
  type: 'MessageStatusCallback'
  instanceId: string
  status: 'SENT' | 'RECEIVED' | 'READ' | 'READ_BY_ME' | 'PLAYED'
  ids: string[]
  momment: number
  phone: string
  isGroup?: boolean
}

export async function processStatusUpdate(payload: ZApiStatusPayload): Promise<void> {
  const dbStatus = STATUS_MAP[payload.status]
  if (!dbStatus) return  // unknown status — skip

  for (const externalId of payload.ids) {
    // Find the message and its conversation's squad_id in one query
    const { data: msg } = await supabaseAdmin
      .from('messages')
      .select('id, conversation_id, conversations(squad_id)')
      .eq('external_id', externalId)
      .maybeSingle()

    if (!msg) continue  // status for a message not in our DB (e.g. sent from phone directly)

    // Update message status
    await supabaseAdmin
      .from('messages')
      .update({ status: dbStatus })
      .eq('id', msg.id)

    // Broadcast status change so inbox updates ticks in real time
    const squadId = (msg.conversations as { squad_id: string }).squad_id
    const channel = supabaseAdmin.channel(`squad:${squadId}`)
    await channel.send({
      type: 'broadcast',
      event: 'message_status',
      payload: { message_id: msg.id, status: dbStatus },
    })
    await supabaseAdmin.removeChannel(channel)
  }
}
```

**Wire into webhook.ts:**
```typescript
// In the preHandler or route discriminator:
if (payload.type === 'MessageStatusCallback') {
  processStatusUpdate(payload).catch((err) =>
    fastify.log.error({ err }, 'processStatusUpdate failed')
  )
  return reply.code(200).send({ ok: true })
}
```

### Pattern 4: Client-Side Status Tick Subscription

**What:** The inbox thread (Phase 5) already subscribes to `squad:{squad_id}` Broadcast. Phase 6 adds handling for `message_status` events to update delivery icons.

```typescript
// Extend the existing useMessageRealtime hook (Phase 5) or add a new hook
// src/components/inbox/hooks/useMessageStatus.ts
'use client'
import { useEffect } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useQueryClient } from '@tanstack/react-query'

export function useMessageStatusRealtime(squadId: string, conversationId: string) {
  const queryClient = useQueryClient()

  useEffect(() => {
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    )

    const channel = supabase
      .channel(`squad:${squadId}`)
      .on('broadcast', { event: 'message_status' }, ({ payload }) => {
        // Patch the message in React Query cache — no full refetch needed
        queryClient.setQueryData(
          ['messages', conversationId],
          (old: MessageRow[] | undefined) =>
            old?.map((m) =>
              m.id === payload.message_id ? { ...m, status: payload.status } : m
            )
        )
      })
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [squadId, conversationId])
}
```

### Anti-Patterns to Avoid

- **Applying the name prefix on the client:** The prefix is a business rule — always applied server-side. If the client applied it, a technically savvy user could inspect/modify the network request and send without a prefix or with a fake name. The Route Handler must always recompute `*${agentName}:* ${text}` using the server-side session.
- **Using `external_id = messageId` (not zaapId) from Z-API response:** The delivery status webhook's `ids` array contains the same ID that appears in the send response. Based on Z-API docs, this appears to be `zaapId` — use it as `external_id`. Verify with a live test during implementation.
- **Awaiting Z-API call before returning to client:** Z-API calls can take 1-3 seconds. Return the response only after inserting the message row (so the client gets a real `id`), but do not add artificial delays.
- **Sending the raw body to WhatsApp and storing the prefixed body separately:** Store only the prefixed body. The WhatsApp message and the DB row must match exactly.
- **Forgetting `last_outbound_at`:** The SLA cron (Phase 7) reads this to determine if a conversation has been answered. Missing it means the Phase 7 SLA logic silently fails. Always update on every outbound message.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Session reading in Route Handler | Manual JWT parsing | `createServerClient` from `@supabase/ssr` | Handles cookie rotation, refresh, and token validation automatically |
| Optimistic UI rollback | Manual error state + list mutation | `useOptimistic` (React built-in) | React automatically reverts the optimistic state when the transition settles with an error; manual rollback is error-prone |
| HTTP fetch to Z-API | Custom retry/timeout wrapper | Native `fetch` with checked `response.ok` | Z-API is synchronous for send (returns immediately); no retry needed in Phase 6 — delivery failures become status=failed rows |
| Status map (Z-API → DB enum) | Conditional chains | Single `STATUS_MAP` object | Exhaustive map is easier to extend; conditional chains miss new status values silently |

**Key insight:** RBAC enforcement in the API layer (not UI) is the security-critical part of this phase. The RLS policy `squad_members_insert_messages` already prevents inserting a message into an inaccessible conversation via the Supabase client — but the Route Handler must also block the Z-API call (which bypasses RLS entirely on the VPS). Both layers must enforce membership.

---

## Common Pitfalls

### Pitfall 1: RLS Bypassed by Z-API Call
**What goes wrong:** The agent is correctly blocked from inserting the message row by RLS (`squad_members_insert_messages`), but the Route Handler calls Z-API with `service_role` or before checking membership — the WhatsApp message is already delivered even though the DB insert fails.
**Why it happens:** The Z-API call and the DB insert are independent; ordering matters.
**How to avoid:** Always perform the RBAC check and get the conversation's contact phone number **before** calling Z-API. If RBAC fails (403), Z-API is never called.
**Warning signs:** Test with an agent who is not in the squad — they should get 403, not 200.

### Pitfall 2: zaapId vs messageId Confusion
**What goes wrong:** Using `messageId` (from `/send-text` response) as `external_id`, but Z-API's `MessageStatusCallback` sends a different ID in `ids[]` — status updates never match stored messages.
**Why it happens:** Z-API returns two IDs (`zaapId` and `messageId`) in send responses; documentation is ambiguous about which one appears in status callbacks.
**How to avoid:** During Phase 6 implementation smoke test: send a message, capture the live Z-API status webhook payload, compare `ids[0]` against the stored `external_id`. If they don't match, swap to the other ID.
**Warning signs:** `messages.status` stays as `'sent'` forever after real delivery.

### Pitfall 3: Optimistic Message Not Replaced by Real Row
**What goes wrong:** The optimistic message (with `crypto.randomUUID()` as id) stays visible even after the server confirms, resulting in duplicate bubbles — one optimistic, one real.
**Why it happens:** `useOptimistic` auto-reverts optimistic state when the transition completes, but if the parent's message list (the `value` passed to `useOptimistic`) still doesn't include the new row, the optimistic bubble stays.
**How to avoid:** After the fetch resolves with 201, call `onMessageSent(confirmedRow)` which must trigger a React Query cache update or state update that causes the `messages` prop to include the new row. The `useOptimistic` reducer then recalculates with the real list — the optimistic row disappears because the real row is now present.
**Warning signs:** Double messages after sending.

### Pitfall 4: Missing last_outbound_at Update
**What goes wrong:** Phase 7 SLA cron queries `conversations.last_outbound_at` to determine unanswered conversations. If this column is never updated, every conversation looks unanswered even after the agent replies.
**Why it happens:** It's easy to focus on the message insert and forget the conversation update.
**How to avoid:** Update `conversations.last_outbound_at = now()` in the same Route Handler, after the successful message insert.
**Warning signs:** Phase 7 SLA alerts firing immediately after agent replies.

### Pitfall 5: Delivery Status Webhook Not Registered in Z-API
**What goes wrong:** The VPS handler for `MessageStatusCallback` works in tests (manual payload), but never fires in production because the "Message status" webhook URL was not configured in the Z-API admin panel.
**Why it happens:** Z-API allows separate URL configuration per webhook event type. The receive webhook was configured in Phase 4, but the status webhook may point to a different URL or may not be configured.
**How to avoid:** During Phase 6 user setup, explicitly configure the "Message status" webhook URL in the Z-API admin panel to point to the same VPS endpoint (or a dedicated route).
**Warning signs:** Status always stays `'sent'`, never progresses to `'delivered'` or `'read'`.

---

## Code Examples

### Z-API send-text API call

```typescript
// Source: https://developer.z-api.io/en/message/send-message-text
const res = await fetch(
  `https://api.z-api.io/instances/${ZAPI_INSTANCE_ID}/token/${ZAPI_TOKEN}/send-text`,
  {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Client-Token': ZAPI_CLIENT_TOKEN,
    },
    body: JSON.stringify({
      phone: '5544999999999',     // full number with country code, digits only
      message: '*Eduardo:* Olá, como posso ajudar?',
    }),
  }
)
// Response 200:
// { "zaapId": "3999984263738042930CD6ECDE9VDWSA", "messageId": "D241XXXX732339502B68" }
```

### Z-API message status webhook payload

```typescript
// Source: https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes
// Z-API POSTs this to your webhook URL when delivery status changes:
{
  "instanceId": "instance.id",
  "type": "MessageStatusCallback",
  "status": "READ",          // SENT | RECEIVED | READ | READ_BY_ME | PLAYED
  "ids": ["3999984263738042930CD6ECDE9VDWSA"],   // matches zaapId from send response
  "momment": 1632234645000,
  "phone": "5544999999999",
  "isGroup": false
}
```

### WhatsApp bold-italic prefix format

```typescript
// Source: WhatsApp text formatting + WAPI-03 requirement
// *text* = bold in WhatsApp
const prefixedBody = `*${agentName}:* ${rawText}`
// Renders in WhatsApp as:  **Eduardo:** mensagem aqui
// Stored in messages.body verbatim (including asterisks)
```

### RLS: squad membership check query

```typescript
// Used in Route Handler to verify agent is in conversation's squad
// Works with anon client + JWT session (RLS enforces user_id = auth.uid())
const { data: membership } = await supabase
  .from('squad_members')
  .select('id')
  .eq('squad_id', conversationSquadId)
  .eq('user_id', userId)
  .maybeSingle()

if (!membership) {
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
}
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Pages Router API routes | App Router Route Handlers | Next.js 13+ | Route Handlers use Web standard `Request`/`Response` — no `req.body` parsing needed |
| `useReducer` + manual optimistic | `useOptimistic` hook | React 19 (stable) | Built-in support for concurrent-mode-safe optimistic UI; no manual rollback |
| Server Actions for mutations | Route Handlers for external API calls | Ongoing | Server Actions are best for DB-only mutations; Route Handlers are better when you need HTTP response codes (403, 502) for error forwarding |

**Note on Server Actions vs Route Handlers:** This phase uses a Route Handler (not Server Action) because the send operation involves calling an external API (Z-API) and needs to return structured HTTP errors (403 Forbidden, 502 Z-API failure) that `useOptimistic` rollback depends on. Server Actions work better for pure DB mutations without external calls.

---

## Open Questions

1. **zaapId vs messageId in status callbacks**
   - What we know: `/send-text` returns both `zaapId` and `messageId`; `MessageStatusCallback` has `ids[]`
   - What's unclear: Which of the two send-response IDs appears in `ids[]`? Z-API docs show `zaapId` in examples but don't explicitly state this mapping
   - Recommendation: Use `zaapId` as `external_id` for outbound messages; verify with a live end-to-end test during smoke testing (send a message → capture the live status webhook payload → compare `ids[0]` with stored `external_id`)

2. **Separate webhook URL for MessageStatusCallback**
   - What we know: Z-API admin panel allows configuring different URLs per event type
   - What's unclear: Whether the current VPS webhook route accepts all event types at one URL or needs a separate route
   - Recommendation: Route all webhook events to the same URL (`/webhook/message`), discriminate by `payload.type` in the handler. Add `MessageStatusCallback` as a new branch.

3. **Admins who are not squad members sending messages**
   - What we know: Admins have `profiles.role = 'admin'` and can see all conversations; but `squad_members_insert_messages` RLS requires `conversation_id IN (squad's messages)` — an admin without squad membership cannot insert via anon client
   - What's unclear: Should admins be able to send to any conversation regardless of squad membership?
   - Recommendation: Verify whether the existing RLS `admins_see_all_conversations` SELECT policy has a corresponding INSERT bypass for admins. If not, the Route Handler needs an admin role bypass: after RBAC check fails, check `profile.role === 'admin'` and allow. This is Phase 6's design decision — document in PLAN.md.

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected — Next.js app has no test setup yet |
| Config file | None — Wave 0 must add jest or vitest |
| Quick run command | `npx vitest run --reporter=verbose` (after Wave 0 setup) |
| Full suite command | `npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| WAPI-02 | Route Handler returns 403 for non-member agent | unit | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ Wave 0 |
| WAPI-02 | Route Handler calls Z-API with correct phone + body | unit (mock fetch) | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ Wave 0 |
| WAPI-02 | Outbound message inserted with direction='outbound' | unit (mock fetch) | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ Wave 0 |
| WAPI-03 | Body stored starts with `*AgentName:*` | unit | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ Wave 0 |
| WAPI-02 | processStatusUpdate maps RECEIVED→delivered, READ→read | unit (VPS) | `cd vps && npx tsx --eval "import './src/services/messageStatus.js'"` | ❌ Wave 0 |

### Sampling Rate

- **Per task commit:** `vitest run --reporter=dot` (quick check)
- **Per wave merge:** `vitest run` (full suite)
- **Phase gate:** Full suite green before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] `src/app/api/conversations/[id]/messages/route.test.ts` — covers WAPI-02, WAPI-03
- [ ] `vps/src/services/messageStatus.test.ts` — covers status mapping logic
- [ ] Framework install: `npm install -D vitest @vitejs/plugin-react` (if not present from Phase 5)

---

## Sources

### Primary (HIGH confidence)
- `https://developer.z-api.io/en/message/send-message-text` — send-text endpoint URL, request body, response fields (zaapId + messageId)
- `https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes` — MessageStatusCallback payload, status values, ids array
- `https://nextjs.org/docs/app/getting-started/route-handlers` — Route Handler conventions, POST handler, NextRequest/NextResponse (v16.2.1 docs, 2026-03-25)
- `https://react.dev/reference/react/useOptimistic` — useOptimistic API signature, reducer pattern, message send example
- `supabase/migrations/20260325000002_create_rls_policies.sql` — existing RLS policies for messages INSERT + conversations UPDATE (project source)
- `supabase/migrations/20260325000001_create_tables.sql` — messages.status CHECK ('sent','delivered','read','failed'), last_outbound_at column (project source)
- `vps/src/services/message.ts` — existing broadcast pattern using supabaseAdmin.channel + removeChannel (project source)

### Secondary (MEDIUM confidence)
- `https://developer.z-api.io/en/webhooks/introduction` — webhook event categories and configuration approach
- Phase 4 RESEARCH.md — Z-API authentication, VPS Fastify patterns, Broadcast push from VPS
- Phase 5 RESEARCH.md — Supabase Broadcast subscription patterns, React Query cache invalidation, useConversationRealtime hook shape

### Tertiary (LOW confidence — needs hands-on verification)
- zaapId vs messageId mapping in status callbacks: inferred from Z-API docs examples; not explicitly documented as one-to-one

---

## Metadata

**Confidence breakdown:**
- Z-API send-text API: HIGH — verified from official docs
- Z-API status webhook payload: HIGH — verified from official docs
- Next.js Route Handler pattern: HIGH — verified from official docs (v16.2.1)
- useOptimistic pattern: HIGH — verified from react.dev
- zaapId vs messageId in status callbacks: LOW — inferred, needs live verification
- RBAC enforcement pattern: HIGH — derived directly from existing RLS policies in project

**Research date:** 2026-03-26
**Valid until:** 2026-04-25 (stable stack; Z-API endpoints may change — re-verify send-text URL before implementation if > 30 days)
