# Phase 3: Squad + Contact Management - Research

**Researched:** 2026-03-26
**Domain:** Next.js App Router (Server Actions, Route Groups, RBAC middleware), Supabase RLS write policies, shadcn/ui data tables with URL-based filtering
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| SQUD-01 | Admin can create, edit, and delete squads | Server Action CRUD pattern + RLS admin-only write policy on squads table |
| SQUD-02 | Admin can add/remove members to squads | Server Action upsert/delete on squad_members + admin-only RLS write policy |
| SQUD-03 | Admin can assign squad leaders | Server Action updating squad_members.role = 'leader' + admin-only write |
| SQUD-04 | Leader can view members of their squad(s) | RLS SELECT on squad_members restricted to own squads via squad_id subquery |
| CONT-01 | Leader/Admin can create contacts with name and phone number | Server Action with Zod validation + dual-role write policy on contacts |
| CONT-02 | Leader/Admin can edit and delete contacts | Server Action update/delete + dual-role write policy; phone UNIQUE constraint prevents duplicates |
| CONT-03 | Leader/Admin can assign contacts to a default squad | contacts.default_squad_id FK already in schema; Server Action sets it |
| CONT-04 | Contact list filterable by squad | URL search params (nuqs or native searchParams prop) + server-side filtered Supabase query |
</phase_requirements>

---

## Summary

Phase 3 builds two admin/leader-facing management surfaces on top of the schema from Phase 1 and the auth session from Phase 2. It has no external integrations — all operations are straightforward CRUD against Supabase tables already defined in the database. The primary complexity is two-fold: RLS write policies that restrict mutations to the correct roles, and a Next.js App Router structure with route groups that enforce role-based access at the layout level.

The project is a Next.js App Router application (constraint from STATE.md). Phase 1 delivered the complete schema — `squads`, `squad_members`, and `contacts` tables all exist with RLS enabled. Phase 2 delivers auth sessions with the `profiles` table as the role source. Phase 3 consumes both: it reads `profiles.role` to gate mutations and uses `squad_members` to scope what leaders can see.

The standard approach for this phase is: Server Actions with Zod for CRUD, shadcn/ui Dialog and Table components for UI, URL search params (native `searchParams` prop in Server Components) for the contact list filter, and a middleware check that enforces the admin/leader route boundary. No real-time features are needed — these are management pages, not live data views.

**Primary recommendation:** Use Server Actions + `revalidatePath` as the mutation layer (no separate API routes needed), route groups `(admin)` and `(leader)` with their own `layout.tsx` files for role gates, shadcn/ui `DataTable` + `Dialog` for the CRUD UI, and native `searchParams` for the squad filter (no additional library needed for this simple case).

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Next.js | 16.2.1 | App Router, Server Actions, Route Groups, middleware | Project constraint; current npm version confirmed |
| @supabase/supabase-js | 2.100.0 | Database client | Project constraint; current confirmed |
| @supabase/ssr | 0.9.0 | Server/client cookie-based auth for App Router | Official Supabase SSR package; current confirmed |
| zod | 4.3.6 | Server-side form validation in Server Actions | Standard validation companion for Server Actions |
| react-hook-form | 7.72.0 | Client-side form state + field error display | Works with shadcn/ui Form component; integrates with Zod via resolvers |
| @hookform/resolvers | 5.2.2 | Zod adapter for react-hook-form | Bridge between Zod schemas and react-hook-form |

### UI Components (shadcn/ui)

