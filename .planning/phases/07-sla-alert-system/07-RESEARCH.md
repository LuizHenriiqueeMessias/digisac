# Phase 7: SLA Alert System - Research

**Researched:** 2026-03-26
**Domain:** Business-hours elapsed time calculation, node-cron SLA detection, browser Web Push API, Supabase Realtime broadcast for alert propagation
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| SLA-01 | Alert triggered when conversation has no agent response for 1h of business time | VPS node-cron job queries open conversations where `last_inbound_at > last_outbound_at` (or `last_outbound_at IS NULL`) and elapsed business minutes >= 60; inserts row into `sla_alerts` |
| SLA-02 | Business hours: Mon-Fri 9:00-12:00 and 13:30-18:00 (BRT) | `date-fns-tz` converts UTC timestamps to `America/Sao_Paulo` wall-clock time; business hour slots hard-coded in SLA service; Brazil abolished DST in 2019 — UTC-3 is fixed |
| SLA-03 | SLA timer pauses outside business hours and during lunch | Custom `calcBusinessMinutes(from, to)` function accumulates only minutes that fall within Mon-Fri 9:00-12:00 and 13:30-18:00; pre-built library not available for this exact schedule |
| SLA-04 | Conversations with active SLA alert highlighted in inbox | Inbox client already subscribes to `squad:{id}` Broadcast channel (Phase 5); VPS broadcasts `sla_triggered` event on same channel after inserting `sla_alerts` row; React state adds yellow highlight |
| SLA-05 | Browser push notification when SLA alert triggers | `web-push` 3.6.7 on VPS reads `push_subscriptions` table from Supabase, sends Web Push to all squad members' stored subscriptions; service worker at `public/sw.js` shows notification |
</phase_requirements>

---

## Summary

Phase 7 adds two independent subsystems on top of the VPS and the inbox: a **cron-based SLA detector** (runs every minute on the VPS, finds conversations overdue by 60 business minutes, writes to `sla_alerts`, broadcasts `sla_triggered`) and a **browser push notification pathway** (agent browsers register a service worker and store a `PushSubscription` object in Supabase; VPS uses `web-push` to deliver a push when the SLA fires). These two subsystems are loosely coupled — the cron is the single source of truth; the broadcast and push are delivery mechanisms.

The hardest technical problem is the business-hours elapsed calculation. Brazil abolished DST in 2019, so `America/Sao_Paulo` is permanently UTC-3 — no DST ambiguity. The business schedule has two daily windows (9:00-12:00 and 13:30-18:00, Mon-Fri). No library pre-packages exactly this schedule. The correct approach is a purpose-built `calcBusinessMinutes(fromUtc, toUtc)` function using `date-fns-tz` to project timestamps into São Paulo wall-clock time, then iterate minute-by-minute (or window-by-window) within the schedule. This function is pure and unit-testable.

The push notification subsystem requires a new `push_subscriptions` Supabase table, a client-side service worker at `public/sw.js`, and two Next.js server actions (subscribe/unsubscribe). The VPS SLA cron calls the `web-push` library after inserting the alert to fan out notifications to all squad members with active subscriptions.

**Primary recommendation:** Build the SLA cron + business-hours calculator as one VPS service; build push subscription management as a Next.js feature; wire them together through the `push_subscriptions` table and the `web-push` fan-out in the cron's alert handler.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `node-cron` | 4.2.1 (already installed) | Runs SLA detector every minute on VPS | Already in VPS dependencies; battle-tested cron syntax |
| `date-fns-tz` | 3.2.0 | Convert UTC → `America/Sao_Paulo` wall-clock time | Most widely used IANA timezone lib for date-fns; standalone package for date-fns v3 users; `@date-fns/tz` is v4-only |
| `web-push` | 3.6.7 | Sign and deliver Web Push messages from VPS to browser push services | The reference Node.js implementation of RFC 8292 (VAPID); no viable alternative |
| `date-fns` | 4.1.0 (to verify if already installed) | `getDay`, `getHours`, `getMinutes` on wall-clock Date objects | Utility functions for business-hours logic; already a transitive dep |

