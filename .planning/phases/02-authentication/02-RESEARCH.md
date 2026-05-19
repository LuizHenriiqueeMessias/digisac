# Phase 2: Authentication - Research

**Researched:** 2026-03-26
**Domain:** Supabase Auth, @supabase/ssr, Next.js App Router middleware, RBAC with JWT custom claims
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| AUTH-01 | Admin can create user accounts with email and password | `supabase.auth.admin.createUser()` called from a Next.js Route Handler using a service_role client; requires `email_confirm: true` to skip email verification for internal tool |
| AUTH-02 | User can log in with email and password | `supabase.auth.signInWithPassword()` called from a Client Component; sets HTTP-only cookie session managed by @supabase/ssr middleware |
| AUTH-03 | User session persists across browser refresh | @supabase/ssr middleware refreshes expired tokens on every request; session stored in HTTP-only cookies not localStorage; middleware calls `getClaims()` which auto-refreshes nearing-expiry tokens |
| AUTH-04 | Three role levels enforced: Admin, Leader, Agent | Roles read from `profiles.role` column (already designed in Phase 1); middleware reads role from JWT custom claim injected by a Postgres custom access token hook; route matrix enforced in middleware.ts |
</phase_requirements>

---

## Summary

Phase 2 wires Supabase Auth into the Next.js App Router using the `@supabase/ssr` package (v0.9.0). The core pattern is cookie-based session management: middleware runs on every request, refreshes expired tokens, and injects both the user identity and role claim into Server Components via the cookie layer.

The three-role enforcement (Admin, Leader, Agent) is implemented at two levels: (1) the Next.js middleware redirects requests to wrong-role routes before the page renders; (2) Supabase RLS policies (already written in Phase 1) enforce the same rules at the database layer. The role is sourced from `profiles.role` — a Phase 1 locked decision documented in STATE.md. A PostgreSQL custom access token hook injects this value into the JWT at login time so middleware can read it without a round-trip to the database on every request.

Admin-only user creation uses a Supabase admin client (service_role key) in a Next.js Route Handler. This is the only place the service_role key is used. The login page is a Client Component that calls `signInWithPassword()` directly; the middleware handles session cookie management automatically.

**Primary recommendation:** Use @supabase/ssr 0.9.0 with the three-file client pattern (middleware utility, server utility, browser utility) plus a custom access token hook that embeds `profiles.role` into the JWT claim `user_role`. Read `user_role` from the JWT in middleware for route-level RBAC enforcement.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| @supabase/ssr | 0.9.0 (latest) | SSR-safe Supabase clients; cookie-based session management | Official Supabase package for Next.js App Router — replaces deprecated @supabase/auth-helpers-nextjs |
| @supabase/supabase-js | 2.100.0 (latest) | Supabase JS client; auth.admin.createUser; signInWithPassword | Required peer dependency of @supabase/ssr |
| next | 16.2.1 (current) | App Router, Server Components, middleware, Route Handlers | Project constraint |
| server-only | 0.0.1 | Import guard that prevents server utilities from being bundled client-side | Small safety net; use in lib/supabase/server.ts and lib/supabase/admin.ts |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| jwt-decode | ~4.x | Decode JWT access_token to extract custom claims on the client | Only needed if role must be read client-side; middleware reads it server-side from getClaims() |

### Deprecated — Do Not Use

| Package | Replacement | Reason |
|---------|-------------|--------|
| @supabase/auth-helpers-nextjs | @supabase/ssr | Explicitly deprecated; Supabase docs state all fixes are in @supabase/ssr |

**Installation:**
```bash
npm install @supabase/supabase-js @supabase/ssr server-only
```

**Version verification (run before writing package.json):**
```bash
npm view @supabase/ssr version       # 0.9.0 verified 2026-03-26
npm view @supabase/supabase-js version  # 2.100.0 verified 2026-03-26
npm view next version               # 16.2.1 verified 2026-03-26
```

---

## Architecture Patterns

### Recommended Project Structure

