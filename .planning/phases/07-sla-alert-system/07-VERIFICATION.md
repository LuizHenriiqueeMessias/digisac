---
phase: 07-sla-alert-system
verified: 2026-03-26T21:00:00Z
status: passed
score: 18/18 must-haves verified
re_verification: false
---

# Phase 7: SLA Alert System — Verification Report

**Phase Goal:** SLA Alert System — business hours calculator, SLA detection cron, push notifications, inbox visual alerts with real-time broadcast updates
**Verified:** 2026-03-26T21:00:00Z
**Status:** passed
**Re-verification:** No — initial verification

---

## Goal Achievement

### Observable Truths

| #  | Truth | Status | Evidence |
|----|-------|--------|----------|
| 1  | calcBusinessMinutes returns correct values within a single morning business window | VERIFIED | `vps/src/services/sla.ts:80` — fully implemented, 19 unit tests pass |
| 2  | calcBusinessMinutes returns 0 for any span entirely on Saturday or Sunday | VERIFIED | `sla.test.ts:72-77` — Saturday test present and passing |
| 3  | calcBusinessMinutes pauses during lunch (12:00-13:30 BRT) and resumes after | VERIFIED | `sla.test.ts:63-70` — lunch pause test (90 min result) |
| 4  | calcBusinessMinutes correctly handles Friday-to-Monday rollover | VERIFIED | `sla.test.ts:87-95` — Friday 11:50 to Monday 9:50 = 330 min (10+270+50) |
| 5  | VPS cron runs every minute and detects conversations overdue by 60+ business minutes | VERIFIED | `vps/src/cron/slaChecker.ts:6` — `cron.schedule('* * * * *')`, calls `checkSlaAlerts()` |
| 6  | SLA alert row is inserted into sla_alerts table when threshold crossed | VERIFIED | `vps/src/services/sla.ts:144-153` — insert with 23505 duplicate guard |
| 7  | sla_triggered broadcast sent on squad:{squad_id} channel after alert insertion | VERIFIED | `vps/src/services/sla.ts:165` — `broadcastSlaEvent(..., 'sla_triggered')` fire-and-forget |
| 8  | Push notifications sent to all squad members with active push subscriptions | VERIFIED | `vps/src/services/pushNotification.ts:34` — `Promise.allSettled` fan-out |
| 9  | Stale push subscriptions (410 Gone) are automatically deleted | VERIFIED | `vps/src/services/pushNotification.ts:47-61` — 410 statusCode cleanup |
| 10 | When agent sends a message, active SLA alert on that conversation is resolved | VERIFIED | `src/app/api/conversations/[id]/messages/route.ts:133` — `resolveSlaAlertAction` called after insert |
| 11 | sla_resolved broadcast sent when alert resolved | VERIFIED | `vps/src/services/sla.ts:199` — `broadcastSlaEvent(..., 'sla_resolved')` |
| 12 | subscribeToPush upserts PushSubscription for user's squad memberships | VERIFIED | `src/actions/push.ts:33` — upsert with `onConflict: 'user_id,squad_id'` |
| 13 | PushPermissionBanner shows only when permission is 'default' and not dismissed | VERIFIED | `src/components/inbox/PushPermissionBanner.tsx:35-43` — permission/dismissed guards |
| 14 | PushPermissionBanner dismisses with sessionStorage flag on 'Agora nao' click | VERIFIED | `src/components/inbox/PushPermissionBanner.tsx:70-73` — `sessionStorage.setItem(DISMISSED_KEY, 'true')` |
| 15 | Agent sees amber SLA badge and left-border highlight on alerted conversations | VERIFIED | `src/components/inbox/ConversationItem.tsx:49,54-58` — `border-l-4 border-sla-alert bg-sla-alert/10` + `<SlaAlertBadge />` |
| 16 | Alerted conversations sort above non-alerted in inbox | VERIFIED | `src/components/inbox/ConversationList.tsx:73-81` — `useMemo` sort, alerted first |
| 17 | SLA highlight/badge disappear in real time without page refresh when alert resolves | VERIFIED | `src/hooks/useSlaAlerts.ts:55-63` — `sla_resolved` removes from Set, React re-renders immediately |
| 18 | PushPermissionBanner mounted in inbox layout on first visit | VERIFIED | `src/app/(protected)/inbox/layout.tsx:13` — `<PushPermissionBanner />` rendered in layout |

**Score:** 18/18 truths verified

---

## Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `vps/src/services/sla.ts` | calcBusinessMinutes, isBusinessMinute, checkSlaAlerts, resolveSlaAlert | VERIFIED | All 4 exports present, substantive implementations |
| `vps/src/services/__tests__/sla.test.ts` | Unit tests for business-hours calculator | VERIFIED | 19 test cases covering all edge cases |
| `vps/src/services/pushNotification.ts` | sendSlaAlertPush web-push fan-out | VERIFIED | Promise.allSettled, 410 stale cleanup |
| `vps/src/cron/slaChecker.ts` | startSlaCheckerCron every-minute cron | VERIFIED | node-cron `* * * * *`, try/catch wrapper |
| `vps/src/index.ts` | startSlaCheckerCron registered | VERIFIED | Called after startHealthCheckCron() |
| `supabase/migrations/20260326000007_push_subscriptions_and_sla_index.sql` | push_subscriptions table, partial unique index, RPC | VERIFIED | File exists (at `000007` not `000006` — `000006` was occupied by dashboard RPC) |
| `src/types/database.ts` | push_subscriptions and get_sla_candidates types | VERIFIED | Both present at lines 180 and 351 |
| `vps/src/types/database.ts` | VPS-side types for push_subscriptions and get_sla_candidates | VERIFIED | Manually added in Plan 03 (lines 253, 314) |
| `src/app/globals.css` | SLA alert CSS custom properties (light + dark) | VERIFIED | `--sla-alert: 43 74% 66%` (root), `--sla-alert: 43 74% 45%` (dark) |
| `tailwind.config.ts` | sla-alert Tailwind color token | VERIFIED | `'sla-alert': { DEFAULT: 'hsl(var(--sla-alert))', foreground: ... }` |
| `public/sw.js` | Service worker for push notifications | VERIFIED | push + notificationclick handlers, opens `/inbox?conversation=...` |
| `src/actions/sla.ts` | resolveSlaAlertAction server action | VERIFIED | 'use server', updates resolved_at, called from message route |
| `src/actions/push.ts` | subscribeToPush + unsubscribeFromPush server actions | VERIFIED | Auth check, squad membership upsert, delete all |
| `src/components/inbox/SlaAlertBadge.tsx` | Amber badge with sla-alert design tokens | VERIFIED | bg-sla-alert, text-sla-alert-foreground |
| `src/components/inbox/PushSubscriber.tsx` | usePushSubscription hook | VERIFIED | SW registration, PushManager.subscribe, VAPID key conversion |
| `src/components/inbox/PushPermissionBanner.tsx` | Dismissable push permission banner | VERIFIED | All 3 states (default/denied/dismissed), PT-BR copy, sessionStorage |
| `src/hooks/useSlaAlerts.ts` | Realtime broadcast subscription hook | VERIFIED | sla_triggered/sla_resolved handlers, initial DB fetch, Set management |
| `src/app/(protected)/inbox/layout.tsx` | Inbox layout mounting PushPermissionBanner | VERIFIED | Server component wrapping children with banner at top |
| `src/components/inbox/ConversationList.tsx` | SLA-aware conversation list | VERIFIED | useSlaAlerts hook, useMemo sort, isSlaAlerted prop passed |
| `src/components/inbox/ConversationItem.tsx` | SLA-highlighted conversation item | VERIFIED | isSlaAlerted prop, border-l-4 highlight, SlaAlertBadge conditional render |

---

## Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `vps/src/cron/slaChecker.ts` | `vps/src/services/sla.ts` | `import checkSlaAlerts` | WIRED | Line 2: `import { checkSlaAlerts } from '../services/sla.js'` |
| `vps/src/services/sla.ts` | `supabase.rpc('get_sla_candidates')` | RPC call for candidates | WIRED | Line 131: `.rpc('get_sla_candidates')` |
| `vps/src/services/sla.ts` | `vps/src/services/pushNotification.ts` | sendSlaAlertPush after alert insert | WIRED | Line 170: `sendSlaAlertPush(conv.squad_id, conv.id, contactName)` |
| `vps/src/index.ts` | `vps/src/cron/slaChecker.ts` | startSlaCheckerCron() in main | WIRED | Line 4 import, line 13 call |
| `src/app/api/conversations/[id]/messages/route.ts` | `src/actions/sla.ts` | resolveSlaAlertAction after message send | WIRED | Line 3 import, line 133 fire-and-forget call |
| `src/components/inbox/PushSubscriber.tsx` | `src/actions/push.ts` | subscribeToPush server action call | WIRED | Line 4 import, line 46 call |
| `src/components/inbox/PushSubscriber.tsx` | `public/sw.js` | navigator.serviceWorker.register('/sw.js') | WIRED | Line 36 |
| `src/components/inbox/PushPermissionBanner.tsx` | `src/components/inbox/PushSubscriber.tsx` | onSubscribe via usePushSubscription | WIRED | Line 7 import, `subscribe` from hook used at line 59 |
| `src/hooks/useSlaAlerts.ts` | supabase realtime | channel.on('broadcast', { event: 'sla_triggered' }) | WIRED | Lines 49-53 |
| `src/hooks/useSlaAlerts.ts` | supabase realtime | channel.on('broadcast', { event: 'sla_resolved' }) | WIRED | Lines 55-63 |
| `src/app/(protected)/inbox/layout.tsx` | `src/components/inbox/PushPermissionBanner.tsx` | import and render in layout | WIRED | Line 1 import, line 13 render |
| `src/components/inbox/ConversationList.tsx` | `src/hooks/useSlaAlerts.ts` | useSlaAlerts hook with squadId | WIRED | Line 15 import, line 70 call |
| `src/components/inbox/ConversationItem.tsx` | `src/components/inbox/SlaAlertBadge.tsx` | conditional render on alerted items | WIRED | Line 11 import, line 54 conditional render |
| `public/sw.js` | `/inbox` | notificationclick opens inbox URL | WIRED | `clients.openWindow('/inbox?conversation=...')` |

