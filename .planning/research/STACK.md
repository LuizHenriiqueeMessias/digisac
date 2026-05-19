# Stack Research

**Domain:** WhatsApp customer service platform with squad-based segmentation
**Researched:** 2026-03-25
**Confidence:** HIGH (all versions verified against npm/official docs as of research date)

---

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| Next.js | 16.2.1 | Full-stack framework (App Router) | Project constraint. App Router with React 19.2 is now the stable default. Turbopack on by default in v16 — faster builds. Note: v16 breaks synchronous `cookies()`/`headers()` — must use `await`. Runs on Vercel natively. |
| React | 19.2 | UI library | Ships with Next.js 16. React Compiler is now stable in v16 (auto-memoization, zero manual `useMemo`/`useCallback`). |
| TypeScript | 5.x | Type safety | Minimum required by Next.js 16 (>= 5.1). Non-negotiable for a multi-role access-control system. |
| Supabase JS | 2.99.x | Database, Auth, Realtime client | Project constraint. Single SDK covers PostgreSQL queries, Auth session management, and Realtime subscriptions. v2 is stable; v2.79+ drops Node 18 (use Node 20+ which Next.js 16 already requires). |
| Tailwind CSS | 4.x | Styling | v4 is now fully compatible with shadcn/ui. CSS-first configuration — no `tailwind.config.js` needed. OKLCH colors by default. Direct pairing with shadcn/ui. |
| shadcn/ui | latest (CLI) | Component library | Not a package — it's a CLI that copies components into your codebase. Full Tailwind v4 + React 19 support since February 2025. Ideal for inbox-style UIs with full control over component code. |

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| Zustand | 5.0.12 | Client-side state | Use for inbox UI state: active conversation, squad filter, draft message. Avoids prop drilling in the real-time inbox without the overhead of Redux. v5 uses native `useSyncExternalStore` from React 18. |
| react-hook-form | 7.72.x | Form management | Forms for login, squad CRUD, contact CRUD, squad assignment. Minimal re-renders on input change — critical for a busy inbox view. Integrate with Zod via `@hookform/resolvers`. |
| Zod | 4.3.x | Schema validation | Use for all input validation, both client-side (with RHF) and server-side (in Route Handlers/Server Actions). Zod v4 is 6-14x faster than v3. **Important:** `@hookform/resolvers` must be updated to v5+ for Zod v4 compatibility. |
| @hookform/resolvers | 5.x | RHF + Zod bridge | Required adapter between react-hook-form and Zod v4. |
| date-fns | 4.x | Date arithmetic | Business hours SLA calculation. Modular (tree-shakeable). Use `isWithinInterval`, custom business hour intervals for the seg-sex 9h-12h / 13:30-18h schedule. **Do not use Luxon** — its business-days plugin is a third-party community add-on with low maintenance activity; date-fns lets you hand-roll business-hour logic cleanly and explicitly. |
| @tanstack/react-query | 5.x | Server state / cache | Use for fetching conversations list and metrics dashboard. Pairs with Supabase Realtime: fetch initial data with React Query, then push live updates via Supabase subscription. Supports Next.js App Router streaming. |
| axios or native fetch | — | HTTP client for Z-API calls | For calling Z-API REST from the VPS webhook server and from Next.js Route Handlers. Prefer native `fetch` inside Next.js (built-in). Use `axios` on the VPS Fastify server if you prefer interceptors and typed responses. |

### VPS Webhook Server (Hostinger)

This is a separate Node.js process running on the VPS — **not** a Next.js route. Z-API requires a **public HTTPS URL with a static IP** for webhook delivery. Vercel serverless URLs are stable but Vercel's edge network can occasionally change IPs; the VPS guarantees a fixed IP for Z-API's IP whitelist.

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| Fastify | 5.x | HTTP server for webhook receiver | Receives Z-API POST webhooks, validates the Client-Token header, writes to Supabase, triggers Realtime. 2-3x faster than Express for webhook throughput. First-class TypeScript support. |
| node-cron | 3.x | SLA alert scheduler | Runs every minute to check unanswered conversations within business hours. Simple, zero-dependency cron. **Preferred over Supabase pg_cron** for SLA alerts because the business-hours logic (pause during lunch, outside office hours) is complex application logic — better expressed in TypeScript than SQL. |
| dotenv | 16.x | Environment variables | Load Z-API credentials, Supabase service_role key on the VPS process. |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| ESLint (flat config) | Linting | Next.js 16 ships with ESLint flat config by default. Run ESLint CLI directly — `next lint` is removed in v16. |
| Prettier | Code formatting | Pair with `eslint-config-prettier` to avoid conflicts. |
| Supabase CLI | Local dev, migrations, type gen | Run `supabase gen types typescript` to keep DB types in sync. Critical for type-safe Supabase queries. |
| tsx | TypeScript runner for VPS | Use `tsx watch` to run the Fastify webhook server in dev without a build step. |
| PM2 | Process manager on VPS | Keeps the Fastify server alive on Hostinger VPS. Use `pm2 startup` for auto-restart on reboot. |