```
src/
├── lib/
│   └── supabase/
│       ├── client.ts          # createBrowserClient — Client Components only
│       ├── server.ts          # createServerClient with cookies() — Server Components, Server Actions, Route Handlers
│       ├── admin.ts           # createClient with service_role — Route Handlers only, never exposed client-side
│       └── middleware.ts      # updateSession() — called from root middleware.ts
├── app/
│   ├── (auth)/
│   │   └── login/
│   │       └── page.tsx       # Login Client Component
│   ├── (protected)/
│   │   ├── layout.tsx         # Auth guard layout; reads user from server client
│   │   ├── inbox/             # Agent + Leader + Admin
│   │   ├── admin/             # Admin only
│   │   └── ...
│   └── unauthorized/
│       └── page.tsx           # Shown when role doesn't match route
└── middleware.ts               # Root middleware — calls updateSession, enforces RBAC
supabase/
└── migrations/
    └── 20260326000004_auth_hook.sql   # Custom access token hook function
```

### Pattern 1: Browser Client (Client Components)

**What:** Singleton browser client using `createBrowserClient`. Calling `createBrowserClient` multiple times returns the same instance.
**When to use:** Any `'use client'` component that needs Supabase (login form, auth state listener).

```typescript
// Source: https://supabase.com/docs/guides/auth/server-side/creating-a-client
// src/lib/supabase/client.ts
import { createBrowserClient } from '@supabase/ssr'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}
```

### Pattern 2: Server Client (Server Components, Server Actions, Route Handlers)

**What:** Server-side client that reads/writes cookies via `next/headers`. The `cookies()` call is async in Next.js 15+.
**When to use:** Every server-side operation that needs the current user's session.

```typescript
// Source: https://supabase.com/docs/guides/auth/server-side/nextjs
// src/lib/supabase/server.ts
import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // Server Component context — ignored; middleware handles refresh
          }
        },
      },
    }
  )
}
```

### Pattern 3: Admin Client (service_role, Route Handlers only)

**What:** Supabase client initialized with the service_role key. Bypasses RLS. Used exclusively for `auth.admin.createUser()`.
**When to use:** Only inside `/app/api/admin/users/route.ts` (POST handler for AUTH-01). Never import in Client Components or middleware.

```typescript
// src/lib/supabase/admin.ts
import 'server-only'
import { createClient } from '@supabase/supabase-js'

export function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    }
  )
}
```

### Pattern 4: Middleware — Session Refresh + RBAC

**What:** Root middleware runs on every request. It calls `getClaims()` (validates JWT locally, no network round-trip for asymmetric keys), extracts the `user_role` custom claim, and enforces the route access matrix.
**When to use:** This is the single enforcement point for all protected routes.

```typescript
// Source: https://supabase.com/docs/guides/auth/server-side/nextjs
// src/lib/supabase/middleware.ts
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// Route access matrix — first matching prefix wins
const ROUTE_RULES: { prefix: string; roles: string[] }[] = [
  { prefix: '/admin', roles: ['admin'] },
  { prefix: '/leaders', roles: ['admin', 'leader'] },
  { prefix: '/inbox', roles: ['admin', 'leader', 'agent'] },
  { prefix: '/api/admin', roles: ['admin'] },
]

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // getClaims() validates JWT signature locally (no network). Auto-refreshes nearing-expiry tokens.
  // NEVER use getSession() here — it does not revalidate the JWT.
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims

  const { pathname } = request.nextUrl

  // Unauthenticated: redirect to login (preserve intended destination)
  if (!claims && pathname !== '/login') {
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = '/login'
    loginUrl.searchParams.set('redirect', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Authenticated: enforce role-based route access
  if (claims) {
    const userRole = (claims as any).user_role as string | undefined

    for (const rule of ROUTE_RULES) {
      if (pathname.startsWith(rule.prefix)) {
        if (!userRole || !rule.roles.includes(userRole)) {
          return NextResponse.redirect(new URL('/unauthorized', request.url))
        }
        break
      }
    }
  }

  return response
}
```

