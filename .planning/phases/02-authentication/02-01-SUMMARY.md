---
phase: 02-authentication
plan: 01
subsystem: frontend-foundation
tags: [nextjs, supabase, shadcn, jest, tailwind, rbac, middleware]
dependency_graph:
  requires: []
  provides: [next-app-running, supabase-clients, jwt-hook-migration, jest-configured, shadcn-initialized]
  affects: [02-02, 02-03, 02-04, 02-05]
tech_stack:
  added:
    - next@16.2.1
    - react@19.2.4
    - "@supabase/ssr@0.9.0"
    - "@supabase/supabase-js@2.100.0"
    - server-only@0.0.1
    - tailwindcss@4.2.2
    - "@tailwindcss/postcss"
    - shadcn/ui (button, card, form, input, label, select)
    - jest@30.3.0
    - class-variance-authority, clsx, tailwind-merge, lucide-react
  patterns:
    - Next.js 16 proxy.ts (renamed from middleware.ts) for RBAC enforcement
    - Tailwind v4 with @tailwindcss/postcss plugin (not v3 tailwindcss PostCSS plugin)
    - "@supabase/ssr createBrowserClient / createServerClient with await cookies()"
    - "getClaims() not getSession() — JWT validated locally, no DB round-trip"
    - "server-only import guard on admin.ts and server.ts"
key_files:
  created:
    - src/lib/supabase/client.ts
    - src/lib/supabase/server.ts
    - src/lib/supabase/admin.ts
    - src/lib/supabase/middleware.ts
    - src/proxy.ts
    - src/lib/utils.ts
    - src/app/layout.tsx
    - src/app/page.tsx
    - src/app/globals.css
    - src/components/ui/button.tsx
    - src/components/ui/card.tsx
    - src/components/ui/form.tsx
    - src/components/ui/input.tsx
    - src/components/ui/label.tsx
    - src/components/ui/select.tsx
    - supabase/migrations/20260326000004_auth_hook.sql
    - jest.config.ts
    - jest.setup.ts
    - tests/middleware.test.ts
    - components.json
    - tailwind.config.ts
    - tsconfig.json
    - next.config.ts
    - postcss.config.mjs
    - .env.example
  modified:
    - package.json (added all scripts and dependencies)
decisions:
  - "Next.js 16 renamed middleware.ts to proxy.ts with exported function named proxy() — updated from middleware() export per deprecation warning"
  - "Tailwind v4 requires @tailwindcss/postcss instead of tailwindcss PostCSS plugin; globals.css uses @import tailwindcss instead of @tailwind directives"
  - "jest.config.ts imports from next/jest.js (with .js extension) due to ESM module resolution in Jest 30"
  - "tailwind.config.ts darkMode set to string 'class' not array ['class'] — Tailwind v4 type change"
metrics:
  duration: "~15 min"
  completed: "2026-03-26"
  tasks_completed: 2
  files_created: 24
---

# Phase 02 Plan 01: Bootstrap — Next.js App, Supabase Clients, shadcn/ui, Jest Summary

**One-liner:** Next.js 16 + @supabase/ssr four-client pattern (browser/server/admin/proxy) with Tailwind v4, shadcn neutral-dark, Jest RBAC tests, and custom access token hook migration deployed.

---

## What Was Built

Task 1 bootstrapped a full Next.js 16 application from scratch on top of the existing project (which only had Supabase CLI and database types). Installed all production and dev dependencies, created four Supabase client utilities following the exact patterns from RESEARCH.md, initialized shadcn/ui with 6 components, configured Tailwind v4 with CSS variables for dark mode, and created the RBAC proxy (Next.js 16's renamed middleware).

Task 2 created the Supabase custom access token hook SQL migration (deployed via `supabase db push`), configured Jest with `next/jest.js` transformer, and wrote 12 unit tests for RBAC route-matching logic. All tests pass.

---

## Verification Results

| Check | Result |
|-------|--------|
| `npx next build` exits 0 | PASS |
| `npx jest --passWithNoTests` exits 0 | PASS — 12/12 tests |
| Four Supabase client files exist | PASS |
| Auth hook migration exists | PASS — deployed to Supabase |
| components.json exists | PASS |
| src/types/database.ts preserved | PASS — `export type Database` present |
| jest.config.ts uses setupFilesAfterEnv | PASS |

---

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Tailwind v4 PostCSS plugin change**
- **Found during:** Task 1 build verification
- **Issue:** Tailwind v4 moved its PostCSS plugin to a separate `@tailwindcss/postcss` package; the old config `plugins: { tailwindcss: {} }` throws an error
- **Fix:** Installed `@tailwindcss/postcss`, updated `postcss.config.mjs` to use `@tailwindcss/postcss`, updated `globals.css` to use `@import "tailwindcss"` instead of `@tailwind` directives
- **Files modified:** `postcss.config.mjs`, `src/app/globals.css`
- **Commit:** 366dc37

**2. [Rule 3 - Blocking] Next.js 16 middleware renamed to proxy**
- **Found during:** Task 1 build verification (deprecation warning, then build error)
- **Issue:** Next.js 16 renamed `middleware.ts` to `proxy.ts` with exported function `proxy()` instead of `middleware()`
- **Fix:** Created `src/proxy.ts` with `export async function proxy(request: NextRequest)` instead of `middleware()`
- **Files modified:** `src/proxy.ts` (replaced `src/middleware.ts`)
- **Commit:** 366dc37

**3. [Rule 1 - Bug] Tailwind v4 darkMode type changed**
- **Found during:** Task 1 build verification (TypeScript error)
- **Issue:** Tailwind v4 changed `darkMode` type from tuple `['class']` to string `'class'`
- **Fix:** Updated `tailwind.config.ts` to use `darkMode: 'class'`
- **Files modified:** `tailwind.config.ts`
- **Commit:** 366dc37

**4. [Rule 3 - Blocking] Jest 30 ESM module resolution requires .js extension**
- **Found during:** Task 2 Jest run
- **Issue:** `import nextJest from 'next/jest'` fails in Jest 30 ESM context — must use `'next/jest.js'`
- **Fix:** Updated `jest.config.ts` import to `from 'next/jest.js'`
- **Files modified:** `jest.config.ts`
- **Commit:** f0c5ff8

**5. [Rule 2 - Missing functionality] shadcn utils.ts not auto-created**
- **Found during:** Task 1 — shadcn add command didn't create `src/lib/utils.ts`
- **Issue:** All shadcn components import `@/lib/utils` with `cn()` helper; missing file would cause build failure
- **Fix:** Manually created `src/lib/utils.ts` with `clsx` + `tailwind-merge` implementation; installed missing deps
- **Files modified:** `src/lib/utils.ts`
- **Commit:** 366dc37

---

## Commits

| Hash | Message |
|------|---------|
| 366dc37 | feat(02-01): initialize Next.js app with Supabase clients and shadcn/ui |
| f0c5ff8 | feat(02-01): create auth hook migration and Jest test scaffold |

## Self-Check: PASSED

All 11 key files found on disk. Both commits (366dc37, f0c5ff8) present in git log.