### Supporting (Next.js frontend)

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| Browser Push API | Native | `PushManager.subscribe()`, service worker registration | Built into all modern browsers (Chrome, Firefox, Edge, Safari 16.4+) |
| `public/sw.js` | — | Service worker that handles `push` events | Must be in `/public` root so it's served at `/sw.js` origin-scope |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Custom `calcBusinessMinutes` | `businessHours` npm packages | No published package matches exactly 9-12 + 13:30-18 Mon-Fri BRT; custom function is ~40 lines and fully testable |
| `date-fns-tz` | `luxon` | Luxon has built-in timezone support but adds 60KB; project already uses date-fns pattern |
| Browser Web Push | OneSignal / Firebase FCM | External service adds vendor lock-in and cost; `web-push` is self-hosted and sufficient for internal tool |
| VPS push sender | Next.js API route push sender | VPS already has Supabase service_role access and runs the cron; consolidating sender there avoids a second round-trip |

### Installation

```bash
# VPS (in /vps directory)
cd vps && npm install date-fns-tz web-push && npm install -D @types/web-push

# Next.js (root — no new packages needed; browser APIs are native)
```

**Version verification (confirmed 2026-03-26):**
- `web-push`: 3.6.7 (npm view web-push version)
- `date-fns-tz`: 3.2.0 (npm view date-fns-tz version) — latest tag
- `date-fns`: 4.1.0 (npm view date-fns version)

---

## Architecture Patterns

### Recommended Project Structure

```
vps/src/
├── cron/
│   ├── healthCheck.ts       # existing
│   └── slaChecker.ts        # NEW: runs every minute
├── services/
│   ├── message.ts           # existing
│   ├── sla.ts               # NEW: calcBusinessMinutes + checkSlaAlerts
│   └── pushNotification.ts  # NEW: web-push fan-out logic
└── types/
    └── database.ts          # already has sla_alerts table type

src/ (Next.js)
├── app/
│   └── (protected)/
│       └── inbox/           # Phase 5 — add sla_triggered handler
├── actions/
│   └── push.ts              # NEW: subscribe/unsubscribe server actions
└── components/
    └── inbox/
        └── PushSubscriber.tsx  # NEW: client component that registers SW + requests permission

public/
└── sw.js                    # NEW: service worker for push events

supabase/migrations/
└── YYYYMMDDXXXXXX_push_subscriptions.sql  # NEW: push_subscriptions table
```

### Pattern 1: Business Hours Elapsed Calculator

**What:** Pure function that counts minutes between two UTC timestamps where wall-clock time in `America/Sao_Paulo` falls within the business schedule.

**When to use:** In the SLA cron service, to determine how much "business time" has elapsed since `last_inbound_at`.

**Algorithm:**
1. Convert `fromUtc` to São Paulo wall-clock time using `toZonedTime` from `date-fns-tz`
2. Walk forward minute-by-minute (or interval-by-interval) from `from` to `to`
3. For each minute, check: is `dayOfWeek` in [1-5] (Mon-Fri) AND `hour:minute` falls within 9:00-12:00 or 13:30-18:00?
4. Count qualifying minutes; return total

**Implementation note:** Walking minute-by-minute is O(n) where n = real minutes elapsed. For a 1-hour SLA window, worst case is ~180 real minutes before triggering. This is fast enough for a cron. For large backlogs at startup, consider a window-based approach (accumulate whole windows rather than individual minutes).

```typescript
// Source: derived from date-fns-tz docs + business hours logic
import { toZonedTime } from 'date-fns-tz'
import { addMinutes, getDay, getHours, getMinutes } from 'date-fns'

const TZ = 'America/Sao_Paulo'

type TimeSlot = { startH: number; startM: number; endH: number; endM: number }

const BUSINESS_SLOTS: TimeSlot[] = [
  { startH: 9, startM: 0, endH: 12, endM: 0 },
  { startH: 13, startM: 30, endH: 18, endM: 0 },
]

function isBusinessMinute(utcDate: Date): boolean {
  const zoned = toZonedTime(utcDate, TZ)
  const dow = getDay(zoned) // 0=Sun, 6=Sat
  if (dow === 0 || dow === 6) return false
  const h = getHours(zoned)
  const m = getMinutes(zoned)
  const totalMinutes = h * 60 + m
  return BUSINESS_SLOTS.some(slot => {
    const start = slot.startH * 60 + slot.startM
    const end = slot.endH * 60 + slot.endM
    return totalMinutes >= start && totalMinutes < end
  })
}

export function calcBusinessMinutes(fromUtc: Date, toUtc: Date): number {
  let count = 0
  let cursor = new Date(fromUtc)
  while (cursor < toUtc) {
    if (isBusinessMinute(cursor)) count++
    cursor = addMinutes(cursor, 1)
  }
  return count
}
```