```typescript
// middleware.ts (project root or src/)
import { updateSession } from '@/lib/supabase/middleware'
import type { NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files and Next.js internals.
     * Supabase docs recommend this exact pattern.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
```

### Pattern 5: Custom Access Token Hook — Inject role into JWT

**What:** A PostgreSQL function registered in Supabase Dashboard > Authentication > Hooks. Runs before every JWT is issued. Reads `profiles.role` for the user and injects it as `user_role` in the JWT claims.
**When to use:** Required to avoid a database round-trip on every middleware execution. Without this, middleware would need to query `profiles` on every request.

**Critical permissions:** The `supabase_auth_admin` role must be granted SELECT on `profiles`; revoke from `authenticated` and `anon` to prevent users from bypassing role checks.

```sql
-- Source: https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook
-- supabase/migrations/20260326000004_auth_hook.sql

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
as $$
declare
  claims   jsonb;
  user_role text;
begin
  -- Read role from profiles table (Phase 1 schema)
  select role
    into user_role
    from public.profiles
   where user_id = (event->>'user_id')::uuid;

  claims := event->'claims';

  -- Inject user_role into JWT claims (null if profile not yet created)
  claims := jsonb_set(claims, '{user_role}', to_jsonb(user_role));

  event := jsonb_set(event, '{claims}', claims);
  return event;
end;
$$;

-- Grant auth system access to profiles; deny direct user access
grant execute on function public.custom_access_token_hook to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon, public;
grant select on table public.profiles to supabase_auth_admin;
```

**After creating:** Register in Supabase Dashboard > Authentication > Hooks > `custom_access_token` > select `public.custom_access_token_hook`.

### Pattern 6: Admin Create User (AUTH-01)

**What:** A POST Route Handler that wraps `auth.admin.createUser()`. Only accessible by users with the `admin` role (enforced by middleware at `/api/admin/`).

```typescript
// src/app/api/admin/users/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: NextRequest) {
  // Double-check caller is admin (middleware already enforces this,
  // but defense-in-depth for direct API calls)
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  if ((claims?.claims as any)?.user_role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { email, password, fullName, role } = await request.json()

  const adminClient = createAdminClient()

  // email_confirm: true skips email verification — appropriate for internal tool
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }

  // Insert profile row with the desired role
  const { error: profileError } = await adminClient
    .from('profiles')
    .insert({
      user_id: data.user.id,
      full_name: fullName,
      role: role ?? 'agent',
    })

  if (profileError) {
    // Rollback: delete the auth user to avoid orphaned auth records
    await adminClient.auth.admin.deleteUser(data.user.id)
    return NextResponse.json({ error: profileError.message }, { status: 500 })
  }

  return NextResponse.json({ user: data.user }, { status: 201 })
}
```

### Pattern 7: Login Page (AUTH-02, AUTH-03)

**What:** A Client Component that calls `signInWithPassword()`. Session cookies are set by the @supabase/ssr middleware automatically. No manual cookie handling needed.

```typescript
// src/app/(auth)/login/page.tsx
'use client'
import { useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

export default function LoginPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = searchParams.get('redirect') || '/inbox'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      setError(error.message)
    } else {
      router.replace(redirect)
    }
  }

  return (
    <form onSubmit={handleLogin}>
      <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
      <input type="password" value={password} onChange={e => setPassword(e.target.value)} required />
      {error && <p>{error}</p>}
      <button type="submit">Entrar</button>
    </form>
  )
}
```

### Anti-Patterns to Avoid

