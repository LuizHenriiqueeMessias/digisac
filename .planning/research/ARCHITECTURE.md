# Architecture Research

**Domain:** WhatsApp customer service platform with squad-based segmentation
**Researched:** 2026-03-25
**Confidence:** HIGH (stack-specific patterns verified via official docs and production examples)

## Standard Architecture

### System Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                         EXTERNAL WORLD                              │
│  ┌─────────────┐                         ┌─────────────────────┐   │
│  │  WhatsApp   │  ←── user messages ───→ │   Z-API Instance    │   │
│  │  (contacts) │                         │   (Brazilian API)   │   │
│  └─────────────┘                         └──────────┬──────────┘   │
└──────────────────────────────────────────────────── │ ─────────────┘
                                                       │ POST webhook
                                                       ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    VPS HOSTINGER (Node.js/Express)                  │
│                                                                     │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │                    Webhook Receiver                           │  │
│  │  POST /webhook/receive    POST /webhook/status               │  │
│  │  POST /webhook/delivery   POST /webhook/disconnect           │  │
│  └────────────────────────┬─────────────────────────────────────┘  │
│                            │ Supabase service_role                  │
│  ┌──────────────────────── │ ──────────────────────────────────┐   │
│  │             SLA Cron Jobs (node-cron)                        │   │
│  │  Every 5 min: scan open conversations → flag SLA breaches    │   │
│  └──────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
           │ Supabase service_role writes               │ Supabase writes
           ▼                                             ▼
┌─────────────────────────────────────────────────────────────────────┐
│                         SUPABASE                                    │
│                                                                     │
│  ┌─────────────────┐  ┌──────────────┐  ┌───────────────────────┐  │
│  │   PostgreSQL    │  │     Auth     │  │       Realtime        │  │
│  │  (RLS policies) │  │ (email/pass) │  │  (postgres_changes)   │  │
│  └────────┬────────┘  └──────────────┘  └───────────┬───────────┘  │
└───────────┼──────────────────────────────────────────┼─────────────┘
            │                                           │ WebSocket
            │ REST (anon/user JWT)                      │ push events
            ▼                                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                       VERCEL (Next.js App Router)                   │
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │                    Route Handlers (API)                      │   │
│  │  POST /api/messages/send   → calls Z-API REST + DB write     │   │
│  │  GET  /api/conversations   → Supabase query (RLS filtered)   │   │
│  │  POST /api/conversations   → create conversation record      │   │
│  └──────────────────────────────────────────────────────────────┘  │
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │                    React Client (App Router)                 │   │
│  │  /inbox          → conversation list (Realtime subscriber)   │   │
│  │  /inbox/[id]     → message thread (Realtime subscriber)      │   │
│  │  /squads         → squad management (admin/leader)           │   │
│  │  /contacts       → contact management                        │   │
│  │  /dashboard      → metrics and SLA alerts                    │   │
│  └──────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
           │ Agents (browsers)
           ▼
┌──────────────────────┐
│     Attendant        │
│  (web browser)       │
└──────────────────────┘
```

### Component Responsibilities

| Component | Responsibility | Host |
|-----------|----------------|------|
| Z-API | WhatsApp connection, webhook dispatch, message delivery | External SaaS |
| VPS Webhook Receiver | Receives Z-API POST events, normalizes payload, writes to Supabase via service_role | Hostinger VPS |
| VPS Cron Jobs | Polls open conversations every 5 min, calculates business-hours elapsed, fires SLA alerts | Hostinger VPS |
| Supabase PostgreSQL | Source of truth for all application data, RLS enforces squad visibility | Supabase Cloud |
| Supabase Auth | Email/password login, JWT issuance, user metadata (role, squad memberships) | Supabase Cloud |
| Supabase Realtime | Broadcasts INSERT/UPDATE events on messages and conversations to subscribed clients | Supabase Cloud |
| Next.js API Routes | Authenticated REST layer: send messages, CRUD squads/contacts, fetch metrics | Vercel |
| Next.js React Client | WhatsApp-Web-style inbox UI, squad filter, message thread, admin panels | Vercel (browser) |

## Recommended Project Structure

```
/
├── app/                          # Next.js App Router
│   ├── (auth)/
│   │   └── login/page.tsx        # Email/password login form
│   ├── (app)/                    # Protected routes (middleware guards)
│   │   ├── inbox/
│   │   │   ├── page.tsx          # Conversation list with squad filter
│   │   │   └── [id]/page.tsx     # Message thread view
│   │   ├── squads/
│   │   │   └── page.tsx          # Squad CRUD (admin/leader only)
│   │   ├── contacts/
│   │   │   └── page.tsx          # Contact management
│   │   └── dashboard/
│   │       └── page.tsx          # Metrics + SLA alerts
│   └── api/
│       ├── messages/
│       │   └── send/route.ts     # POST: prefix name + call Z-API + write DB
│       ├── conversations/
│       │   └── route.ts          # GET/POST conversation management
│       ├── squads/
│       │   └── route.ts          # CRUD squads, assign members
│       └── contacts/
│           └── route.ts          # CRUD contacts
│
├── components/
│   ├── inbox/
│   │   ├── ConversationList.tsx  # Left panel, Realtime subscriber
│   │   ├── MessageThread.tsx     # Right panel, Realtime subscriber
│   │   └── SquadFilter.tsx       # Filter bar above conversation list
│   ├── dashboard/
│   │   └── MetricsCards.tsx      # SLA stats, response times, volume
│   └── ui/                       # Shared primitives (buttons, inputs)
│
├── lib/
│   ├── supabase/
│   │   ├── client.ts             # Browser client (anon key)
│   │   ├── server.ts             # Server client (service_role or user JWT)
│   │   └── middleware.ts         # Auth session refresh
│   ├── zapi/
│   │   └── client.ts             # Z-API REST wrapper (send message)
│   └── sla/
│       └── calculator.ts         # Business-hours elapsed time calculation
│
├── types/
│   └── database.ts               # Generated Supabase types
│
└── vps/                          # Deployed separately to Hostinger VPS
    ├── server.ts                 # Express app entry point
    ├── webhooks/
    │   ├── receive.ts            # Handles Z-API "receive" event
    │   ├── status.ts             # Handles Z-API "status" event
    │   └── delivery.ts           # Handles Z-API "delivery" event
    └── cron/
        └── sla-checker.ts        # node-cron job, runs every 5 min