### Pattern 2: SLA Cron — Find and Fire Alerts

**What:** node-cron job that runs every minute, queries open conversations where customer is waiting, calculates business time elapsed, inserts `sla_alerts` row if >= 60 minutes, broadcasts to squad channel.

**When to use:** Registered in VPS `startSlaCheckerCron()`, called from `src/index.ts`.

```typescript
// vps/src/cron/slaChecker.ts
import cron from 'node-cron'
import { checkSlaAlerts } from '../services/sla.js'

export function startSlaCheckerCron(): void {
  // Every minute
  cron.schedule('* * * * *', async () => {
    await checkSlaAlerts()
  })
}
```

```typescript
// vps/src/services/sla.ts (core logic sketch)
// 1. Query open conversations where last_inbound_at IS NOT NULL
//    AND (last_outbound_at IS NULL OR last_inbound_at > last_outbound_at)
//    AND no active sla_alert (resolved_at IS NULL)
// 2. For each: calcBusinessMinutes(last_inbound_at, now())
// 3. If >= 60: insert sla_alerts row, broadcast sla_triggered, send push notifications
```

**Query for unanswered conversations without active alert:**
```typescript
const { data } = await supabaseAdmin
  .from('conversations')
  .select('id, squad_id, last_inbound_at')
  .eq('status', 'open')
  .not('last_inbound_at', 'is', null)
  .or('last_outbound_at.is.null,last_inbound_at.gt.last_outbound_at')
  // Exclude conversations that already have an active (unresolved) alert
  // Done via NOT EXISTS subquery — use RPC or post-filter
```

**Note:** Supabase JS client cannot express NOT EXISTS subqueries directly. Use a Postgres RPC function (SQL view or function) or post-filter in application code after fetching active alerts separately.

**Recommended approach:** Fetch all active alert `conversation_id` values first (one query), then exclude them in-memory before processing candidates. With the partial index `WHERE resolved_at IS NULL` already in place (Phase 1), this active-alerts query is fast.

### Pattern 3: Web Push Fan-Out

**What:** After inserting an `sla_alert`, look up all `push_subscriptions` for members of the conversation's squad and send a push notification to each.

```typescript
// vps/src/services/pushNotification.ts
import webpush from 'web-push'

webpush.setVapidDetails(
  'mailto:admin@example.com',
  process.env.VAPID_PUBLIC_KEY!,
  process.env.VAPID_PRIVATE_KEY!
)

export async function sendSlaAlertPush(
  squadId: string,
  conversationId: string,
  contactName: string
): Promise<void> {
  const { data: subscriptions } = await supabaseAdmin
    .from('push_subscriptions')
    .select('subscription_json')
    .eq('squad_id', squadId)

  const payload = JSON.stringify({
    title: 'SLA Alert',
    body: `${contactName} aguardando resposta há mais de 1h`,
    data: { conversationId }
  })

  await Promise.allSettled(
    (subscriptions ?? []).map(row =>
      webpush.sendNotification(JSON.parse(row.subscription_json), payload)
    )
  )
}
```

**Why `Promise.allSettled` not `Promise.all`:** Individual push deliveries can fail (expired subscription, user revoked permission). `allSettled` lets other deliveries continue; failed ones should log and optionally delete the stale subscription.

### Pattern 4: push_subscriptions Table Schema

**What:** New Supabase table storing the browser `PushSubscription` JSON per user per squad.

```sql
-- supabase/migrations/XXXXXXXXXX_push_subscriptions.sql
create table public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  squad_id        uuid not null references public.squads(id) on delete cascade,
  subscription_json text not null,  -- serialized PushSubscription object
  created_at      timestamptz not null default now(),
  unique (user_id, squad_id)        -- one subscription per user per squad
);
alter table public.push_subscriptions enable row level security;

-- User can only manage their own subscriptions
create policy "users_manage_own_push_subscriptions"
on public.push_subscriptions
for all
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
```