---

## Installation

```bash
# Bootstrap Next.js 16 project (App Router, TypeScript, Tailwind v4, ESLint)
npx create-next-app@latest digisac --typescript --tailwind --app --eslint

# Core Supabase
npm install @supabase/supabase-js @supabase/ssr

# shadcn/ui (interactive CLI — run and choose components as needed)
npx shadcn@latest init

# State and forms
npm install zustand @tanstack/react-query react-hook-form zod @hookform/resolvers

# Date utilities
npm install date-fns

# Dev dependencies
npm install -D supabase tsx
```

```bash
# VPS webhook server (separate package.json in /apps/webhook-server or similar)
npm install fastify node-cron @supabase/supabase-js dotenv
npm install -D tsx @types/node typescript
```

---

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| Next.js 16 App Router | Next.js 15 | If your team is still on the v15 async params migration path and hasn't adopted await-everywhere yet. v15 is stable and still receives security patches. |
| Supabase Realtime | Socket.io / Pusher | If you were self-hosting the database — but since you're using Supabase, their Realtime is already paid for and zero-config. |
| Fastify (VPS) | Express | If your team is more familiar with Express and throughput is not a concern. For a single-number WhatsApp webhook, Express would handle load fine. |
| node-cron (VPS) | Supabase pg_cron + Edge Functions | If you move all logic to Supabase Edge Functions. pg_cron is fine for simple periodic tasks, but the business-hours SLA logic involves conditional time-window checks better expressed in TypeScript. |
| Zustand | Jotai | If your state is deeply hierarchical and atomic (e.g., each message cell has independent state). For this app the inbox state is flat — Zustand is simpler. |
| Zod v4 | Zod v3 | If `@hookform/resolvers` v4 is already locked in your deps — v4 resolvers are incompatible with Zod v4 schemas. In that case, pin Zod to ^3.x or upgrade resolvers to v5. |
| date-fns | Luxon + luxon-business-days | If you need full IANA timezone-aware scheduling. For this app the business hours are fixed local time (BRT, UTC-3) — date-fns + explicit interval math is sufficient and avoids a third-party plugin dependency. |

---

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| `pages/` Router | Next.js Pages Router is in maintenance mode. Mixing App Router and Pages Router adds complexity with no benefit for a greenfield project. | App Router exclusively |
| `@supabase/auth-helpers-nextjs` | Deprecated. Replaced by `@supabase/ssr`. Using the old package causes session bugs in App Router. | `@supabase/ssr` |
| Moment.js | Deprecated by its own authors. 232kb bundle. | date-fns (modular, tree-shakeable) |
| `serverRuntimeConfig` / `publicRuntimeConfig` | Removed in Next.js 16. Will throw a build error. | `process.env` + `NEXT_PUBLIC_` prefix |
| `middleware.ts` (as a filename) | Renamed to `proxy.ts` in Next.js 16. Using `middleware.ts` raises a deprecation warning. | `proxy.ts` with `export function proxy()` |
| Supabase service_role key in client code | Bypasses Row Level Security (RLS). Grants full database access to any browser tab. | Keep `service_role` server-side only (Route Handlers, Fastify VPS). Use `anon` key client-side with RLS policies. |
| WhatsApp Business Cloud API (Meta) | Requires Meta Business verification and a dedicated phone number. Z-API is specified as the project constraint and is simpler to integrate for an internal tool. | Z-API |
| Vercel Cron Jobs | Maximum 1 invocation/minute on paid plans; free plan is 1/day. Not suitable for SLA checks needing per-minute granularity. | node-cron on VPS |

---

## Stack Patterns by Variant

**For the Realtime inbox (Client Component):**
- Fetch initial conversation list server-side (React Server Component or React Query prefetch)
- Subscribe to Supabase Realtime `postgres_changes` on the `conversations` table filtered by `squad_id IN (user's squads)`
- Keep active conversation ID in Zustand store
- Unsubscribe on component unmount — Supabase charges per concurrent channel