| Component | Purpose | Add Command |
|-----------|---------|-------------|
| Table / DataTable | Contact and squad member list display | `npx shadcn@latest add table` |
| Dialog | Create/Edit squad and contact forms in modals | `npx shadcn@latest add dialog` |
| AlertDialog | Confirm before delete operations | `npx shadcn@latest add alert-dialog` |
| Form | Form wrapper with accessible error display | `npx shadcn@latest add form` |
| Input | Text inputs (name, phone) | `npx shadcn@latest add input` |
| Select | Squad assignment dropdown | `npx shadcn@latest add select` |
| Badge | Role indicator (leader/agent) in member list | `npx shadcn@latest add badge` |
| Button | Action triggers | `npx shadcn@latest add button` |
| Dropdown Menu | Row actions (Edit, Delete) per table row | `npx shadcn@latest add dropdown-menu` |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Native `searchParams` for filtering | nuqs (2.8.9) | nuqs adds type-safety and batched updates; for a single squad filter dropdown, native searchParams is sufficient and adds zero dependencies. Choose nuqs if filters grow to 3+ dimensions. |
| Server Actions for mutations | Route Handlers (API routes) | Route Handlers require client-side fetch + optimistic state; Server Actions integrate directly with forms and `revalidatePath` for instant cache invalidation. |
| react-hook-form | useActionState (React 19) | useActionState is simpler for basic forms; react-hook-form gives richer client-side field validation UX. Use react-hook-form for forms with >3 fields. |

**Installation:**
```bash
npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"
npx shadcn@latest init
npm install @supabase/supabase-js @supabase/ssr
npm install zod react-hook-form @hookform/resolvers
```

**Version verification:** Versions above confirmed against npm registry on 2026-03-26 via `npm view <package> version`.

---

## Architecture Patterns

### Recommended Project Structure

```
src/
├── app/
│   ├── (auth)/                    # Route group: unauthenticated routes
│   │   └── login/
│   │       └── page.tsx
│   ├── (admin)/                   # Route group: admin-only pages
│   │   ├── layout.tsx             # Redirects non-admins to /unauthorized
│   │   ├── squads/
│   │   │   └── page.tsx           # Squad list + CRUD
│   │   └── squads/[id]/
│   │       └── members/
│   │           └── page.tsx       # Member management for a squad
│   ├── (leader)/                  # Route group: leader + admin pages
│   │   ├── layout.tsx             # Redirects agents to /unauthorized
│   │   └── contacts/
│   │       └── page.tsx           # Contact list with squad filter
│   └── layout.tsx                 # Root layout
├── components/
│   ├── squads/
│   │   ├── squad-table.tsx        # Squad list table
│   │   ├── squad-form.tsx         # Create/edit form (Dialog)
│   │   └── member-table.tsx       # Squad member list
│   └── contacts/
│       ├── contact-table.tsx      # Contact list table
│       ├── contact-form.tsx       # Create/edit form (Dialog)
│       └── contact-filter.tsx     # Squad filter select (client)
├── lib/
│   ├── supabase/
│   │   ├── server.ts              # createClient() for Server Components + Actions
│   │   └── client.ts             # createClient() for Client Components
│   └── validations/
│       ├── squad.ts              # Zod schemas for squad forms
│       └── contact.ts            # Zod schemas for contact forms
├── actions/
│   ├── squad-actions.ts          # createSquad, updateSquad, deleteSquad, addMember, removeMember
│   └── contact-actions.ts        # createContact, updateContact, deleteContact
└── types/
    └── database.ts               # Generated by supabase gen types (from Phase 1)
```

### Pattern 1: Route Group Role Gate (Layout-Level RBAC)

**What:** Each route group has a `layout.tsx` that checks the user's role before rendering children. This is server-side enforcement — not middleware alone.

**When to use:** On `(admin)/layout.tsx` to require `role = 'admin'`, and `(leader)/layout.tsx` to require `role IN ('admin', 'leader')`.

**Example (admin-only layout):**
```typescript
// src/app/(admin)/layout.tsx
// Source: Supabase SSR docs + Next.js App Router route groups
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    redirect('/unauthorized')
  }

  return <>{children}</>
}
```

**Example (leader + admin layout):**
```typescript
// src/app/(leader)/layout.tsx
// Same pattern, different role check:
if (!['admin', 'leader'].includes(profile?.role ?? '')) {
  redirect('/unauthorized')
}
```

**Why layout over middleware:** Middleware runs before the request hits the server component tree and cannot access Supabase data directly without an extra DB query. Layouts run inside the React tree and can use the server client that already reads cookies. For a small internal tool, layout gates are simpler and sufficient.

### Pattern 2: Server Action CRUD with Zod

**What:** All mutations are Server Actions in `actions/` files. They validate input with Zod's `safeParse`, call Supabase, then `revalidatePath` to flush the Next.js cache.