**Why `unique(user_id, squad_id)`:** Prevents duplicate subscriptions when a user refreshes or re-enables notifications. The server action uses upsert on this constraint.

### Pattern 5: Client-Side Push Subscription (Next.js)

**What:** Client component that requests notification permission, registers the service worker, subscribes via `PushManager`, and calls a server action to persist the subscription.

```typescript
// src/actions/push.ts
'use server'
import { createClient } from '@/lib/supabase/server'

export async function subscribeToPush(squadId: string, subscriptionJson: string) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  await supabase.from('push_subscriptions').upsert(
    { user_id: user.id, squad_id: squadId, subscription_json: subscriptionJson },
    { onConflict: 'user_id,squad_id' }
  )
}
```

```javascript
// public/sw.js — Service worker (plain JS, not TypeScript)
self.addEventListener('push', event => {
  const data = event.data?.json() ?? {}
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'SLA Alert', {
      body: data.body ?? 'Conversa aguardando resposta',
      icon: '/icon.png',
      data: data.data
    })
  )
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(
    clients.openWindow(`/inbox?conversation=${event.notification.data?.conversationId}`)
  )
})
```

### Pattern 6: Realtime sla_triggered Broadcast (Inbox Highlight)

**What:** After the VPS inserts the `sla_alerts` row, it broadcasts `sla_triggered` on the existing `squad:{squad_id}` channel. The inbox (Phase 5) already subscribes to this channel — add a handler for the new event type.

```typescript
// VPS — after inserting sla_alert:
const channel = supabaseAdmin.channel(`squad:${squadId}`)
await channel.send({
  type: 'broadcast',
  event: 'sla_triggered',
  payload: { conversation_id: conversationId }
})
await supabaseAdmin.removeChannel(channel)
```

```typescript
// Next.js Inbox (add to existing channel handler):
channel.on('broadcast', { event: 'sla_triggered' }, ({ payload }) => {
  setSlaAlertedIds(prev => new Set([...prev, payload.conversation_id]))
})
channel.on('broadcast', { event: 'sla_resolved' }, ({ payload }) => {
  setSlaAlertedIds(prev => {
    const next = new Set(prev)
    next.delete(payload.conversation_id)
    return next
  })
})
```

**SLA resolution:** When an agent sends a message (Phase 6), the outbound message handler on the VPS should also update `sla_alerts.resolved_at = now()` for any active alert on that conversation, then broadcast `sla_resolved`.

### Anti-Patterns to Avoid

- **Running SLA cron on Vercel serverless:** Vercel functions time out at 10s (hobby) / 60s (pro). The cron must run on the VPS. Non-negotiable per architecture decision.
- **Using `auth.uid()` without SELECT wrapper on push_subscriptions RLS:** Same performance pitfall as all other tables. Always `(select auth.uid())`.
- **Sending push before checking permission:** Browser push subscription requires explicit `Notification.requestPermission()` result of `'granted'`. Attempting to subscribe without permission throws silently in some browsers.
- **Storing push subscription on root scope (not per-squad):** A user can be in multiple squads. Storing one subscription without squad context means you cannot target notifications to the right squad. Use `unique(user_id, squad_id)`.
- **Blocking the cron on push delivery:** Push delivery is fire-and-forget. Use `Promise.allSettled` and never `await` the full fan-out synchronously — it can take seconds if some endpoints time out.
- **Using `Promise.all` for push fan-out:** One failed push (expired subscription) will reject and cancel all others. Always use `Promise.allSettled`.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| VAPID key generation + request signing | Custom crypto implementation | `web-push` 3.6.7 | RFC 8292 compliance, elliptic curve crypto, TTL management, error handling |
| Timezone-aware date operations | Manual UTC offset math | `date-fns-tz` `toZonedTime` | Handles edge cases (DST transitions in past historical data), IANA database |
| Push service delivery (GCM/FCM/Mozilla) | Direct HTTP to push endpoints | `web-push` | Handles different push service protocols transparently |
| Service worker push event handling | Raw Browser Notification API without SW | `public/sw.js` push handler | Push notifications require a service worker to receive background events |