- **Using `getSession()` in server code:** It reads from cookie without re-validating the JWT. Anyone who can forge a cookie can spoof a session. Always use `getClaims()` on the server.
- **Service_role key in Client Components or middleware:** The service_role key bypasses RLS entirely. Exposing it client-side means anyone can read/write all data. Keep it in `server-only` files and `.env.local` (not `NEXT_PUBLIC_`).
- **Reading role from `profiles` in middleware:** This would require a DB query on every request. Use the JWT custom claim (`user_role`) instead — it's embedded at login and validated locally.
- **Profile not created before role claim needed:** The auth hook runs at JWT issuance. If a user logs in before their `profiles` row exists, `user_role` will be null and they'll be denied all protected routes. Always insert the `profiles` row atomically with `createUser`.
- **Middleware not calling `getClaims()`:** If middleware only reads cookies without calling `getClaims()`, expired tokens are not refreshed and Server Components will receive stale sessions.
- **Skipping the `email_confirm: true` flag:** Without it, `createUser` creates an unconfirmed user who cannot log in. For this internal tool with no email server, always confirm immediately.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Session cookie management | Custom JWT cookie logic | @supabase/ssr middleware pattern | HTTP-only cookies, CSRF handling, token refresh — all handled; getting this wrong creates auth bypasses |
| Password hashing | bcrypt in app code | Supabase Auth (Postgres `pgcrypto`) | Supabase handles bcrypt rounds, salt, timing-safe comparison |
| Token refresh logic | Manual refresh timer in React | @supabase/ssr `getClaims()` in middleware | Middleware refreshes on every request; handles edge cases like tab focus refresh |
| Role enforcement per-route | per-page `if (role !== 'admin') redirect()` | Single `middleware.ts` ROUTE_RULES matrix | Scattered checks are easy to miss; centralized matrix is auditable |
| User invite emails | Custom email + token system | `adminClient.auth.admin.createUser` with `email_confirm: true` | Internal tool; no email server needed; admin sets password at creation |

**Key insight:** The @supabase/ssr package was specifically built to solve the "Server Components can't write cookies" problem. Any custom cookie solution will miss edge cases around token refresh timing.

---

## Common Pitfalls

### Pitfall 1: getSession() in Middleware
**What goes wrong:** Using `supabase.auth.getSession()` in middleware instead of `getClaims()`. The session appears valid but the JWT is not re-validated against the auth server's public keys.
**Why it happens:** `getSession()` is familiar from client-side code; docs previously recommended it.
**How to avoid:** Always use `getClaims()` in middleware and Server Components. The official Supabase docs (2025) explicitly warn: "Never trust `getSession()` inside server code."
**Warning signs:** Auth tests pass but a manually constructed cookie bypasses auth.

### Pitfall 2: Orphaned Auth User (No Profile Row)
**What goes wrong:** `auth.admin.createUser()` succeeds but the `profiles` INSERT fails. The user exists in `auth.users` but has no profile. They can log in but the JWT hook returns `user_role: null`, blocking all protected routes.
**Why it happens:** Two-step creation (auth user + profile) is not atomic.
**How to avoid:** In the Route Handler, if the profile INSERT fails, immediately call `adminClient.auth.admin.deleteUser(user.id)` to roll back. Return an error to the admin UI.
**Warning signs:** User can log in but gets redirected to `/unauthorized` immediately.

### Pitfall 3: JWT Role Claim Stale After Role Change
**What goes wrong:** Admin changes a user's role in the `profiles` table. The user's existing JWT still carries the old `user_role` claim. They continue to access pages they should no longer see until their JWT expires (default: 1 hour).
**Why it happens:** The custom access token hook only runs at JWT issuance. Already-issued JWTs are not invalidated by profile updates.
**How to avoid:** For this v1 internal tool, accept the 1-hour maximum staleness. Document it. If immediate effect is required, use Supabase Dashboard > Authentication > Revoke user session.
**Warning signs:** Role change in admin panel has no immediate effect on active session.

### Pitfall 4: Middleware Matcher Too Broad or Too Narrow
**What goes wrong:** Either middleware runs on static assets (performance hit) or misses API routes (unprotected endpoints).
**Why it happens:** The matcher regex is easy to get wrong.
**How to avoid:** Use the Supabase-recommended pattern that excludes `_next/static`, `_next/image`, and image extensions. Explicitly include `/api/` routes in the protected prefix list.
**Warning signs:** Middleware logs show it running on every `.js` and `.png` request, or API routes return data to unauthenticated callers.

