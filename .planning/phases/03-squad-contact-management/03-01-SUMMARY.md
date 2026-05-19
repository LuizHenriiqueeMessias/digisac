---
phase: 03-squad-contact-management
plan: 01
subsystem: foundation
tags: [shadcn, zod, rls, route-groups, validation]
dependency_graph:
  requires: [02-authentication]
  provides: [squad-validation-schemas, contact-validation-schema, admin-route-group, leader-route-group, squad-members-update-rls]
  affects: [03-02, 03-03, 03-04]
tech_stack:
  added: [shadcn/table, shadcn/alert-dialog, shadcn/badge, shadcn/dropdown-menu]
  patterns: [zod-validation-pt-br, next-route-groups, supabase-rls-admin-pattern]
key_files:
  created:
    - src/lib/validations/squad.ts
    - src/lib/validations/contact.ts
    - src/app/(admin)/layout.tsx
    - src/app/(leader)/layout.tsx
    - supabase/migrations/20260326000005_squad_members_update_policy.sql
    - src/components/ui/table.tsx
    - src/components/ui/alert-dialog.tsx
    - src/components/ui/badge.tsx
    - src/components/ui/dropdown-menu.tsx
  modified: []
decisions:
  - "Route group layouts use getUser() + profiles DB query (not getClaims()) for explicit role verification matching plan spec"
  - "contactSchema transforms empty string to null for optional default_squad_id FK"
metrics:
  duration: 2 min
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 9
  files_modified: 2
---

# Phase 3 Plan 01: Foundation — Validation Schemas, Route Groups, RLS Policy Summary

Phase 3 foundation: 5 shadcn UI components installed, Zod schemas with PT-BR messages for squad and contact forms, Next.js route group layouts gating admin/leader access, and the squad_members UPDATE RLS policy deployed to Supabase.

## Tasks Completed

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | Install shadcn components + create Zod validation schemas | aff2cce | table.tsx, alert-dialog.tsx, badge.tsx, dropdown-menu.tsx, squad.ts, contact.ts |
| 2 | Create route group layouts + squad_members UPDATE migration | b3aa0c9 | (admin)/layout.tsx, (leader)/layout.tsx, 20260326000005_squad_members_update_policy.sql |

## What Was Built

### shadcn Components Installed

Four components added to `src/components/ui/`: `table`, `alert-dialog`, `badge`, `dropdown-menu` (dialog was already present from Phase 2). All components are RSC-compatible (`rsc: true` in components.json).

### Zod Validation Schemas

**`src/lib/validations/squad.ts`** exports:
- `squadSchema` — name required, max 100 chars, PT-BR error messages
- `addMemberSchema` — user_id as UUID, role enum `['leader', 'agent']` with PT-BR message
- `SquadFormValues` and `AddMemberFormValues` inferred types

**`src/lib/validations/contact.ts`** exports:
- `contactSchema` — name required, phone validated with `^\+\d{7,15}$` regex, `default_squad_id` as optional UUID that transforms empty string to null
- `ContactFormValues` inferred type

### Route Group Layouts

**`src/app/(admin)/layout.tsx`** — Admin-only guard:
1. Calls `createClient()` and `getUser()`
2. Redirects unauthenticated users to `/login`
3. Queries `profiles` for role
4. Redirects non-admins to `/unauthorized`

**`src/app/(leader)/layout.tsx`** — Leader+admin guard:
1. Same auth check flow
2. Allows `['admin', 'leader']` roles, redirects agents to `/unauthorized`

### RLS Migration

**`supabase/migrations/20260326000005_squad_members_update_policy.sql`** adds `admins_update_squad_members` policy on `squad_members` for UPDATE, enabling admins to change member roles (SQUD-03). Follows the established pattern: `(select auth.uid())` for caching, `exists` subquery against `public.profiles`.

Migration deployed: confirmed in `supabase migration list` — both local and remote show `20260326000005`.

## Deviations from Plan

None — plan executed exactly as written.

## Self-Check

- src/lib/validations/squad.ts: EXISTS
- src/lib/validations/contact.ts: EXISTS
- src/app/(admin)/layout.tsx: EXISTS
- src/app/(leader)/layout.tsx: EXISTS
- supabase/migrations/20260326000005_squad_members_update_policy.sql: EXISTS
- src/components/ui/table.tsx: EXISTS
- src/components/ui/alert-dialog.tsx: EXISTS
- src/components/ui/badge.tsx: EXISTS
- src/components/ui/dropdown-menu.tsx: EXISTS
- Commit aff2cce: EXISTS
- Commit b3aa0c9: EXISTS
- TypeScript: PASSES (zero errors)
- Migration: APPLIED (local + remote synced)

## Self-Check: PASSED