**Key insight:** The business-hours elapsed calculation is the one thing you MUST hand-roll — no npm package exists for exactly this two-window Brazilian business schedule. But keep it pure and heavily unit-tested.

---

## Common Pitfalls

### Pitfall 1: America/Sao_Paulo DST Assumption
**What goes wrong:** Developer assumes Brazil still observes DST and adds conditional DST handling, introducing bugs.
**Why it happens:** `date-fns-tz` docs show DST-aware examples and the IANA entry historically had DST rules.
**How to avoid:** Brazil permanently abolished DST via decree in April 2019. `America/Sao_Paulo` is now fixed at UTC-3 year-round. IANA timezone database reflects this — no future DST rules. Confirmed: timezonedb.com shows no scheduled transitions.
**Warning signs:** Unit tests that pass in southern-hemisphere summer but fail in winter.

### Pitfall 2: SLA Re-Triggering on the Same Conversation
**What goes wrong:** Cron runs every minute. On minute 61, it detects an overdue conversation and inserts an alert. On minute 62, it detects the same conversation again and inserts a duplicate.
**Why it happens:** Cron doesn't track what it already alerted.
**How to avoid:** Before inserting, check `sla_alerts` for an existing unresolved row (`WHERE conversation_id = ? AND resolved_at IS NULL`). The unique index on `sla_alerts` alone is not enough — the schema does NOT have a unique constraint on `conversation_id`. Add logic in the service: "if active alert already exists, skip." Alternatively add a UNIQUE constraint on `(conversation_id) WHERE resolved_at IS NULL` as a partial unique index.

**Recommended partial unique index:**
```sql
create unique index idx_sla_alerts_one_active_per_conversation
on public.sla_alerts (conversation_id)
where resolved_at is null;
```
This makes the DB reject duplicate inserts for upsert safety.

### Pitfall 3: Push Subscription Staleness (410 Gone)
**What goes wrong:** A browser unregisters its service worker or the user clears site data. The push endpoint returns `410 Gone`. `web-push.sendNotification` throws. If uncaught, the entire SLA cron run crashes.
**Why it happens:** Subscriptions can become stale silently.
**How to avoid:** In `Promise.allSettled` results, check for `status: 'rejected'` and inspect the error. If the HTTP status is 410, delete the row from `push_subscriptions`. Log 4xx for debugging.

### Pitfall 4: Service Worker Scope Mismatch
**What goes wrong:** Service worker registered with `navigator.serviceWorker.register('/sw.js')` but `sw.js` is placed at `/public/app/sw.js` — the scope becomes `/app/` and push events for the root origin are not received.
**Why it happens:** Next.js `/public` maps to `/` at the server root. Files must be at `/public/sw.js` to be served as `/sw.js`.
**How to avoid:** Place `sw.js` directly in `/public/sw.js`. Verify in browser devtools → Application → Service Workers.

### Pitfall 5: Cron Startup Race Condition
**What goes wrong:** VPS restarts after a long downtime. There are 10 conversations that crossed 60 business minutes while the VPS was down. All 10 fire push notifications simultaneously on startup, flooding agents' browsers.
**Why it happens:** Cron runs immediately on registration and processes all backlog at once.
**How to avoid:** The cron's `checkSlaAlerts` function is idempotent — if `sla_alerts` row already exists (from before the restart), it skips. The issue is only on the very first run after a long outage. Accept this behavior for v1 (internal tool, acceptable UX for startup burst). If needed, add a cap: process at most N alerts per cron tick.

### Pitfall 6: calcBusinessMinutes Minute-Walk Performance
**What goes wrong:** A conversation comes in on Friday at 11:55 and no one responds until Monday 10:00. The minute-walk must iterate over the entire weekend (~4,320 real minutes) to count only the 5 business minutes from Friday.
**Why it happens:** Walking minute-by-minute across non-business time is wasteful.
**How to avoid:** Implement a window-skipping optimization: if the current cursor is outside business hours, jump directly to the next business window start rather than walking minute-by-minute through the gap. This reduces worst-case from O(real minutes) to O(business windows crossed).

---

## Code Examples

### Business Hours Calculator with Window Skipping

