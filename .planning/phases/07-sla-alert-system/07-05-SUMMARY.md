---
phase: 07-sla-alert-system
plan: "05"
subsystem: inbox-sla-integration
tags: [sla, realtime, inbox, push-notifications, broadcast]
dependency_graph:
  requires:
    - "07-03: VPS SLA cron + broadcastSlaEvent sends sla_triggered/sla_resolved to squad:{id}"
    - "07-04: SlaAlertBadge, PushPermissionBanner, PushSubscriber components"
    - "05-xx: InboxLayout, ConversationList, ConversationItem already built"
  provides:
    - "useSlaAlerts hook: subscribes to squad broadcast, returns Set<string> of alerted IDs"
    - "InboxLayout: mounts PushPermissionBanner above inbox content"
    - "ConversationList: sort alerted conversations first, pass isSlaAlerted prop"
    - "ConversationItem: amber border-l-4 highlight + SlaAlertBadge on alerted rows"
  affects:
    - "src/components/inbox/ConversationList.tsx"
    - "src/components/inbox/ConversationItem.tsx"
tech_stack:
  added: []
  patterns:
    - "useSlaAlerts hook with Supabase broadcast subscription + initial DB fetch"
    - "useMemo sort: alerted-first, preserve within-group time order"
    - "hasSlaAlert = isSlaAlerted || DB join fallback (dual-source initial state)"
    - "InboxLayout wraps children — PushPermissionBanner renders null when not needed"
key_files:
  created:
    - src/hooks/useSlaAlerts.ts
    - src/app/(protected)/inbox/layout.tsx
  modified:
    - src/components/inbox/ConversationList.tsx
    - src/components/inbox/ConversationItem.tsx
decisions:
  - "useSlaAlerts receives squadId=null when ALL filter is selected — no specific channel to subscribe"
  - "hasSlaAlert = isSlaAlerted || DB join fallback — realtime prop takes priority, DB join gives initial state without waiting for broadcast"
  - "InboxLayout is a Server Component; PushPermissionBanner handles its own client-side null render"
  - "sortedConversations: spread + sort to avoid mutating React Query cache array"
metrics:
  duration: "3 min"
  completed: "2026-03-26"
  tasks_completed: 2
  files_changed: 4
---

# Phase 7 Plan 05: SLA Inbox Integration Summary

Final integration connecting all Phase 7 SLA artifacts into the live inbox — useSlaAlerts hook subscribing to Supabase broadcast for real-time amber highlights, SlaAlertBadge on alerted rows, alerted-first sorting, and PushPermissionBanner mounted in inbox layout.

## What Was Built

**Task 1: useSlaAlerts hook + inbox layout**

`src/hooks/useSlaAlerts.ts` subscribes to `squad:{squadId}` Supabase Broadcast channel. On `sla_triggered`, the conversation ID is added to a `Set<string>`. On `sla_resolved`, it is removed. An initial `useEffect` fetches all active alerts from `sla_alerts WHERE resolved_at IS NULL` on mount so the inbox is correct before any broadcast arrives.

`src/app/(protected)/inbox/layout.tsx` wraps inbox children in a flex column and mounts `PushPermissionBanner` at the top. The banner is a `'use client'` component that renders null when permission is already granted or the session-level dismiss flag is set — no visible wrapper overhead.

**Task 2: ConversationList + ConversationItem integration**

`ConversationList` imports `useSlaAlerts(slaSquadId)` where `slaSquadId` is null when `squadFilter === 'ALL'`. A `useMemo` sorts conversations so alerted items appear first (stable within-group order preserved). Each `ConversationItem` receives `isSlaAlerted={isAlerted(conv.id)}`.

`ConversationItem` gains the `isSlaAlerted` prop. `hasSlaAlert` is derived as `isSlaAlerted || DB join fallback` — the realtime prop dominates once the hook has connected; the DB join provides correct initial state. Alerted items render with `border-l-4 border-sla-alert bg-sla-alert/10` and the `SlaAlertBadge` component. `transition-colors duration-300` ensures smooth visual transitions when alerts resolve.

## Commits

- `e64ddbe` — feat(07-05): create useSlaAlerts hook + mount PushPermissionBanner in inbox layout
- `e8f9133` — feat(07-05): wire SLA alert highlighting + sorting into ConversationList and ConversationItem

## Deviations from Plan

None — plan executed exactly as written.

## Self-Check: PASSED
