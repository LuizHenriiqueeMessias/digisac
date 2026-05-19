---
phase: 04-vps-infrastructure-webhook-receiver
plan: 01
subsystem: infra
tags: [fastify, typescript, supabase, node-cron, pm2, z-api, webhook]

# Dependency graph
requires:
  - phase: 01-database-foundation
    provides: src/types/database.ts (Supabase TypeScript types for service-role client typing)
provides:
  - Standalone Node.js VPS project (vps/) with Fastify 5, Supabase client, node-cron
  - POST /webhook/message endpoint with Client-Token validation (returns 401 without token)
  - GET /health endpoint returning {status:'ok'}
  - ZApiMessagePayload TypeScript interface matching Z-API webhook schema
  - Service-role Supabase client singleton (bypasses RLS)
  - PM2 ecosystem.config.js for production deployment
affects:
  - 04-02-message-processing (uses webhookRoutes skeleton, supabaseAdmin, ZApiMessagePayload)
  - 04-03-health-cron (uses server.ts buildApp, vps project structure)

# Tech tracking
tech-stack:
  added:
    - fastify@5.8.4 (HTTP server)
    - "@fastify/helmet@13.0.2 (security headers)"
    - "@fastify/cors@11.2.0 (CORS)"
    - "@supabase/supabase-js@2.100.0 (DB writes)"
    - node-cron@4.2.1 (health-check cron, used in later plan)
    - typescript@5 + tsx@4.21.0 (TypeScript dev runner)
    - pm2 (via ecosystem.config.js, installed separately on VPS)
  patterns:
    - VPS project as standalone ESM Node.js project separate from Next.js root
    - FastifyPluginAsync with preHandler hook for auth validation
    - service_role Supabase client with autoRefreshToken:false, persistSession:false
    - buildApp factory pattern (testable, separates creation from binding)

key-files:
  created:
    - vps/package.json
    - vps/tsconfig.json
    - vps/.env.example
    - vps/ecosystem.config.js
    - vps/src/types/zapi.ts
    - vps/src/types/database.ts
    - vps/src/lib/supabase.ts
    - vps/src/server.ts
    - vps/src/routes/webhook.ts
    - vps/src/index.ts
  modified: []

key-decisions:
  - "VPS project uses ESM (type:module) to match Fastify 5 and modern tooling; no CJS quirks"
  - "Client-Token validation via preHandler hook on plugin scope — applies to all routes in plugin without repeating per-route"
  - "Group/outbound message filtering returns 200+skipped (not 204) — Z-API expects 2xx to stop retries"
  - "autoRefreshToken:false + persistSession:false on service_role client — no user session, prevents background token refresh"
  - "moduleResolution:bundler in tsconfig — correct for tsx dev runner + tsc prod build with ESM"

patterns-established:
  - "FastifyPluginAsync export pattern: export const routeName: FastifyPluginAsync = async (fastify) => { ... }"
  - "Server factory pattern: buildApp() returns configured Fastify instance, index.ts calls listen"
  - "Client-Token preHandler: reads request.headers['client-token'], compares to env var, 401 on mismatch"

requirements-completed: [WAPI-01]

# Metrics
duration: 2min
completed: 2026-03-26
---

# Phase 4 Plan 01: VPS Infrastructure Bootstrap Summary

**Standalone Fastify 5 server on port 3001 with POST /webhook/message Client-Token validation, group/outbound filtering, and service-role Supabase client — Z-API webhook receiver skeleton ready for message processing in Plan 02**

## Performance

- **Duration:** 2 min
- **Started:** 2026-03-26T12:47:37Z
- **Completed:** 2026-03-26T12:50:03Z
- **Tasks:** 2
- **Files modified:** 10

## Accomplishments
- VPS standalone Node.js project with all dependencies installed (fastify, supabase, node-cron, helmet, cors)
- POST /webhook/message validates Client-Token header (401 without it), filters group + outbound messages
- GET /health returns 200; server binds to 0.0.0.0:3001 for Nginx reverse proxy
- TypeScript project fully configured with strict mode, ESM, bundler resolution

## Task Commits

Each task was committed atomically:

1. **Task 1: Initialize VPS project with dependencies and configuration** - `6e0eb0a` (feat)
2. **Task 2: Create Fastify server with webhook route and Client-Token validation** - `ddca597` (feat)

## Files Created/Modified
- `vps/package.json` - digisac-webhook ESM Node.js project with all dependencies
- `vps/tsconfig.json` - TypeScript strict config with ESNext/bundler/ES2022
- `vps/.env.example` - All required env vars (PORT, SUPABASE_*, ZAPI_*, DEFAULT_SQUAD_ID)
- `vps/ecosystem.config.js` - PM2 app config (1 instance, 512M max memory, autorestart)
- `vps/src/types/zapi.ts` - ZApiMessagePayload interface (includes 'momment' typo per Z-API spec)
- `vps/src/types/database.ts` - Copied from src/types/database.ts (Phase 1 generated types)
- `vps/src/lib/supabase.ts` - Service-role Supabase client singleton
- `vps/src/server.ts` - buildApp factory with helmet, cors, webhookRoutes, /health
- `vps/src/routes/webhook.ts` - POST /webhook/message with Client-Token preHandler + filtering
- `vps/src/index.ts` - Entry point: buildApp + listen on PORT

## Decisions Made
- ESM project (type:module): consistent with Fastify 5 requirements and modern Node.js
- Client-Token validation via plugin-scope preHandler: one hook covers all routes registered in plugin
- Group/outbound messages return 200+skipped instead of 204: Z-API retries on non-2xx, 200 with body signals intentional skip
- Service-role client with autoRefreshToken:false + persistSession:false: no user session context on VPS, prevents unnecessary background activity
- moduleResolution:bundler: correct for tsx dev runner with ESM imports

## Deviations from Plan

None — plan executed exactly as written.

## Issues Encountered

None.

## User Setup Required

None — no external service configuration required in this plan. Plan 02 will require real Supabase credentials in vps/.env.

## Next Phase Readiness
- Webhook route skeleton ready for Plan 02 message processing logic (contact match, conversation route, message insert)
- supabaseAdmin client ready to use in Plan 02 handlers
- Server structure (buildApp factory) ready for Plan 03 health-check cron registration in index.ts
- vps/node_modules installed; developer can run `cd vps && npm run dev` immediately

---
*Phase: 04-vps-infrastructure-webhook-receiver*
*Completed: 2026-03-26*

## Self-Check: PASSED

All 11 files verified present. Both task commits found (6e0eb0a, ddca597). All 20 content checks passed.