```typescript
// Source: derived from date-fns-tz + business schedule logic
// vps/src/services/sla.ts

import { toZonedTime, fromZonedTime } from 'date-fns-tz'
import { addMinutes, addDays, setHours, setMinutes, setSeconds, setMilliseconds, getDay } from 'date-fns'

const TZ = 'America/Sao_Paulo'

// Business day windows in local time (minutes from midnight)
const WINDOWS = [
  { start: 9 * 60,        end: 12 * 60 },       // 9:00-12:00
  { start: 13 * 60 + 30,  end: 18 * 60 },        // 13:30-18:00
]

function toSaoPauloMinutes(utcDate: Date): { dow: number; minFromMidnight: number } {
  const zoned = toZonedTime(utcDate, TZ)
  return {
    dow: getDay(zoned),
    minFromMidnight: zoned.getHours() * 60 + zoned.getMinutes(),
  }
}

function nextWindowStart(utcCursor: Date): Date {
  // Find the next moment that is within a business window
  // Simple implementation: walk forward in 1-minute steps until in-window
  // Production: jump to next window boundary for efficiency
  let c = new Date(utcCursor)
  for (let i = 0; i < 10080; i++) { // max 1 week of minutes
    const { dow, minFromMidnight } = toSaoPauloMinutes(c)
    if (dow >= 1 && dow <= 5) {
      for (const w of WINDOWS) {
        if (minFromMidnight >= w.start && minFromMidnight < w.end) return c
      }
    }
    c = addMinutes(c, 1)
  }
  return c
}

export function calcBusinessMinutes(fromUtc: Date, toUtc: Date): number {
  if (fromUtc >= toUtc) return 0
  let count = 0
  let cursor = new Date(fromUtc)
  while (cursor < toUtc) {
    const { dow, minFromMidnight } = toSaoPauloMinutes(cursor)
    const inWindow =
      dow >= 1 && dow <= 5 &&
      WINDOWS.some(w => minFromMidnight >= w.start && minFromMidnight < w.end)
    if (inWindow) {
      count++
      cursor = addMinutes(cursor, 1)
    } else {
      cursor = nextWindowStart(addMinutes(cursor, 1))
    }
  }
  return count
}
```

### SLA Alert Insertion with Duplicate Guard

```typescript
// vps/src/services/sla.ts
export async function checkSlaAlerts(): Promise<void> {
  const now = new Date()

  // 1. Find open conversations waiting for response
  const { data: candidates } = await supabaseAdmin
    .from('conversations')
    .select('id, squad_id, last_inbound_at, contact_id')
    .eq('status', 'open')
    .not('last_inbound_at', 'is', null)

  if (!candidates?.length) return

  // 2. Fetch active alert conversation IDs (uses partial index: fast)
  const { data: activeAlerts } = await supabaseAdmin
    .from('sla_alerts')
    .select('conversation_id')
    .is('resolved_at', null)

  const alertedIds = new Set(activeAlerts?.map(a => a.conversation_id) ?? [])

  for (const conv of candidates) {
    // Skip if already alerted
    if (alertedIds.has(conv.id)) continue

    // Skip if agent already replied after last customer message
    // (last_outbound_at > last_inbound_at means conversation is answered)
    // This filter should be in the DB query but JS client can't express it easily:
    // handled by fetching last_outbound_at and comparing here, or via RPC

    const elapsed = calcBusinessMinutes(new Date(conv.last_inbound_at!), now)
    if (elapsed < 60) continue

    // 3. Insert alert (partial unique index prevents duplicates)
    const { error } = await supabaseAdmin
      .from('sla_alerts')
      .insert({ conversation_id: conv.id })

    if (!error) {
      // 4. Broadcast to inbox
      await broadcastSlaAlert(conv.squad_id, conv.id)
      // 5. Send push notifications
      await sendSlaAlertPush(conv.squad_id, conv.id)
    }
  }
}
```

### VAPID Environment Variables (VPS .env)

```bash
VAPID_PUBLIC_KEY=<generated_public_key>
VAPID_PRIVATE_KEY=<generated_private_key>
VAPID_SUBJECT=mailto:admin@yourcompany.com
```

Generate with:
```bash
cd vps && npx web-push generate-vapid-keys
```