**When to use:** Every create, update, and delete in this phase.

**Example (createSquad):**
```typescript
// src/actions/squad-actions.ts
// Source: Next.js official learn course "Mutating Data" + Supabase server client
'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

const SquadSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100),
})

export type ActionState = {
  errors?: { name?: string[] }
  message?: string
}

export async function createSquad(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const validated = SquadSchema.safeParse({
    name: formData.get('name'),
  })

  if (!validated.success) {
    return { errors: validated.error.flatten().fieldErrors }
  }

  const supabase = await createClient()
  const { error } = await supabase
    .from('squads')
    .insert({ name: validated.data.name })

  if (error) {
    return { message: 'Database error: ' + error.message }
  }

  revalidatePath('/squads')
  redirect('/squads')
}
```

**Form consumption with useActionState:**
```typescript
// src/components/squads/squad-form.tsx
'use client'
import { useActionState } from 'react'
import { createSquad, type ActionState } from '@/actions/squad-actions'

const initialState: ActionState = {}

export function SquadForm() {
  const [state, formAction, pending] = useActionState(createSquad, initialState)
  return (
    <form action={formAction}>
      <input name="name" />
      {state.errors?.name && <p>{state.errors.name[0]}</p>}
      <button disabled={pending}>Save</button>
    </form>
  )
}
```

### Pattern 3: Contact List with Server-Side Squad Filter

**What:** The contact list page is a Server Component that reads `searchParams.squad` from the URL and passes it to the Supabase query. A client-side `<Select>` updates the URL when the filter changes.

**When to use:** CONT-04 — contact list filterable by squad.

**Example (page.tsx):**
```typescript
// src/app/(leader)/contacts/page.tsx
// Source: Next.js official docs "Adding Search and Pagination"
import { createClient } from '@/lib/supabase/server'

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ squad?: string }>
}) {
  const { squad } = await searchParams
  const supabase = await createClient()

  let query = supabase.from('contacts').select('*, squads(name)')

  if (squad) {
    query = query.eq('default_squad_id', squad)
  }

  const { data: contacts } = await query.order('name')

  return <ContactTable contacts={contacts ?? []} />
}
```

**Note on searchParams type:** In Next.js 15, `searchParams` in page components is a Promise — must be `await`ed. This changed from Next.js 14 where it was a plain object.

### Pattern 4: Supabase Client Utilities

**What:** Two client factory functions — one for server, one for browser — following the official `@supabase/ssr` pattern.

**server.ts:**
```typescript
// src/lib/supabase/server.ts
// Source: https://supabase.com/docs/guides/auth/server-side/nextjs
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/types/database'

export async function createClient() {
  const cookieStore = await cookies()
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch { /* Server Component — ignore write errors */ }
        },
      },
    }
  )
}
```

**client.ts:**
```typescript
// src/lib/supabase/client.ts
import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/database'

export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  )
}
```

### Pattern 5: Supabase RLS Write Policies (Phase 3 additions)

Phase 1 delivered RLS SELECT policies. Phase 3 needs WRITE policies on `squads`, `squad_members`, and `contacts`. These go in a new migration file.

**Admin-only writes on squads:**
```sql
-- Source: Supabase RLS docs + STATE.md (profiles table as role source)
-- Squads: only admins can insert/update/delete
create policy "admins_insert_squads"
on public.squads for insert to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

create policy "admins_update_squads"
on public.squads for update to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

create policy "admins_delete_squads"
on public.squads for delete to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);
```

**Admin + Leader writes on contacts:**
```sql
-- Contacts: admins and leaders can insert/update/delete
create policy "admins_leaders_insert_contacts"
on public.contacts for insert to authenticated
with check (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);

create policy "admins_leaders_update_contacts"
on public.contacts for update to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);

create policy "admins_leaders_delete_contacts"
on public.contacts for delete to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role in ('admin', 'leader')
  )
);
```