```

### Structure Rationale

- **app/api/**: Route Handlers for all server-side mutations; never called from webhook (Z-API calls VPS directly)
- **vps/**: Separate deployable — Express server with a fixed public IP that Z-API can reliably reach; Vercel serverless is unsuitable because Z-API requires a stable webhook URL and the SLA cron must run continuously
- **lib/supabase/**: Two clients — browser client uses anon key + user JWT (RLS enforced), server client uses service_role only for VPS webhook writes that arrive without a user session
- **lib/sla/**: Business-hours calculator extracted into its own module because it's used in both the VPS cron and the dashboard metrics; pure functions, testable in isolation
- **types/database.ts**: Generated from Supabase CLI (`supabase gen types`) to keep DB schema and TypeScript in sync

## Architectural Patterns

### Pattern 1: Dual-Server Split (Vercel + VPS)

**What:** Frontend/API on Vercel (serverless), webhook receiver + cron on a VPS with a stable static IP.

**When to use:** Whenever an external service (Z-API) needs a fixed, always-available URL to POST to, and periodic cron jobs must run continuously without cold starts.

**Trade-offs:**
- Pro: Vercel handles scaling and deployment of the UI; VPS handles reliability requirements
- Pro: VPS service_role key is never exposed to the browser
- Con: Two deployment targets to manage; need to keep VPS Express server alive (use PM2)

**Example:**
```typescript
// vps/webhooks/receive.ts
export async function handleReceive(req: Request, res: Response) {
  // Respond immediately — Z-API expects < 5s
  res.status(200).json({ ok: true })

  const payload = req.body
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE!)

  // Upsert contact, find or create conversation, insert message
  await upsertIncomingMessage(supabase, payload)
}
```

### Pattern 2: RLS-Based Squad Visibility

**What:** PostgreSQL Row-Level Security policies on `conversations` and `messages` tables enforce that attendants only see rows belonging to their squads. No application-level filtering needed.

**When to use:** Multi-tenant or multi-team data where visibility must be enforced at the database layer, not just the UI.

**Trade-offs:**
- Pro: Security cannot be bypassed by a frontend bug or missing query filter
- Pro: Supabase Realtime respects RLS — clients only receive events for rows they can read
- Con: Requires careful index design on `squad_id` columns; missing indexes cause full table scans on every query
- Con: Admin/service_role writes must bypass RLS intentionally (webhook writes)

**Example:**
```sql
-- conversations: attendant sees only their squads
CREATE POLICY "squad_members_see_conversations"
ON conversations FOR SELECT
USING (
  squad_id IN (
    SELECT squad_id FROM squad_members
    WHERE user_id = auth.uid()
  )
);
```

### Pattern 3: Optimistic Realtime via Supabase Channels

**What:** The inbox subscribes to `postgres_changes` on the `messages` table. New messages inserted by the VPS webhook are immediately pushed to all connected attendants whose RLS policies allow access.

**When to use:** Any live inbox or feed where server-side writes must appear in the UI without polling.

**Trade-offs:**
- Pro: Zero polling; updates arrive via WebSocket
- Pro: Supabase Realtime filters by RLS automatically — no need to manually scope channels
- Con: Realtime requires the `supabase_realtime` publication to be configured for each table
- Con: The browser client must be a Client Component; use `"use client"` and `useEffect` for subscriptions

**Example:**
```typescript
// components/inbox/ConversationList.tsx
useEffect(() => {
  const channel = supabase
    .channel('inbox')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages' },
      (payload) => setMessages((prev) => [...prev, payload.new as Message])
    )
    .subscribe()
  return () => { supabase.removeChannel(channel) }
}, [])
```

## Data Flow

### Inbound Message Flow (WhatsApp → Inbox)

```
Contact sends WhatsApp message
    ↓
