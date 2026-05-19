---
phase: 06-outbound-message-sending
plan: "00"
subsystem: testing
tags: [vitest, tdd, test-infrastructure, route-handler, status-service]

# Dependency graph
requires:
  - phase: 05-inbox-ui-realtime
    provides: inbox routing and conversation panel, which outbound builds on top of
provides:
  - vitest configured in root Next.js project with @ alias
  - vitest configured in vps/ Fastify project
  - 5 failing test stubs for POST /api/conversations/[id]/messages (WAPI-02, WAPI-03)
  - 4 failing test stubs for processStatusUpdate (WAPI-02)
affects: [06-01-route-handler, 06-02-status-service]

# Tech tracking
tech-stack:
  added: [vitest (root), vitest (vps)]
  patterns: [TDD wave-0 stub pattern — stubs use expect.fail() to guarantee RED before production code]

key-files:
  created:
    - vitest.config.ts
    - vps/vitest.config.ts
    - src/app/api/conversations/[id]/messages/route.test.ts
    - vps/src/services/messageStatus.test.ts
  modified:
    - package.json
    - package-lock.json
    - vps/package.json
    - vps/package-lock.json

key-decisions:
  - "vitest used instead of jest for Phase 6 — lighter config, native ESM, compatible with both Next.js and Fastify projects"
  - "Route.test.ts stubs use expect.fail() to force RED — production route.ts already exists so module-not-found would not fire"
  - "messageStatus.test.ts uses module-not-found RED (messageStatus.ts does not exist yet in vps/src/services/)"

patterns-established:
  - "Wave-0 TDD: test stubs created before production code in all subsequent plans"
  - "vitest globals:true used in both root and vps configs — no need to import describe/it/expect in test files"

requirements-completed: [WAPI-02, WAPI-03]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 6 Plan 00: Outbound Message Sending — Test Infrastructure Summary

**vitest installed in both root and vps with 9 failing stubs covering RBAC, server-side prefix, outbound insert, status mapping, and real-time broadcast behaviors**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T17:44:56Z
- **Completed:** 2026-03-26T17:47:08Z
- **Tasks:** 2
- **Files modified:** 8

## Accomplishments

- vitest installed and configured in root Next.js project with @ alias for src/
- vitest installed and configured in vps/ Fastify project
- 5 failing test stubs created for POST /api/conversations/[id]/messages route (WAPI-02: RBAC 403, RBAC-before-Z-API ordering, outbound insert direction=outbound+status=sent, 201 success; WAPI-03: server-side *AgentName:* prefix)
- 4 failing test stubs created for processStatusUpdate service (WAPI-02: RECEIVED->delivered, READ->read, broadcast event, unknown status skip)
- All 9 stubs confirmed RED — route.test.ts uses expect.fail(), messageStatus.test.ts uses module-not-found

## Task Commits

Each task was committed atomically:

1. **Task 1: Install vitest + create configs for root and VPS** - `afcf1e0` (chore)
2. **Task 2: Create failing test stubs for Route Handler and status service** - `e31945d` (test)

## Files Created/Modified

- `vitest.config.ts` — Vitest config for root Next.js project with node env + @ alias
- `vps/vitest.config.ts` — Vitest config for vps Fastify project with node env
- `src/app/api/conversations/[id]/messages/route.test.ts` — 5 failing stubs for WAPI-02 and WAPI-03
- `vps/src/services/messageStatus.test.ts` — 4 failing stubs for WAPI-02 status mapping
- `package.json` + `package-lock.json` — vitest added as devDependency in root
- `vps/package.json` + `vps/package-lock.json` — vitest added as devDependency in vps

## Decisions Made

- Used vitest instead of extending the existing jest setup — lighter config, native ESM, avoids jest-environment-jsdom conflicts with server-side route tests
- Route test stubs use `expect.fail()` (not module-not-found) because route.ts already exists from Phase 5 work; both red mechanisms are valid
- messageStatus test stubs rely on module-not-found since messageStatus.ts does not exist yet — Plan 02 creates it

## Deviations from Plan

None — plan executed exactly as written. Note: route.ts was pre-existing (not mentioned in plan), but this only affects the RED mechanism (expect.fail vs module-not-found). All stubs are correctly RED.

## Issues Encountered

None.

## User Setup Required

None — no external service configuration required.

## Next Phase Readiness

- Test infrastructure ready for Plans 01 and 02
- Plan 01 implements POST /api/conversations/[id]/messages/route.ts and makes route.test.ts GREEN
- Plan 02 implements vps/src/services/messageStatus.ts and makes messageStatus.test.ts GREEN
- Both `npx vitest run` commands execute without config errors in their respective directories

---
*Phase: 06-outbound-message-sending*
*Completed: 2026-03-26*