**SELECT policies for squads and contacts (all authenticated users can read):**
```sql
-- Squads: all authenticated users can read (needed to populate dropdowns)
create policy "authenticated_select_squads"
on public.squads for select to authenticated
using (true);

-- Contacts: leaders see contacts in their squads + unassigned; admins see all
create policy "admins_select_all_contacts"
on public.contacts for select to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

create policy "leaders_select_own_squad_contacts"
on public.contacts for select to authenticated
using (
  default_squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
  or default_squad_id is null
);
```

### Anti-Patterns to Avoid

- **Middleware-only role enforcement:** Middleware can be bypassed by direct URL access in some configurations. Always double-enforce with a layout-level server-side check that queries the database.
- **Calling `auth.getSession()` in middleware:** Supabase docs explicitly state `getSession()` does not revalidate the Auth token. Use `getUser()` or `getClaims()` instead.
- **Passing user/role as a prop from layout to Server Actions:** Server Actions should call `createClient()` themselves and re-fetch the user. Never trust a role passed from the client side.
- **Forgetting `revalidatePath` after mutations:** Without it, the contact/squad list shows stale data after a create/update/delete.
- **Putting write RLS policies in the Phase 1 migration:** Phase 1 tables had RLS enabled but only received SELECT policies. Adding write policies as a new migration in Phase 3 keeps each phase's SQL self-contained and reviewable.
- **Using `auth.jwt()` to read role:** STATE.md locked decision — roles are in `profiles.role`, not JWT claims. Using `auth.jwt()` would require token reissuance on role changes.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Form validation in Server Action | Custom validation logic | Zod `safeParse` | Edge cases (type coercion, nested errors, custom messages) handled automatically |
| Confirm-before-delete UI | Custom confirm modal | shadcn/ui `AlertDialog` | Accessible, keyboard-friendly, consistent with design system |
| Data table with row actions | Custom HTML table | shadcn/ui `DataTable` + `DropdownMenu` | Sorting, responsive layout, consistent action pattern |
| URL search params management | `router.push` + manual URLSearchParams | Native `searchParams` prop in page.tsx | Server Components read URL state directly; no client-side JS needed for a single filter |
| Phone number format enforcement | Custom regex | Zod `z.string().regex(/^\+\d{10,15}$/)` | Covers international format; edge cases already handled |
| Duplicate phone prevention | Application-level check before insert | Supabase UNIQUE constraint on `contacts.phone` | DB constraint is atomic; application check has race conditions |

**Key insight:** The schema from Phase 1 already handles the hardest data-integrity problems (unique phone, unique squad membership). Phase 3 only needs to surface these constraints as user-friendly error messages in the UI.

---

## Common Pitfalls

### Pitfall 1: searchParams Is a Promise in Next.js 15

**What goes wrong:** Code written for Next.js 14 reads `searchParams.squad` directly. In Next.js 15, `searchParams` in page components is a `Promise<{...}>` — accessing it without `await` returns `undefined`.

**Why it happens:** Next.js 15 made `searchParams` (and `params`) async to align with the async Server Component model.

**How to avoid:** Always `await searchParams` in page components:
```typescript
export default async function Page({ searchParams }: { searchParams: Promise<{ squad?: string }> }) {
  const { squad } = await searchParams
}
```

**Warning signs:** Filter dropdown appears to work but server query always returns unfiltered results.

### Pitfall 2: RLS Write Policy Missing Causes Silent 0 Rows Affected

**What goes wrong:** Admin submits the create squad form, no error is thrown, but the squad never appears. Supabase silently drops inserts that violate RLS without an error to the client.

**Why it happens:** RLS enabled without a write policy means `0 rows inserted` — Supabase returns success with count 0.

**How to avoid:** After every INSERT in a Server Action, check `count === 0` or use `.select()` after insert to detect RLS-blocked writes:
```typescript
const { data, error } = await supabase.from('squads').insert({ name }).select().single()
if (!data) {
  return { message: 'Permission denied or database error' }
}
```

**Warning signs:** Action returns no error but the list page doesn't show the new item.

### Pitfall 3: Leader Can See All Squads Via Dropdown

**What goes wrong:** The "assign contact to squad" dropdown fetches all squads and shows squads the leader is not a member of. Leader assigns a contact to another squad they manage and the contact disappears from their list.