### Pitfall 5: NEXT_PUBLIC_ Prefix on Service Role Key
**What goes wrong:** `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is bundled into the client-side JavaScript. Any user who opens DevTools can read it and make arbitrary DB calls bypassing RLS.
**Why it happens:** Copy-paste error when setting up environment variables.
**How to avoid:** The key MUST be named `SUPABASE_SERVICE_ROLE_KEY` (no `NEXT_PUBLIC_` prefix). Use `server-only` import guard in `admin.ts` as a build-time safety net.
**Warning signs:** The value is visible in browser DevTools > Application > Source > webpack.

### Pitfall 6: cookies() Not Awaited in Next.js 15+
**What goes wrong:** `const cookieStore = cookies()` (without `await`) causes a build-time warning or runtime error in Next.js 15+.
**Why it happens:** `cookies()` became async in Next.js 15.
**How to avoid:** Always `await cookies()` in the server client utility.
**Warning signs:** Next.js dev server logs "cookies() should be awaited".

---

## Code Examples

### Environment Variables Required

```bash
# .env.local
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...   # safe for client
SUPABASE_SERVICE_ROLE_KEY=eyJ...       # server-only, never NEXT_PUBLIC_
```

### Reading Role in a Server Component (post-middleware)

```typescript
// Any Server Component that needs to branch on role
import { createClient } from '@/lib/supabase/server'

export default async function AdminDashboard() {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const role = (data?.claims as any)?.user_role  // 'admin' | 'leader' | 'agent' | undefined

  if (role !== 'admin') return null  // middleware already redirected — this is defense-in-depth
  // ... render admin content
}
```

### Sign Out

```typescript
// Client Component sign-out button
'use client'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'

export function SignOutButton() {
  const router = useRouter()
  async function signOut() {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.replace('/login')
  }
  return <button onClick={signOut}>Sair</button>
}
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| @supabase/auth-helpers-nextjs | @supabase/ssr | 2023-2024 | auth-helpers deprecated; ssr package is the active target for all fixes |
| `auth.getSession()` in server code | `auth.getClaims()` in server code | 2024-2025 | getClaims validates JWT signature locally; getSession() does not |
| `cookies()` synchronous | `await cookies()` | Next.js 15 | cookies() became an async API in Next.js 15 |
| `createServerComponentClient` (helpers) | `createServerClient` from @supabase/ssr | 2024 | Unified API across all server contexts |

**Deprecated/outdated:**
- `@supabase/auth-helpers-nextjs`: Replaced by `@supabase/ssr`. Do not use.
- `supabase.auth.getSession()` for route protection: Replaced by `getClaims()`. Treat as security bug if used in server code.

---

## Open Questions

1. **Role change takes effect on next JWT issuance (up to 1h delay)**
   - What we know: Changing `profiles.role` does not invalidate existing JWT. User continues with old role until token refresh.
   - What's unclear: Whether the team will accept eventual consistency or require immediate effect.
   - Recommendation: Accept for v1 (internal tool, trusted admins). Document the behavior. If needed, admins can revoke the session manually in Supabase Dashboard.

2. **Supabase new publishable key format (`sb_publishable_xxx`) vs legacy anon key**
   - What we know: Supabase is transitioning to new key format in 2025. Both formats work during the transition period.
   - What's unclear: Whether the existing project uses the new or old format.
   - Recommendation: Use whatever key is shown in the Supabase Dashboard. The @supabase/ssr package handles both formats.

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected — Wave 0 must install |
| Config file | `jest.config.ts` — Wave 0 creates |
| Quick run command | `npx jest --testPathPattern=auth --passWithNoTests` |
| Full suite command | `npx jest --passWithNoTests` |

