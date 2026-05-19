---
phase: 02-authentication
plan: 04
subsystem: auth
tags: [next.js, supabase, shadcn, sidebar, admin, users]

# Dependency graph
requires:
  - phase: 02-authentication-plan-01
    provides: Supabase client utilities (server, client, admin)
  - phase: 02-authentication-plan-02
    provides: Proxy middleware with role-based route protection
  - phase: 02-authentication-plan-03
    provides: Login page and unauthorized page

provides:
  - Protected layout with role-aware sidebar and auth guard using getClaims()
  - Sidebar component with SIDEBAR_ITEMS filtered by role (admin/leader/agent)
  - Sign-out button component calling signOut + router.replace('/login')
  - Inbox placeholder page at /inbox
  - GET /api/admin/users listing users (profiles merged with auth emails)
  - POST /api/admin/users creating user with atomic rollback on profile insert failure
  - Admin users page at /admin/users with table and CreateUserModal
  - shadcn Dialog component

affects: [phase-03-squad-contact-management, phase-05-inbox-ui-realtime]

# Tech tracking
tech-stack:
  added: [shadcn Dialog]
  patterns:
    - Protected layout using getClaims() (never getSession()) for auth guard
    - Role-based sidebar item filtering via SIDEBAR_ITEMS.filter(item => item.roles.includes(role))
    - Admin API routes with defense-in-depth getClaims() check returning 403 for non-admins
    - Atomic user creation with rollback (deleteUser) if profile insert fails

key-files:
  created:
    - src/app/(protected)/layout.tsx
    - src/components/layout/sidebar.tsx
    - src/components/auth/sign-out-button.tsx
    - src/app/(protected)/inbox/page.tsx
    - src/app/api/admin/users/route.ts
    - src/components/admin/create-user-modal.tsx
    - src/app/(protected)/admin/users/page.tsx
  modified: []

key-decisions:
  - "Protected layout uses getClaims() not getSession() — defense-in-depth auth check independent of middleware"
  - "Admin users page uses table + modal pattern (not standalone /admin/users/new page) per user decision"
  - "GET /api/admin/users merges profiles with auth.admin.listUsers() to expose emails in table"
  - "Atomic user creation: deleteUser rollback called if profile insert fails to prevent orphaned auth users"

patterns-established:
  - "Role-aware sidebar: SIDEBAR_ITEMS array with roles field, filtered at render time"
  - "Admin API defense-in-depth: getClaims() check in route handler even when middleware enforces role"

requirements-completed: [AUTH-01, AUTH-04]

# Metrics
duration: 8min
completed: 2026-03-26
---

# Phase 2 Plan 04: Protected Layout, Sidebar, Admin Users Summary

**Role-aware sidebar with getClaims() auth guard, admin user management page (table + shadcn Dialog modal), and atomic create-user API with profile rollback**

## Performance

- **Duration:** ~8 min
- **Started:** 2026-03-26T13:25:40Z
- **Completed:** 2026-03-26T13:33:00Z
- **Tasks:** 2
- **Files modified:** 7 created + 1 (dialog component installed)

## Accomplishments
- Protected layout wrapping all authenticated routes with sidebar and getClaims() redirect guard
- Role-aware sidebar (admin sees all 4 items, leader sees 3, agent sees Inbox only) with active state
- Sign-out button using Supabase signOut + client-side router redirect
- Admin users page at /admin/users: table listing Nome/Email/Funcao/Criado em with "Novo" modal
- GET + POST /api/admin/users with admin role enforcement and atomic user creation with rollback

## Task Commits

Each task was committed atomically:

1. **Task 1: Create protected layout, sidebar, and sign-out button** - `a7ddec9` (feat)
2. **Task 2: Create admin users page (table + modal) and API routes** - `c488226` (feat)

**Plan metadata:** (pending docs commit)

## Files Created/Modified
- `src/app/(protected)/layout.tsx` - Async server component with getClaims() auth guard and sidebar
- `src/components/layout/sidebar.tsx` - Role-filtered navigation with usePathname active state
- `src/components/auth/sign-out-button.tsx` - Client component with signOut + router.replace('/login')
- `src/app/(protected)/inbox/page.tsx` - Placeholder for Phase 5 inbox implementation
- `src/app/api/admin/users/route.ts` - GET (list with emails) + POST (create with rollback) admin API
- `src/components/admin/create-user-modal.tsx` - shadcn Dialog with create-user form and feedback states
- `src/app/(protected)/admin/users/page.tsx` - Client component with fetch + table + modal
- `src/components/ui/dialog.tsx` - Installed shadcn Dialog component

## Decisions Made
- Admin users page uses table + modal (not standalone page) per user decision established in earlier plans
- GET route merges profiles with auth.admin.listUsers() to display email column in the table
- getClaims() used in both layout and API routes — defense-in-depth even when middleware enforces roles

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered
None.

## User Setup Required
None - no external service configuration required.

## Next Phase Readiness
- Phase 3 (squad/contact management) can begin — protected layout shell is ready
- Phase 5 (inbox UI) will replace the /inbox placeholder with full interface
- Admin can create users via /admin/users modal from day one

---
*Phase: 02-authentication*
*Completed: 2026-03-26*
