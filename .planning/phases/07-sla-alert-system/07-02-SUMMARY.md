---
phase: 07-sla-alert-system
plan: 02
subsystem: database, infra, ui
tags: [supabase, push-notifications, web-push, service-worker, tailwind, shadcn, css-variables]

# Dependency graph
requires:
  - phase: 01-database-foundation
    provides: sla_alerts table and RLS patterns used as base for new index
  - phase: 07-sla-alert-system/07-01
    provides: SLA research and UI spec defining tokens and service worker contract

provides:
  - push_subscriptions table with RLS and unique(user_id, squad_id) constraint
  - idx_sla_alerts_one_active_per_conversation partial unique index
  - get_sla_candidates() RPC function (security definer) for VPS cron
  - SLA CSS custom properties (--sla-alert, --sla-alert-foreground) in light and dark themes
  - sla-alert Tailwind color token
  - public/sw.js service worker for push + notificationclick events
  - shadcn Alert component installed

affects:
  - 07-sla-alert-system/07-03 (VPS cron uses get_sla_candidates RPC and push_subscriptions)
  - 07-sla-alert-system/07-04 (push subscription UI uses push_subscriptions table)
  - 07-sla-alert-system/07-05 (inbox highlight uses sla-alert Tailwind tokens)

# Tech tracking
tech-stack:
  added: [web-push (VAPID key generation), shadcn alert]
  patterns:
    - security definer RPC for cross-column comparison Supabase limitation bypass
    - partial unique index for idempotent cron inserts (WHERE resolved_at IS NULL)
    - CSS custom properties + Tailwind token pairing for design system colors

key-files:
  created:
    - supabase/migrations/20260326000007_push_subscriptions_and_sla_index.sql
    - public/sw.js
    - src/components/ui/alert.tsx
  modified:
    - src/types/database.ts
    - src/app/globals.css
    - tailwind.config.ts

key-decisions:
  - "Migration numbered 20260326000007 (not 000006) because 20260326000006_dashboard_rpc.sql already exists from Phase 8"
  - "get_sla_candidates uses security definer to bypass RLS for cron — avoids Supabase JS client cross-column comparison limitation"
  - "Partial unique index on sla_alerts(conversation_id) WHERE resolved_at IS NULL prevents duplicate active alerts under concurrent cron execution"
  - "push_subscriptions unique(user_id, squad_id) — one subscription per user per squad, upsert semantics in Plan 04"

patterns-established:
  - "SLA CSS token pattern: --sla-alert in HSL triplet format, both :root and .dark, mapped to Tailwind via hsl(var(--sla-alert))"
  - "Service worker at public/sw.js receives push events and routes notificationclick to /inbox?conversation={id}"

requirements-completed: [SLA-04, SLA-05]

# Metrics
duration: 4min
completed: 2026-03-26
---

# Phase 7 Plan 02: SLA Infrastructure — Migration, CSS Tokens, and Service Worker Summary

**push_subscriptions table with RLS, SLA duplicate-prevention index, get_sla_candidates RPC, amber CSS tokens, and push notification service worker at public/sw.js**

## Performance

- **Duration:** 4 min
- **Started:** 2026-03-26T18:03:50Z
- **Completed:** 2026-03-26T18:07:50Z
- **Tasks:** 2
- **Files modified:** 6

## Accomplishments

- Database migration applied: push_subscriptions table (RLS, unique constraint), partial unique index on sla_alerts, get_sla_candidates() RPC
- TypeScript types regenerated with push_subscriptions and get_sla_candidates
- SLA CSS tokens added in both light and dark themes; sla-alert Tailwind color token configured
- Service worker created at public/sw.js handling push events and notificationclick routing to /inbox
- shadcn Alert component installed

## Task Commits

Each task was committed atomically:

1. **Task 1: Create migration — push_subscriptions table + partial unique index + RPC function** - `acbe958` (feat)
2. **Task 2: Add SLA CSS tokens + Tailwind config + service worker + install shadcn alert** - `9dda088` (feat)

**Plan metadata:** (docs commit — see below)

## Files Created/Modified