**Why it happens:** Squad SELECT was granted to all authenticated users (needed for the dropdown). Leaders can technically query any squad name even though they can't see conversations.

**How to avoid:** When building the squad assignment dropdown for leaders, filter the options client-side or server-side to only include squads the leader is a member of:
```typescript
// In the contacts page Server Component, scope squad dropdown to leader's squads
const { data: mySquads } = await supabase
  .from('squad_members')
  .select('squad_id, squads(id, name)')
  .eq('user_id', user.id)
```

**Warning signs:** Leader-facing UI shows squad names they didn't create and shouldn't manage.

### Pitfall 4: phone UNIQUE Constraint Returns Cryptic 23505 Error

**What goes wrong:** User tries to create a contact with a phone number that already exists. Supabase returns error code `23505` (unique violation). If uncaught, this surfaces as a generic "Database error" to the user.

**Why it happens:** The UNIQUE constraint on `contacts.phone` is correct behavior, but the error code is Postgres-specific and not human-readable.

**How to avoid:** In the `createContact` and `updateContact` Server Actions, check `error.code === '23505'` and return a specific field error:
```typescript
if (error?.code === '23505') {
  return { errors: { phone: ['This phone number is already registered'] } }
}
```

**Warning signs:** Form shows "Database error" instead of a specific field message when a duplicate phone is submitted.

### Pitfall 5: Missing squad_members SELECT Policy Breaks Leader View

**What goes wrong:** SQUD-04 requires leaders to view their squad's members. If `squad_members` has no SELECT policy for leaders, the member list returns empty even though data exists.

**Why it happens:** Phase 1 defined the schema and enabled RLS, but SELECT policies for squad_members may have only covered conversations-related reads. Management UI requires leaders to SELECT from squad_members directly.

**How to avoid:** Add an explicit SELECT policy on squad_members for leaders:
```sql
-- Leaders can see members of squads they belong to
create policy "members_select_own_squads"
on public.squad_members for select to authenticated
using (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- Admins can see all members
create policy "admins_select_all_members"
on public.squad_members for select to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);
```

---

## Code Examples

### Complete Contact Form with Zod + useActionState

```typescript
// src/actions/contact-actions.ts
'use server'
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

const ContactSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  phone: z.string().regex(/^\+\d{7,15}$/, 'Use international format: +5511999999999'),
  default_squad_id: z.string().uuid().optional().or(z.literal('')),
})

export type ContactActionState = {
  errors?: { name?: string[]; phone?: string[]; default_squad_id?: string[] }
  message?: string
}

export async function createContact(
  _prev: ContactActionState,
  formData: FormData
): Promise<ContactActionState> {
  const validated = ContactSchema.safeParse({
    name: formData.get('name'),
    phone: formData.get('phone'),
    default_squad_id: formData.get('default_squad_id') || undefined,
  })

  if (!validated.success) {
    return { errors: validated.error.flatten().fieldErrors }
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('contacts')
    .insert({
      name: validated.data.name,
      phone: validated.data.phone,
      default_squad_id: validated.data.default_squad_id || null,
    })
    .select()
    .single()

  if (error?.code === '23505') {
    return { errors: { phone: ['This phone number is already registered'] } }
  }
  if (error || !data) {
    return { message: 'Failed to create contact' }
  }

  revalidatePath('/contacts')
  return { message: 'Contact created' }
}
```

### Squad Member Add/Remove Actions