**For message sending (Route Handler in Next.js):**
- POST `/api/messages/send` → validate with Zod → call Z-API REST → write to Supabase `messages` table → Realtime fires for other agents in the squad
- Prefix message body with `*${attendant.name}:* ` before sending to Z-API

**For Z-API webhook (Fastify on VPS):**
- POST `/webhook/z-api` → validate `Client-Token` header → parse payload → insert into Supabase `messages` table → Realtime fires for squad inbox
- Z-API requires HTTPS: use Caddy or Nginx with Let's Encrypt on Hostinger VPS

**For SLA alerts (node-cron on VPS):**
- Run every minute: `0 * * * * *`
- Query Supabase for conversations with `last_message_at` older than 1 business hour, unanswered
- Business hour check: skip if current time is outside seg-sex 9h-12h / 13:30-18h (BRT)
- Write alert to `sla_alerts` table → Supabase Realtime notifies the inbox UI

---

## Version Compatibility

| Package | Compatible With | Notes |
|---------|-----------------|-------|
| next@16.x | react@19.2, react-dom@19.2 | App Router ships React 19.2 Canary. Do not mix with React 18. |
| @supabase/supabase-js@2.79+ | Node.js >= 20 | Node 18 support dropped at 2.79. Next.js 16 already requires Node >= 20.9. |
| zod@4.x | @hookform/resolvers@5.x | Zod v4 has breaking schema changes. resolvers v4 is incompatible — must upgrade to resolvers v5. |
| tailwindcss@4.x | shadcn/ui (CLI >= 2025-02) | shadcn/ui achieved full Tailwind v4 compatibility in February 2025. `tailwindcss-animate` is deprecated — use `tw-animate-css`. |
| zustand@5.x | React >= 18 | v5 drops React 17 and below. Requires `useSyncExternalStore` (native in React 18+). |
| fastify@5.x | Node.js >= 20 | Fastify v5 dropped Node 18 support. VPS must run Node 20+. |

---

## Sources

- [Next.js 16 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-16) — version 16.2.1, Turbopack default, async Request APIs, `middleware` → `proxy` rename (HIGH confidence)
- [Next.js 15.5 Blog Post](https://nextjs.org/blog/next-15-5) — TypeScript improvements (HIGH confidence)
- [@supabase/supabase-js on npm](https://www.npmjs.com/package/@supabase/supabase-js) — latest 2.99.3, Node 18 dropped at 2.79 (HIGH confidence)
- [Supabase Realtime with Next.js](https://supabase.com/docs/guides/realtime/realtime-with-nextjs) — subscription patterns, RLS, unsubscribe on unmount (HIGH confidence)
- [Supabase Creating SSR Client](https://supabase.com/docs/guides/auth/server-side/creating-a-client) — `@supabase/ssr` replaces deprecated `auth-helpers` (HIGH confidence)
- [Z-API Developer Docs](https://developer.z-api.io/en) — REST + webhook architecture, Client-Token auth, HTTPS requirement (HIGH confidence)
- [Z-API Webhooks Introduction](https://developer.z-api.io/en/webhooks/introduction) — available events: delivery, receive, status, disconnected (HIGH confidence)
- [Z-API Account Security Token](https://developer.z-api.io/en/security/client-token) — header-based token validation for all requests (HIGH confidence)
- [shadcn/ui Tailwind v4 Docs](https://ui.shadcn.com/docs/tailwind-v4) — full compatibility February 2025 (HIGH confidence)
- [Zod v4 Release Notes](https://zod.dev/v4) — 4.3.6 latest, 6-14x faster parsing, `@hookform/resolvers` v5 required (HIGH confidence)
- [react-hook-form npm releases](https://github.com/react-hook-form/react-hook-form/releases) — 7.72.0 latest (HIGH confidence)
- [Zustand v5 announcement](https://pmnd.rs/blog/announcing-zustand-v5) — 5.0.12 latest, native `useSyncExternalStore` (HIGH confidence)
- [Supabase Cron / pg_cron docs](https://supabase.com/docs/guides/cron) — pg_cron for simple tasks, app-layer preferred for complex business logic (MEDIUM confidence — architectural judgment call)
- [Fastify vs Express 2025](https://betterstack.com/community/guides/scaling-nodejs/fastify-express/) — Fastify 2-3x higher throughput, first-class TypeScript (MEDIUM confidence)
- [TanStack Query v5 Next.js App Router](https://tanstack.com/query/v5/docs/framework/react/examples/nextjs) — HydrationBoundary pattern, streaming SSR support (HIGH confidence)

---

*Stack research for: WhatsApp customer service platform — DigisacSquad*
*Researched: 2026-03-25*