Z-API detects message, fires POST to VPS /webhook/receive
    ↓
VPS responds HTTP 200 immediately (< 5s to avoid Z-API retry)
    ↓ (async)
VPS normalizes payload
    ↓
VPS calls Supabase (service_role):
  - UPSERT contacts (phone → contact record)
  - FIND or CREATE conversation (contact + squad assignment)
  - INSERT message row
    ↓
Supabase Realtime broadcasts INSERT event to subscribed clients
    ↓
Browser clients (RLS-filtered) receive event → update inbox state
```

### Outbound Message Flow (Attendant → WhatsApp)

```
Attendant types message, clicks Send
    ↓
Browser calls POST /api/messages/send (user JWT)
    ↓
Next.js Route Handler:
  - Validates session (Supabase Auth)
  - Checks attendant belongs to conversation's squad
  - Prepends sender name: "*Eduardo:* [message]"
  - Calls Z-API REST: POST /send-text
    ↓
Z-API delivers message to WhatsApp
    ↓
Route Handler writes message to Supabase DB
    ↓
Supabase Realtime broadcasts INSERT → sender's own UI updates
```

### SLA Alert Flow (Cron → Dashboard)

```
VPS node-cron fires every 5 minutes
    ↓
SLA Checker queries Supabase (service_role):
  SELECT conversations WHERE status = 'open'
    AND last_inbound_at IS NOT NULL
    AND last_outbound_at < last_inbound_at (unanswered)
    ↓
For each unanswered conversation:
  - Calculate business_hours_elapsed(last_inbound_at, NOW())
  - If >= 60 minutes AND no existing open alert:
    INSERT INTO sla_alerts (conversation_id, triggered_at)
    ↓
Supabase Realtime broadcasts INSERT on sla_alerts
    ↓
Dashboard client receives alert → highlights conversation in inbox
```

### Auth / Session Flow

```
Attendant opens app → middleware checks Supabase session cookie
    ↓ (no session)
Redirect → /login
    ↓
Supabase Auth validates email/password → issues JWT
JWT contains: user_id, role (admin/leader/attendant), squad_ids[]
    ↓
Browser stores session → RLS policies use auth.uid() and JWT claims
```

## Integration Points

### External Services

| Service | Integration Pattern | Critical Notes |
|---------|---------------------|----------------|
| Z-API | VPS receives POST webhooks; Next.js API sends REST POST /send-text | Z-API requires a static IP or stable domain — Vercel's dynamic URLs won't work as webhook target; use VPS domain |
| Supabase Auth | `@supabase/ssr` for server-side session; `@supabase/supabase-js` browser client | Use `createServerClient` in middleware and Route Handlers; `createBrowserClient` in Client Components |
| Supabase Realtime | Browser subscribes to `postgres_changes` on `messages` and `sla_alerts` tables | Must enable Realtime on each table via SQL publication; RLS is respected automatically |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| VPS Webhook → Supabase | Supabase JS client with `service_role` key | Bypasses RLS intentionally — VPS is a trusted server, not a user session |
| Next.js Route Handler → Supabase | Supabase JS client with user JWT from session cookie | RLS enforced — attendant can only write to conversations in their squads |
| Next.js Route Handler → Z-API | HTTP REST (fetch) with Z-API instance token | Token stored as server-side env var, never exposed to browser |
| VPS Cron → Supabase | Same Supabase client as webhook, `service_role` | Reads all open conversations across all squads for SLA evaluation |
| Browser → Supabase Realtime | WebSocket via `supabase-js` browser client | Anon key is safe here; RLS limits what events the client receives |

## Suggested Build Order

The component dependencies define this order. Each phase delivers a working vertical slice.

```
1. Database schema + RLS policies
   └── Required by: everything else

2. Supabase Auth + Next.js session middleware
   └── Required by: all protected pages and API routes

3. Squad + Contact CRUD (admin UI + API routes)
   └── Required by: conversation assignment, inbox visibility

4. VPS Webhook Receiver (inbound messages → DB)
   └── Required by: inbox having real data to display

5. Inbox UI + Supabase Realtime subscriptions
   └── Required by: attendants doing their job