```typescript
// src/actions/squad-actions.ts (add member)
export async function addMember(
  squadId: string,
  userId: string,
  role: 'leader' | 'agent' = 'agent'
): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('squad_members')
    .insert({ squad_id: squadId, user_id: userId, role })

  if (error?.code === '23505') {
    return { error: 'User is already a member of this squad' }
  }
  if (error) return { error: error.message }

  revalidatePath(`/squads/${squadId}/members`)
  return {}
}

export async function removeMember(squadId: string, userId: string): Promise<{ error?: string }> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('squad_members')
    .delete()
    .eq('squad_id', squadId)
    .eq('user_id', userId)

  if (error) return { error: error.message }

  revalidatePath(`/squads/${squadId}/members`)
  return {}
}
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `useFormState` (React 18) | `useActionState` (React 19 / Next.js 15) | Next.js 15 / React 19 release | API is cleaner; `useFormState` still works but deprecated |
| `getSession()` in middleware | `getUser()` or `getClaims()` in middleware | Supabase SSR v0.5+ docs update | Security: `getSession()` doesn't revalidate JWT; `getUser()` always verifies with server |
| Route Handlers for CRUD | Server Actions + `revalidatePath` | Next.js 13.4+ | Eliminates client-side fetch boilerplate; form can work without JS |
| `searchParams` as sync object | `searchParams` as `Promise` in Next.js 15 | Next.js 15.0 | Must `await searchParams` in page components |
| `@supabase/auth-helpers-nextjs` | `@supabase/ssr` | 2024 (auth-helpers deprecated) | Single package for all server-side Supabase client creation |

**Deprecated/outdated:**
- `@supabase/auth-helpers-nextjs`: Replaced by `@supabase/ssr`. Do not use in new code.
- `useFormState` from `react-dom`: Replaced by `useActionState` from `react`. Old import still works in React 19 but is deprecated.
- `supabase.auth.getSession()` on the server: Replaced by `supabase.auth.getUser()`. `getSession()` reads from cookies without server verification.

---

## Open Questions

1. **Does Phase 2 deliver `lib/supabase/server.ts` and `middleware.ts`?**
   - What we know: Phase 2 is Auth. It must create the Supabase client utilities and middleware for session management.
   - What's unclear: Whether Phase 2 creates the `lib/supabase/` files, or whether Phase 3 needs to create them.
   - Recommendation: Phase 3 planner should include a Wave 0 task to check if `src/lib/supabase/server.ts` exists and create it if not. Do not assume Phase 2 left it in place.

2. **Should contacts without a `default_squad_id` be visible to leaders?**
   - What we know: The RLS policy above makes `default_squad_id IS NULL` contacts visible to all leaders. This is a policy choice.
   - What's unclear: Business rule — should unassigned contacts be shared across all leaders, or should they be admin-only?
   - Recommendation: Make unassigned contacts visible to all leaders (current policy). This is the most permissive interpretation and easiest to tighten later.

3. **Can a user be a leader in one squad and an agent in another?**
   - What we know: `squad_members.role` supports per-squad roles. `profiles.role` is the system-wide role.
   - What's unclear: The success criteria says "Leader can view members of their own squad(s)" — implies a user CAN have multiple squads. Phase 3 should treat `profiles.role = 'leader'` as the gate for the contact management UI, independent of which squads they lead.
   - Recommendation: `(leader)/layout.tsx` checks `profiles.role IN ('admin', 'leader')`. The per-squad `squad_members.role` is used in Phase 5 for conversation visibility but is not relevant here.

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected — greenfield project; Wave 0 must create |
| Config file | None — see Wave 0 gaps |
| Quick run command | `npx tsc --noEmit` (TypeScript type check, no compilation) |
| Full suite command | Manual browser verification + `npx tsc --noEmit` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SQUD-01 | Admin can create/edit/delete squads | smoke | Manual: log in as admin, create squad, verify in list | ❌ Wave 0 (manual) |
| SQUD-02 | Admin can add/remove squad members | smoke | Manual: add user to squad, verify in member list | ❌ Wave 0 (manual) |
| SQUD-03 | Admin can assign squad leaders | smoke | Manual: set member role=leader, verify badge changes | ❌ Wave 0 (manual) |
| SQUD-04 | Leader sees only own squad members | integration | Manual: log in as leader, verify other squad members not visible | ❌ Wave 0 (manual) |
| CONT-01 | Leader/Admin creates contact with name+phone | smoke | Manual: create contact, verify in list | ❌ Wave 0 (manual) |
| CONT-02 | Leader/Admin edits and deletes contacts | smoke | Manual: edit name, delete contact, verify changes | ❌ Wave 0 (manual) |
| CONT-03 | Contact assigned to default squad | smoke | Manual: create contact with squad, verify default_squad_id set | ❌ Wave 0 (manual) |
| CONT-04 | Contact list filtered by squad | smoke | `npx tsc --noEmit` (type-check searchParams usage) + manual filter test | ❌ Wave 0 |

**All behavioral tests are manual-only** because they require an authenticated Supabase session with real JWT tokens. Automated browser testing (Playwright/Cypress) is out of scope for Phase 3 — the project has no test runner yet.

The TypeScript check (`npx tsc --noEmit`) catches type errors in Server Actions, Supabase query types, and Server Component props automatically on every save.

### Sampling Rate

- **Per task commit:** `npx tsc --noEmit` (fails fast on type errors)
- **Per wave merge:** Full manual smoke test checklist per success criterion
- **Phase gate:** All 5 success criteria manually verified before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] `src/lib/supabase/server.ts` — check if Phase 2 created it; create if not
- [ ] `src/lib/supabase/client.ts` — check if Phase 2 created it; create if not
- [ ] `src/types/database.ts` — must exist from Phase 1; if missing, run `npm run db:types`
- [ ] TypeScript config: `tsconfig.json` — verify `"strict": true` is set
- [ ] `src/app/(admin)/` and `src/app/(leader)/` route group directories
- [ ] New migration file for Phase 3 RLS write policies: `supabase/migrations/YYYYMMDDXXXXXX_phase3_rls_write_policies.sql`

---

## Sources

### Primary (HIGH confidence)
- [Supabase SSR Next.js Guide](https://supabase.com/docs/guides/auth/server-side/nextjs) — `createServerClient`, `createBrowserClient`, middleware pattern, `getUser()` vs `getSession()` guidance
- [Next.js Learn: Mutating Data](https://nextjs.org/learn/dashboard-app/mutating-data) — Server Action CRUD with Zod, `revalidatePath`, `redirect`, `.bind()` for ID passing
- [Next.js Learn: Adding Search and Pagination](https://nextjs.org/learn/dashboard-app/adding-search-and-pagination) — `searchParams` prop pattern for server-side filtering
- [Supabase RLS Docs](https://supabase.com/docs/guides/database/postgres/row-level-security) — INSERT/UPDATE/DELETE policy syntax, `with check` vs `using`, admin bypass patterns
- [Next.js Route Groups Docs](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups) — `(groupname)` folder convention, separate layouts per group
- [Phase 1 RESEARCH.md](.planning/phases/01-database-foundation/01-RESEARCH.md) — Schema definitions, RLS SELECT policy patterns, `(select auth.uid())` caching, profiles-as-role-source decision

### Secondary (MEDIUM confidence)
- [Supabase RLS Best Practices — makerkit.dev](https://makerkit.dev/blog/tutorials/supabase-rls-best-practices) — Role hierarchy patterns for multi-tenant apps
- [CRUD Operations with Server Actions — makerkit.dev](https://makerkit.dev/courses/nextjs-app-router/managing-posts) — `revalidatePath` + Supabase mutation pattern
- [Next.js App Router project structure — wisp.blog](https://www.wisp.blog/blog/the-ultimate-guide-to-organizing-your-nextjs-15-project-structure) — Folder conventions for src/app, colocated actions pattern
- [shadcn/ui DataTable docs](https://ui.shadcn.com/docs/components/radix/data-table) — Table + DropdownMenu row actions pattern

### Tertiary (LOW confidence)
- [Handling Forms with Server Actions — freeCodeCamp](https://www.freecodecamp.org/news/handling-forms-nextjs-server-actions-zod/) — `useActionState` + Zod pattern (single source, but consistent with official Next.js docs)

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — all versions confirmed against npm registry 2026-03-26
- Server Action CRUD pattern: HIGH — verified against official Next.js learn course
- Supabase client utilities: HIGH — verified against official Supabase SSR docs
- RLS write policies: HIGH — pattern consistent with official RLS docs + Phase 1 established patterns
- Route group RBAC: HIGH — verified against official Next.js route groups docs
- shadcn/ui component selection: MEDIUM — based on official docs + community patterns; specific component choices may vary
- Contact filter pattern: HIGH — verified against official Next.js searchParams documentation

**Research date:** 2026-03-26
**Valid until:** 2026-04-26 (30-day window; Next.js and Supabase are stable for this version range)