### Phase Requirements to Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| AUTH-01 | POST /api/admin/users creates auth user + profile row | integration (manual with Supabase) | Manual: create user via admin UI, verify in Supabase Dashboard | ❌ Wave 0 |
| AUTH-02 | signInWithPassword returns session on valid creds | smoke (manual browser) | Manual: open /login, enter credentials, confirm redirect | ❌ Wave 0 |
| AUTH-03 | Session survives page refresh | smoke (manual browser) | Manual: log in, refresh browser tab, confirm still logged in | ❌ Wave 0 |
| AUTH-04 | Agent cannot GET /admin route | unit (middleware logic) | `npx jest tests/middleware.test.ts` | ❌ Wave 0 |

**Note on AUTH-01 through AUTH-03:** These depend on the live Supabase project and browser cookies. They cannot be reliably automated without an integration test runner (e.g., Playwright). For v1 they are treated as manual smoke tests at the phase gate.

### Sampling Rate

- **Per task commit:** `npx jest --testPathPattern=middleware --passWithNoTests`
- **Per wave merge:** `npx jest --passWithNoTests`
- **Phase gate:** Manual smoke test checklist (login, refresh, role redirect) green before `/gsd:verify-work`

### Wave 0 Gaps

- [ ] `package.json` — must include `next`, `@supabase/supabase-js`, `@supabase/ssr` as dependencies; jest as devDependency
- [ ] `jest.config.ts` — configure for Next.js (use `next/jest`)
- [ ] `tests/middleware.test.ts` — unit tests for the `updateSession` RBAC route-matching logic using mocked `getClaims()` responses

---

## Sources

### Primary (HIGH confidence)
- [Setting up Server-Side Auth for Next.js | Supabase Docs](https://supabase.com/docs/guides/auth/server-side/nextjs) — middleware pattern, getClaims vs getSession
- [Creating a Supabase client for SSR | Supabase Docs](https://supabase.com/docs/guides/auth/server-side/creating-a-client) — client/server/middleware utility patterns
- [auth.admin.createUser API Reference | Supabase Docs](https://supabase.com/docs/reference/javascript/auth-admin-createuser) — createUser params, email_confirm flag
- [Custom Access Token Hook | Supabase Docs](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook) — SQL hook function, permission grants
- [Custom Claims & RBAC | Supabase Docs](https://supabase.com/docs/guides/database/postgres/custom-claims-and-role-based-access-control-rbac) — hook pattern, client-side JWT decode
- [auth.getClaims() API Reference | Supabase Docs](https://supabase.com/docs/reference/javascript/auth-getclaims) — local JWT validation, auto-refresh behavior
- Phase 1 RESEARCH.md (`profiles` table schema with `role text check (role in ('admin', 'leader', 'agent'))`)

### Secondary (MEDIUM confidence)
- [Next.js + Supabase Cookie-Based Auth 2025 Guide (Medium)](https://the-shubham.medium.com/next-js-supabase-cookie-based-auth-workflow-the-best-auth-solution-2025-guide-f6738b4673c1) — complete code patterns; verified against official Supabase docs
- [How to Use Middleware for RBAC in Next.js 15 App Router](https://www.jigz.dev/blogs/how-to-use-middleware-for-role-based-access-control-in-next-js-15-app-router) — route-matrix pattern; adapted for Supabase getClaims
- [Adrian Murage — Supabase Service Role in Next.js Routes](https://adrianmurage.com/posts/supabase-service-role-secret-key/) — admin client configuration

### Tertiary (LOW confidence — flag for validation)
- WebSearch result re: new `sb_publishable_xxx` key format transition in 2025 — confirm against Dashboard when project is created

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — verified via `npm view` on 2026-03-26; official Supabase docs confirm @supabase/ssr as the current standard
- Architecture: HIGH — patterns taken from official Supabase docs and confirmed with multiple sources
- Pitfalls: HIGH — `getSession()` vs `getClaims()` is documented in official Supabase guides; cookie/env pitfalls are well-documented community patterns
- Validation: MEDIUM — test toolchain (jest + next/jest) not yet installed; middleware unit test pattern is standard but untested in this specific project

**Research date:** 2026-03-26
**Valid until:** 2026-05-01 (stable ecosystem; @supabase/ssr 0.9.0 is current; reassess if Next.js major version changes)