6. Outbound message sending (Route Handler → Z-API)
   └── Required by: attendants replying to contacts

7. SLA business-hours calculator + VPS cron
   └── Required by: SLA alerts in dashboard

8. Dashboard metrics (response times, volume, rankings)
   └── Depends on: sufficient message data from step 4-6
```

## Scaling Considerations

| Scale | Architecture Adjustments |
|-------|--------------------------|
| 0–20 attendants | Current design is sufficient; single Supabase project, single VPS, Vercel hobby/pro |
| 20–200 attendants | Add Supabase connection pooling (PgBouncer, already available in Supabase); review RLS index coverage |
| 200+ attendants | Partition `messages` table by month; consider Supabase dedicated compute; multiple VPS instances behind a load balancer (stateless webhook receivers) |

### Scaling Priorities

1. **First bottleneck — RLS index performance:** As conversations grow, missing indexes on `squad_id`, `contact_id`, and `last_inbound_at` will cause slow queries. Add these before launch.
2. **Second bottleneck — Realtime connection count:** Supabase Realtime has concurrent connection limits per plan. At 50+ simultaneous attendants, verify Supabase plan limits and consider filtering subscriptions to only the active squad's conversations.

## Anti-Patterns

### Anti-Pattern 1: Webhook on Vercel

**What people do:** Point Z-API webhook URL at a Vercel API route (e.g., `https://app.vercel.app/api/webhook`).

**Why it's wrong:** Vercel serverless functions have no guaranteed static IP (Z-API may whitelist IPs) and cold starts can exceed Z-API's 5-second response window. Vercel deployment URLs also change on preview branches, breaking webhook registration.

**Do this instead:** Deploy the Express webhook receiver on the VPS with a fixed domain. The VPS URL is registered once in the Z-API dashboard.

### Anti-Pattern 2: Application-Level Squad Filtering

**What people do:** Fetch all conversations, then filter in JavaScript: `conversations.filter(c => userSquads.includes(c.squad_id))`.

**Why it's wrong:** Exposes all conversation data to the network even if not displayed. If Realtime subscriptions are not also filtered, attendants receive events from other squads.

**Do this instead:** Implement RLS policies so the database never returns unauthorized rows. Supabase Realtime automatically respects these policies — no client-side filtering needed.

### Anti-Pattern 3: Storing service_role Key in Next.js Client

**What people do:** Use `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE` to give the browser elevated access.

**Why it's wrong:** Any key prefixed `NEXT_PUBLIC_` is embedded in the client bundle and readable by anyone visiting the site. The `service_role` key bypasses all RLS — catastrophic exposure.

**Do this instead:** Keep `service_role` only in VPS environment variables. Next.js Route Handlers use the user's JWT (from the session cookie) so RLS always applies.

### Anti-Pattern 4: SLA Calculation at Query Time

**What people do:** Calculate SLA status in a SQL query or API handler on every dashboard load using a complex business-hours window function.

**Why it's wrong:** Business-hours calculation with lunch breaks is complex logic, expensive to run on every page load, and difficult to test.

**Do this instead:** Run the SLA cron on the VPS every 5 minutes and write pre-computed `sla_alerts` rows to the database. The dashboard queries the pre-computed results — simple SELECT, no calculation at read time.

## Sources

- [Z-API Webhooks Introduction](https://developer.z-api.io/en/webhooks/introduction) — event types, POST method requirement (HIGH confidence)
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — RLS policy patterns (HIGH confidence)
- [Supabase Realtime with Next.js](https://supabase.com/docs/guides/realtime/realtime-with-nextjs) — channel subscription patterns (HIGH confidence)
- [Building APIs with Next.js](https://nextjs.org/blog/building-apis-with-nextjs) — Route Handler vs Server Actions decision (HIGH confidence)
- [Vercel Cron Job Limitations](https://vercel.com/docs/cron-jobs) — no persistent processes; timeout constraints (HIGH confidence)
- [Multi-Tenant RLS on Supabase](https://dev.to/blackie360/-enforcing-row-level-security-in-supabase-a-deep-dive-into-lockins-multi-tenant-architecture-4hd2) — squad isolation pattern (MEDIUM confidence)
- [Supabase service_role key guidance](https://github.com/orgs/supabase/discussions/1284) — when server-side service_role is appropriate (HIGH confidence)
- [node-cron scheduling](https://betterstack.com/community/guides/scaling-nodejs/node-cron-scheduled-tasks/) — VPS cron implementation (HIGH confidence)
- [WhatsApp Next.js + Supabase production example](https://github.com/hetref/whatsapp-chat) — production pattern validation (MEDIUM confidence)

---
*Architecture research for: WhatsApp customer service platform — DigisacSquad*
*Researched: 2026-03-25*