The VAPID public key must also be exposed to the Next.js frontend:
```bash
# .env.local (Next.js)
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<same_generated_public_key>
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `moment-timezone` for tz-aware date math | `date-fns-tz` (v3) or `@date-fns/tz` (v4+) | ~2021 | moment is deprecated; date-fns is the replacement |
| `utcToZonedTime` / `zonedTimeToUtc` (date-fns-tz v2) | `toZonedTime` / `fromZonedTime` (date-fns-tz v3) | date-fns-tz 3.0 | Function names changed in v3 — old names cause runtime errors |
| Brazil DST (UTC-2 in summer) | Fixed UTC-3 year-round | April 2019 | No DST handling needed; simplifies all time zone logic |
| `cron.schedule` with timezone param | Same API; `node-cron` 4.x | node-cron v3→v4 | Minor breaking changes in v4 (package renamed internally); current install is 4.2.1 |

**Deprecated:**
- `utcToZonedTime`: Renamed to `toZonedTime` in date-fns-tz v3. Do not use old name.
- `zonedTimeToUtc`: Renamed to `fromZonedTime` in date-fns-tz v3. Do not use old name.

---

## Open Questions

1. **SLA resolution on agent reply — where does it happen?**
   - What we know: Phase 6 (outbound message sending) has an existing message send pathway on the VPS. `last_outbound_at` is updated when a message is sent.
   - What's unclear: Phase 6's PLAN.md needs to be checked — does it already update `last_outbound_at` AND resolve active SLA alerts, or is that deferred to Phase 7?
   - Recommendation: Phase 7 should own the resolution logic. When a message is sent (Phase 6 pathway), add a step: `UPDATE sla_alerts SET resolved_at = now() WHERE conversation_id = ? AND resolved_at IS NULL`. Then broadcast `sla_resolved` on the squad channel. If Phase 6 is already complete, this requires adding a resolution step to the existing outbound message handler.

2. **`last_outbound_at > last_inbound_at` filter in Supabase JS client**
   - What we know: Supabase JS client `.filter()` supports column comparisons but not cross-column comparisons like `last_inbound_at > last_outbound_at` via the standard API.
   - What's unclear: Whether this needs a Postgres RPC function or can be expressed via `.or()` syntax.
   - Recommendation: Use a Postgres RPC function: `select * from conversations WHERE status='open' AND last_inbound_at IS NOT NULL AND (last_outbound_at IS NULL OR last_inbound_at > last_outbound_at)`. Create a `get_sla_candidates()` SQL function called via `supabase.rpc('get_sla_candidates')`. This is cleaner than post-filtering in TypeScript.

3. **Per-squad push subscriptions vs. per-user global subscriptions**
   - What we know: The schema design uses `unique(user_id, squad_id)` — one subscription per squad membership. This allows targeted squad notifications.
   - What's unclear: If a user is in 3 squads, they register 3 push subscriptions (one per squad). The UI flow for multi-squad users needs to register all squad subscriptions when enabling notifications.
   - Recommendation: On first push permission grant, register subscriptions for ALL squads the user belongs to. The `PushSubscriber` component fetches the user's squad list and calls the server action for each.

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | Jest 30 (already configured in root package.json) |
| Config file | `jest.config.ts` (root) |
| Quick run command | `npm test -- --testPathPattern=sla` |
| Full suite command | `npm test` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SLA-01 | Alert triggered after 60 business minutes with no agent reply | unit | `npm test -- --testPathPattern=calcBusinessMinutes` | ❌ Wave 0 |
| SLA-02 | Business hours correctly identified as Mon-Fri 9-12 and 13:30-18 BRT | unit | `npm test -- --testPathPattern=calcBusinessMinutes` | ❌ Wave 0 |
| SLA-03 | Timer pauses outside business hours and lunch; Friday 11:50 → Monday resumes correctly | unit | `npm test -- --testPathPattern=calcBusinessMinutes` | ❌ Wave 0 |
| SLA-04 | Inbox conversation highlighted when active SLA alert exists | manual | Visual verification in browser; no automated UI test in current setup | manual only |
| SLA-05 | Browser receives push notification when SLA alert fires | manual | Browser devtools → Application → Push; no automated test for browser APIs | manual only |

**SLA-03 is the critical unit test case:** A message received Friday at 11:50 must not trigger until 50 minutes into the next Monday morning's business window have elapsed. This edge case (weekend gap) is the most failure-prone.

### Key Test Cases for calcBusinessMinutes

```typescript
// Edge cases to test:
// 1. Both timestamps within same business window
calcBusinessMinutes(new Date('2026-03-23T12:00Z'), new Date('2026-03-23T13:00Z')) // 9:00-10:00 BRT = 60
// 2. Spans lunch break (gap between 12:00-13:30 BRT)
calcBusinessMinutes(new Date('2026-03-23T14:00Z'), new Date('2026-03-23T17:00Z')) // 11:00-14:00 BRT = 150 - 90 lunch = 60... depends on exact UTC offsets
// 3. Friday 11:50 BRT to Monday 10:40 BRT = 10 min Friday + 50 min Monday = 60
// 4. Saturday all day = 0
// 5. 8:59 BRT = 0 (before business hours)
```

### Sampling Rate

- **Per task commit:** `npm test -- --testPathPattern=sla --passWithNoTests`
- **Per wave merge:** `npm test` (full suite)
- **Phase gate:** All unit tests pass + manual push notification verified in browser + manual inbox highlight verified

### Wave 0 Gaps

- [ ] `src/__tests__/sla/calcBusinessMinutes.test.ts` — covers SLA-01, SLA-02, SLA-03 edge cases
- [ ] `vps/` has no test infrastructure — unit tests for `calcBusinessMinutes` should live in the root Next.js project (the function can be extracted to a shared location or tested via a copy in `src/lib/`)
- [ ] `public/sw.js` — must be created before push subscription tests

---

## Sources

### Primary (HIGH confidence)

- Brazil DST abolition confirmed: [Brazil Scraps DST in 2019 — timeanddate.com](https://www.timeanddate.com/news/time/brazil-scraps-dst.html) — UTC-3 fixed, no future DST rules
- [date-fns-tz npm registry](https://www.npmjs.com/package/date-fns-tz) — v3.2.0 confirmed current; `toZonedTime` / `fromZonedTime` API verified
- [web-push GitHub](https://github.com/web-push-libs/web-push) — v3.6.7 API: `setVapidDetails`, `sendNotification`, subscription object structure
- [date-fns-tz v3 API change blog](https://blog.date-fns.org/v40-with-time-zone-support/) — `utcToZonedTime` → `toZonedTime` rename confirmed
- Existing VPS code (`vps/src/cron/healthCheck.ts`, `vps/src/services/message.ts`) — node-cron pattern, Supabase broadcast pattern, removeChannel cleanup
- Existing schema (`vps/src/types/database.ts`) — `sla_alerts` table already exists with `conversation_id`, `triggered_at`, `resolved_at`; no `push_subscriptions` table yet
- Phase 5 CONTEXT.md — SLA visual highlight is yellow background + warning icon; `squad:{id}` Broadcast channel already established

### Secondary (MEDIUM confidence)

- [Web Push in Next.js — Medium Jan 2026](https://medium.com/@amirjld/implementing-push-notifications-in-next-js-using-web-push-and-server-actions-f4b95d68091f) — service worker at `public/sw.js`, VAPID flow, server action storage pattern
- [npm view dates] — `web-push` 3.6.7 (current); `date-fns-tz` 3.2.0 (latest tag, last modified 2024-01-16)

### Tertiary (LOW confidence)

- Window-skipping optimization for `calcBusinessMinutes` — derived from first principles, not verified in published implementations

---

## Metadata

**Confidence breakdown:**
- Standard stack (node-cron, date-fns-tz, web-push): HIGH — all packages confirmed on npm registry with current versions
- Business hours algorithm: HIGH — design is straightforward; DST confirmed abolished; edge cases well-understood
- Push notification flow: MEDIUM — verified general pattern from Jan 2026 article and official web-push docs; service worker specifics for Next.js 16 not directly confirmed in official docs
- SLA resolution flow: MEDIUM — depends on Phase 6 implementation details not yet visible

**Research date:** 2026-03-26
**Valid until:** 2026-04-25 (stable libraries; 30-day window appropriate)
