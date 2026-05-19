---
phase: 03-squad-contact-management
plan: "03"
subsystem: contacts-ui
tags: [contacts, crud, server-actions, filtering, react-hook-form]
dependency_graph:
  requires: ["03-01"]
  provides: ["contact-crud-ui", "contact-server-actions"]
  affects: ["05-inbox"]
tech_stack:
  added: []
  patterns:
    - "useActionState for Server Action form binding"
    - "Separate form schema (input shape) from validated schema (output shape with transform)"
    - "Supabase join reduce pattern for typed FK array results"
    - "Role-scoped dropdown: admin sees all squads, leader sees own squads via squad_members"
key_files:
  created:
    - src/actions/contact-actions.ts
    - src/app/(leader)/contacts/page.tsx
    - src/components/contacts/contact-table.tsx
    - src/components/contacts/contact-form.tsx
    - src/components/contacts/contact-filter.tsx
  modified: []
decisions:
  - "Separate contactFormSchema (input: string | undefined) from contactSchema (output: string | null) to satisfy react-hook-form resolver types — contactSchema transform makes output incompatible with form default values"
  - "Supabase FK join (squad_members -> squads) returns typed as array; used reduce with Array.isArray check to normalize to single object"
  - "ContactForm uses controlled open prop when called from table (edit mode) and internal state when rendered standalone (create mode) — single component handles both contexts"
metrics:
  duration: "4 min"
  completed_date: "2026-03-26"
  tasks_completed: 2
  files_created: 5
  files_modified: 0
---

# Phase 03 Plan 03: Contact List Page with CRUD and Squad Filtering Summary

Contact CRUD UI with Server Actions, role-scoped squad filter, duplicate phone detection via Postgres 23505 error code, and two distinct empty states.

## Tasks Completed

| Task | Description | Commit |
|------|-------------|--------|
| 1 | Contact Server Actions (createContact, updateContact, deleteContact) | 70ae3fe |
| 2 | Contact list page + table + form + filter components | 257393f |

## What Was Built

**src/actions/contact-actions.ts** — Three Server Actions with `'use server'` directive. `createContact` and `updateContact` validate with `contactSchema.safeParse`, detect duplicate phone via `error?.code === '23505'`, and return `{ errors: { phone: ['Este numero de telefone ja esta cadastrado.'] } }`. `deleteContact` is a direct call (not form action) returning `{ error?: string }`. All three call `revalidatePath('/contacts')` on success.

**src/app/(leader)/contacts/page.tsx** — Server Component. Awaits `searchParams` (Next.js 15 pattern). Fetches profile role and conditionally scopes `squadOptions`: admin gets all squads, leader gets only their squad_members squads. Builds contact query with optional `.eq('default_squad_id', squad)` filter when `?squad=` param is present. Renders header (h2 + ContactForm trigger), ContactFilter, and ContactTable.

**src/components/contacts/contact-filter.tsx** — Client Component. shadcn Select with `w-[200px]`. Uses `router.push('/contacts?squad=${value}')` or `router.push('/contacts')` for "Todos os squads". Sentinel value `__all__` for the all-squads option to avoid empty string ambiguity.

**src/components/contacts/contact-table.tsx** — Client Component. Table with columns Nome / Telefone / Squad Padrao / Acoes. DropdownMenu with MoreHorizontal trigger per row. AlertDialog for delete with "Excluindo..." pending state. Two empty states: "Nenhum contato encontrado" (no contacts at all) vs "Nenhum contato neste squad" (filtered result empty).

**src/components/contacts/contact-form.tsx** — Client Component. Handles both create (standalone trigger button "Novo Contato") and edit (controlled open from table) via props. Uses `useActionState` with `createContact` or `updateContact`. `react-hook-form` with separate `contactFormSchema` (input shape, `string | undefined`) to avoid type conflict with `contactSchema` transform output (`string | null`). Closes and resets form on `state.success`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Fixed TypeScript error: Supabase FK join returns array type**
- **Found during:** Task 2 — TypeScript compilation
- **Issue:** `squad_members.select('squad_id, squads(id, name)')` — Supabase infers `m.squads` as `{ id: any; name: any; }[]` (array), not a single object. The `.filter()` type predicate `s is { id: string; name: string }` was incompatible.
- **Fix:** Replaced `.map().filter()` chain with `.reduce()` that handles both array and object cases via `Array.isArray(s) ? s[0] : s`
- **Files modified:** src/app/(leader)/contacts/page.tsx
- **Commit:** 257393f

**2. [Rule 1 - Bug] Fixed TypeScript error: contactSchema resolver type mismatch**
- **Found during:** Task 2 — TypeScript compilation
- **Issue:** `contactSchema` uses `.transform(val => val || null)` making the output type `string | null`, but react-hook-form's `defaultValues` and `useForm<T>` expect the input type (`string | undefined`). The `zodResolver(contactSchema)` caused deep generic incompatibility.
- **Fix:** Created a separate `contactFormSchema` (z.object without transform) for use with `useForm`. The Server Action still uses the original `contactSchema` for validation. Removed unused `contactSchema` import.
- **Files modified:** src/components/contacts/contact-form.tsx
- **Commit:** 257393f

## Self-Check: PASSED

All 5 files exist on disk. Both commits (70ae3fe, 257393f) found in git log.