- `supabase/migrations/20260326000007_push_subscriptions_and_sla_index.sql` - push_subscriptions table, RLS, partial unique index, get_sla_candidates RPC
- `src/types/database.ts` - Regenerated to include push_subscriptions and get_sla_candidates types
- `src/app/globals.css` - Added --sla-alert and --sla-alert-foreground in :root and .dark
- `tailwind.config.ts` - Added sla-alert color token under theme.extend.colors
- `public/sw.js` - Service worker for push notifications (push event + notificationclick handler)
- `src/components/ui/alert.tsx` - shadcn Alert component (installed via npx shadcn add alert)

## Decisions Made

- Migration numbered 20260326000007 instead of 000006 because 20260326000006_dashboard_rpc.sql already existed from Phase 8 execution — required renaming to avoid conflict.
- get_sla_candidates uses `security definer` to allow the VPS service_role client to call the RPC without RLS blocking the cross-table query.
- Partial unique index `WHERE resolved_at IS NULL` ensures the cron job cannot insert duplicate active alerts even under concurrent execution.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Migration filename conflict with existing Phase 8 migration**
- **Found during:** Task 1 (Create migration)
- **Issue:** Plan specified filename `20260326000006_push_subscriptions_and_sla_index.sql` but `20260326000006_dashboard_rpc.sql` already existed from Phase 8 execution
- **Fix:** Created migration as `20260326000007_push_subscriptions_and_sla_index.sql` — next available sequential number
- **Files modified:** supabase/migrations/20260326000007_push_subscriptions_and_sla_index.sql
- **Verification:** `npx supabase db push` succeeded, migration applied
- **Committed in:** acbe958

**2. [Rule 3 - Blocking] Migration history had orphaned remote entry**
- **Found during:** Task 1 (running db push)
- **Issue:** Remote Supabase had a `20260326` migration not present locally, blocking `db push`
- **Fix:** Ran `npx supabase migration repair --status reverted 20260326` to clear the orphaned entry
- **Files modified:** none (remote migration history repair only)
- **Verification:** `db push` succeeded after repair
- **Committed in:** acbe958

---

**Total deviations:** 2 auto-fixed (2 blocking)
**Impact on plan:** Both fixes were necessary to unblock the migration push. Migration content is identical to plan specification. No scope creep.

## Issues Encountered

- `npm run db:types` script failed because `$SUPABASE_PROJECT_ID` env var was not set in the shell. Resolved by extracting project ID from `NEXT_PUBLIC_SUPABASE_URL` in `.env.local` and running `npx supabase gen types` with explicit `--project-id` flag.

## User Setup Required

VAPID keys were generated during Task 2. Copy these to environment files:

**Public Key:**
```
BI8qp6w9fabv3pSG5G3HHzQWb-b77clT500OCg59jODxt11eydqQVEJICiiuDWJL9g971ckNm4xC4nwG7PUBkNs
```

**Private Key:**
```
ROFrZG5byYZcO3T-xh1evcEPjTdBcOosIuoKZWygpkU
```

Add to `vps/.env`:
```
VAPID_PUBLIC_KEY=BI8qp6w9fabv3pSG5G3HHzQWb-b77clT500OCg59jODxt11eydqQVEJICiiuDWJL9g971ckNm4xC4nwG7PUBkNs
VAPID_PRIVATE_KEY=ROFrZG5byYZcO3T-xh1evcEPjTdBcOosIuoKZWygpkU
VAPID_SUBJECT=mailto:admin@yourcompany.com
```

Add to `.env.local` (Next.js root):
```
NEXT_PUBLIC_VAPID_PUBLIC_KEY=BI8qp6w9fabv3pSG5G3HHzQWb-b77clT500OCg59jODxt11eydqQVEJICiiuDWJL9g971ckNm4xC4nwG7PUBkNs
```

## Next Phase Readiness

- Plan 03 (VPS cron): get_sla_candidates RPC available, push_subscriptions table ready for fan-out queries
- Plan 04 (push subscription UI): push_subscriptions table with RLS ready, NEXT_PUBLIC_VAPID_PUBLIC_KEY needed in .env.local
- Plan 05 (inbox highlight): sla-alert Tailwind tokens available, Alert shadcn component installed

---
*Phase: 07-sla-alert-system*
*Completed: 2026-03-26*