---

## Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| SLA-01 | 07-01, 07-03 | Alert triggered when conversation has no agent response for 1h of business time | SATISFIED | `checkSlaAlerts` calls `calcBusinessMinutes`, fires alert when `elapsed >= 60` |
| SLA-02 | 07-01 | Business hours: Mon-Fri 9:00-12:00 and 13:30-18:00 (BRT) | SATISFIED | `WINDOWS` const in `sla.ts` matches exactly; `America/Sao_Paulo` timezone; 19 tests verify boundary cases |
| SLA-03 | 07-01, 07-03 | SLA timer pauses outside business hours and during lunch | SATISFIED | `isBusinessMinute` returns false for lunch (12:00-13:30 BRT) and weekends; `nextBusinessMinute` skips gaps |
| SLA-04 | 07-02, 07-04, 07-05 | Conversations with active SLA alert highlighted in inbox | SATISFIED | `ConversationItem` applies `border-l-4 border-sla-alert bg-sla-alert/10`; `SlaAlertBadge` rendered; realtime via `useSlaAlerts` |
| SLA-05 | 07-02, 07-03, 07-04 | Browser push notification when SLA alert triggers | SATISFIED | `sendSlaAlertPush` (VPS) delivers via web-push; `PushSubscriber` registers SW + subscribes; `PushPermissionBanner` prompts agent |

All 5 requirements satisfied. No orphaned requirements found.

---

## Anti-Patterns Found

None. No TODO/FIXME/placeholder comments, no empty implementations, no stub returns in any Phase 7 file.

---

## Notable Deviations (Non-Blocking)

**Migration file number shifted:** Plan 02 expected `20260326000006_push_subscriptions_and_sla_index.sql` but the file was created as `20260326000007_push_subscriptions_and_sla_index.sql` because `000006` was already used by a dashboard RPC migration (Phase 8). The migration content is correct and the schema is applied. This is a cosmetic numbering difference — not a defect.

**Friday-to-Monday test value corrected:** Plan 01 specified the test should assert `60` minutes for Friday 11:50 to Monday 9:50. During execution the calculation was corrected to `330` (10 + 270 + 50 — accounting for Friday afternoon session 13:30-18:00). The original plan comment was arithmetically incorrect; the implementation is correct.

---

## Human Verification Required

### 1. End-to-End SLA Push Notification Delivery

**Test:** With VAPID keys configured in both `.env.local` (NEXT_PUBLIC_VAPID_PUBLIC_KEY) and `vps/.env` (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT), load the inbox and grant push notification permission. Wait for (or manually trigger) an SLA condition and verify the browser receives a push notification showing "Alerta de SLA" with the contact name.
**Expected:** Browser OS-level notification appears with title "Alerta de SLA" and body containing the contact name; clicking it navigates to `/inbox?conversation={id}`.
**Why human:** VAPID keys are environment-specific; web-push delivery requires a running VPS with actual env vars; browser interaction (notification permission grant) cannot be automated in code review.

### 2. Realtime Highlight in Inbox

**Test:** Open the inbox page in a browser. Using Supabase Studio or a script, insert a row into `sla_alerts` for an open conversation in the current squad. Verify the conversation row in the inbox immediately shows the amber left border and "SLA" badge without page refresh. Then update `resolved_at` on that row and verify the highlight disappears.
**Expected:** Amber highlight appears within 1-2 seconds of insert; disappears within 1-2 seconds of resolution.
**Why human:** Requires a running browser with active Supabase Realtime subscription; real-time behavior cannot be verified through static code analysis.

### 3. PushPermissionBanner Dismissal Session Persistence

**Test:** Load the inbox, dismiss the banner with "Agora nao", navigate away to another page, then navigate back to `/inbox`.
**Expected:** The banner does not reappear during the same browser session. After closing and reopening the browser tab, the banner reappears.
**Why human:** sessionStorage behavior requires actual browser interaction.

---

## Gaps Summary

No gaps found. All 18 observable truths are verified, all key links are wired, all 5 requirements are satisfied, and no anti-patterns were detected. The phase goal is achieved.

---

_Verified: 2026-03-26T21:00:00Z_
_Verifier: Claude (gsd-verifier)_
