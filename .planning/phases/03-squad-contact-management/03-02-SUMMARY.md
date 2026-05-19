---
phase: 03-squad-contact-management
plan: 02
subsystem: squad-crud
tags: [server-actions, react-hook-form, shadcn, useActionState, zod, rls]
dependency_graph:
  requires: [03-01]
  provides: [squad-list-page, squad-server-actions, squad-form-dialog, squad-table]
  affects: [03-03, 03-04]
tech_stack:
  added: []
  patterns: [server-actions-with-useActionState, controlled-dialog-from-table, useTransition-delete]
key_files:
  created:
    - src/actions/squad-actions.ts
    - src/app/(admin)/squads/page.tsx
    - src/components/squads/squad-table.tsx
    - src/components/squads/squad-form.tsx
  modified: []
decisions:
  - "SquadForm uses single useState for create-mode open state; edit-mode open controlled by SquadTable parent via props — avoids duplicate dialog instances"
  - "deleteSquad called directly (not form action) with useTransition for in-flight pending state, not useActionState"
  - "Pre-existing TS errors in untracked contact-form.tsx and contacts/page.tsx deferred to plan 03-03 (their owning plan)"
metrics:
  duration: 4 min
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 4
  files_modified: 0
---

# Phase 3 Plan 02: Squad List Page — Full CRUD Summary

Squad CRUD UI: Server Actions with Zod validation, a Server Component page fetching squads with member count, a Client Component table with DropdownMenu row actions, and a controlled Dialog form for create/edit — all in PT-BR.

## Tasks Completed

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | Squad Server Actions (createSquad, updateSquad, deleteSquad) | 55a1fc3 | src/actions/squad-actions.ts |
| 2 | Squad list page + table + form components | 86f0361 | src/app/(admin)/squads/page.tsx, src/components/squads/squad-table.tsx, src/components/squads/squad-form.tsx |

## What Was Built

### Server Actions (`src/actions/squad-actions.ts`)

Three `'use server'` actions sharing an `ActionState` type:

- **`createSquad`** — validates via `squadSchema.safeParse`, inserts with `.select().single()` to detect RLS blocks, calls `revalidatePath('/squads')`, returns `{ success: true }` — no redirect (client closes dialog).
- **`updateSquad`** — reads `id` from formData hidden input, validates name, updates with `.select().single()`, revalidates.
- **`deleteSquad`** — direct call (not form action), called with squad id string, returns `{ error? }` for client error handling.

Each action calls `await createClient()` for a fresh session-bound Supabase client.

### Squad List Page (`src/app/(admin)/squads/page.tsx`)

Server Component behind the `(admin)` route group guard. Fetches `squads` with `squad_members(count)` via Supabase join, passes to `SquadTable`. Layout: `max-w-5xl mx-auto` container, flex page header with title left and `SquadForm` trigger right.

### Squad Table (`src/components/squads/squad-table.tsx`)

Client Component. Renders shadcn `<Table>` with columns: Nome | Membros | Ações.

Key behaviors:
- **Membros column:** `squad.squad_members[0]?.count ?? 0`
- **Row actions via `DropdownMenu`:** Editar (sets `editingSquad` state) | Gerenciar membros (Link to `/squads/[id]/members`) | Excluir (sets `deletingSquad` state)
- **Edit dialog:** Controlled `SquadForm` rendered when `editingSquad !== null`
- **Delete `AlertDialog`:** `useTransition` drives `isPending`, shows "Excluindo..." on action button, error shown inline if delete fails
- **Empty state:** Centered within table boundary — "Nenhum squad encontrado" heading + "Crie o primeiro squad para organizar sua equipe." body

### Squad Form (`src/components/squads/squad-form.tsx`)

Client Component. Dual-mode:
- **Create mode** (no `squad` prop): renders "Novo Squad" `<Button>` inline; manages `internalOpen` state
- **Edit mode** (`squad` prop present): no trigger rendered; open controlled by `SquadTable` via `open` + `onOpenChange` props

Form uses `react-hook-form` with `zodResolver(squadSchema)`. Submits via `useActionState(createSquad | updateSquad)`. On `state.success`: resets form, closes dialog. On `state.errors?.name`: sets field error via `form.setError`. Hidden `<input name="id">` included in edit mode.

## Deviations from Plan

### Auto-fixed Issues

None.

### Out-of-Scope Pre-existing Issues (Deferred)

Two pre-existing TypeScript errors found in untracked files created in a prior session:
- `src/components/contacts/contact-form.tsx` — `default_squad_id` type mismatch (`string | null` vs `string | undefined`)
- `src/app/(leader)/contacts/page.tsx` — squad mapping type error

Logged to `deferred-items.md`. These files are owned by plan 03-03 which should fix them.

## Self-Check

- src/actions/squad-actions.ts: EXISTS
- src/app/(admin)/squads/page.tsx: EXISTS
- src/components/squads/squad-table.tsx: EXISTS
- src/components/squads/squad-form.tsx: EXISTS
- Commit 55a1fc3: EXISTS
- Commit 86f0361: EXISTS
- TypeScript (new files): PASSES (zero errors)

## Self-Check: PASSED
