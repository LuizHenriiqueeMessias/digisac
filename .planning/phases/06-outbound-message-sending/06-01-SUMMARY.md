---
phase: 06-outbound-message-sending
plan: 01
subsystem: api-vps
tags: [outbound-messaging, rbac, zapi, webhook, delivery-status, broadcast]
dependency_graph:
  requires: [06-00, 05-05, 04-02]
  provides: [POST /api/conversations/[id]/messages, POST /webhook/status, processStatusUpdate]
  affects: [inbox-realtime, conversation-thread, message-status-ticks]
tech_stack:
  added: []
  patterns: [next-route-handler, server-side-prefix, fire-and-forget-vps, supabase-broadcast]
key_files:
  created:
    - src/app/api/conversations/[id]/messages/route.ts
    - vps/src/services/messageStatus.ts
    - src/app/api/conversations/[id]/messages/route.test.ts
    - vps/src/services/messageStatus.test.ts
  modified:
    - vps/src/routes/webhook.ts
    - vps/src/types/zapi.ts
decisions:
  - "Admin bypass in RBAC gate: squad_members check fails -> profiles.role === 'admin' allows send without squad membership"
  - "external_id uses zaapId (not messageId) from Z-API send-text response — matches ids[] in MessageStatusCallback"
  - "VPS /status route is separate from /message route — same Client-Token preHandler applies via plugin scope"
  - "conversations.contact join cast through unknown — Supabase returns single object for FK join but TS infers array"
metrics:
  duration: 8min
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_changed: 6
---

# Phase 06 Plan 01: Outbound Message Sending Backend Summary

**One-liner:** POST /api/conversations/[id]/messages with RBAC+admin bypass, server-side *Name:* prefix, Z-API /send-text call, and VPS MessageStatusCallback handler updating messages.status + broadcasting message_status events.

## Tasks Completed

| Task | Description | Commit |
|------|-------------|--------|
| 1 | POST /api/conversations/[id]/messages route handler | daabc4e |
| 2 | VPS delivery status webhook handler | 8969d63 |

## What Was Built

### Task 1: POST /api/conversations/[id]/messages Route Handler

`src/app/api/conversations/[id]/messages/route.ts` — Next.js Route Handler with:

1. **Input validation**: empty/missing `text` returns 400
2. **Auth**: `createClient()` + `supabase.auth.getUser()`, returns 401 if no session
3. **Conversation fetch**: selects `id, squad_id, contact:contacts(phone)`, returns 404 if not found
4. **RBAC gate**: checks `squad_members` for `(squad_id, user_id)`. If no row, checks `profiles.role === 'admin'` for bypass. Returns 403 if neither.
5. **Agent name**: fetches `profiles.full_name`, falls back to `'Agente'`
6. **Server-side prefix** (WAPI-03): constructs `` `*${agentName}:* ${text.trim()}` ``
7. **Z-API call**: POST to `/send-text` with `phone`, `message`, and `Client-Token` header. Returns 502 on failure.
8. **Message insert**: `direction: 'outbound'`, `status: 'sent'`, `external_id: zaapId` (from Z-API response)
9. **Timestamp update**: `conversations.last_outbound_at = now()` for Phase 7 SLA cron
10. **Returns 201** with the inserted message row

### Task 2: VPS Delivery Status Webhook Handler

**`vps/src/types/zapi.ts`**: Added `ZApiStatusPayload` interface with `type`, `instanceId`, `status` union, `ids[]`, `momment`, `phone`, `isGroup`.

**`vps/src/services/messageStatus.ts`**: `processStatusUpdate(payload)` function:
- `STATUS_MAP`: `SENT->sent`, `RECEIVED->delivered`, `READ->read`, `READ_BY_ME->read`, `PLAYED->read`
- For each `externalId` in `payload.ids`: finds message + squad_id via join, updates `messages.status`, broadcasts `message_status` event on `squad:{squad_id}` channel, calls `removeChannel()` to prevent accumulation.

**`vps/src/routes/webhook.ts`**: Added `POST /status` route inside `webhookRoutes` plugin (reuses Client-Token preHandler). Skips non-`MessageStatusCallback` types and group updates. Fire-and-forget: calls `processStatusUpdate(payload).catch(log)`, returns 200 immediately.

## Verification Results

```
src/app/api/conversations/[id]/messages/route.test.ts — 5/5 PASS
  ✓ returns 403 when agent is not a member of the conversation squad and is not admin
  ✓ constructs prefixed body as *AgentName:* text server-side
  ✓ inserts outbound message with direction=outbound and status=sent
  ✓ returns 201 with message row on success
  ✓ never calls Z-API when RBAC check fails

vps/src/services/messageStatus.test.ts — 4/4 PASS
  ✓ maps RECEIVED status to delivered in database
  ✓ maps READ status to read in database
  ✓ broadcasts message_status event on squad:{squad_id} channel
  ✓ skips unknown status values without error

Next.js tsc --noEmit: PASS (0 errors)
VPS tsc --noEmit: PASS (0 errors)
```

## Decisions Made

1. **Admin bypass in RBAC gate**: The existing `squad_members_insert_messages` RLS has no admin bypass — if an admin is not a squad member, the anon-client insert would fail. The Route Handler checks `profiles.role === 'admin'` after a failed squad membership check and allows the send to proceed. This matches the existing admin-sees-all-conversations pattern.

2. **`zaapId` as `external_id`**: Z-API `/send-text` returns `zaapId` and `messageId`. The `MessageStatusCallback` `ids[]` array contains `zaapId` values (confirmed by Z-API documentation examples). Using `zaapId` as `external_id` enables status webhook matching.

3. **Separate `/status` VPS route**: Rather than discriminating `payload.type` inside the existing `/message` route, a separate `POST /webhook/status` route is added. Both routes share the same Client-Token preHandler via plugin scope. This separation makes each handler's intent clear and avoids logic branching inside `/message`.

4. **Supabase FK join type cast**: The Supabase TypeScript types infer `contact:contacts(phone)` as `{ phone: string }[]` (array) in some situations due to generic inference, but Supabase actually returns a single object for a non-nullable FK. Cast through `unknown` to resolve the TypeScript error without runtime impact.

## Deviations from Plan

None — plan executed exactly as written. The admin bypass logic was specified in the plan's Step 4 (admin bypass check after failed membership query) and implemented as described.

## Success Criteria Verification

- [x] POST /api/conversations/[id]/messages enforces RBAC (squad member OR admin)
- [x] Server-side `*Name:*` prefix applied before Z-API call and stored in DB
- [x] Z-API /send-text called with `phone` and `message` fields, `Client-Token` header
- [x] Outbound message inserted with `direction='outbound'`, `status='sent'`, `external_id=zaapId`
- [x] `conversations.last_outbound_at` updated on every successful send
- [x] VPS `POST /webhook/status` processes `MessageStatusCallback`, updates `messages.status`
- [x] VPS broadcasts `message_status` event on `squad:{squad_id}` channel after status update
- [x] Both Next.js app and VPS compile without TypeScript errors
- [x] All Wave 0 test stubs updated and GREEN (9/9 tests)

## Self-Check: PASSED

All created files exist on disk. Both task commits (daabc4e, 8969d63) verified in git log.
