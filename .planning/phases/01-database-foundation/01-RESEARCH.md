# Phase 1: Database Foundation - Research

**Researched:** 2026-03-25
**Domain:** Supabase PostgreSQL schema, RLS policies, indexes, TypeScript type generation
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
None — all implementation choices are at Claude's discretion for this pure infrastructure phase.

### Claude's Discretion
All implementation choices for this phase:
- Exact column types and constraint naming conventions
- Index strategy (btree vs others)
- RLS policy implementation approach
- Migration file structure

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| CONV-01 | Conversations belong to a squad (independent of contact's default squad) | Schema design: conversations.squad_id column with FK to squads; contact's default squad is separate from conversation assignment |
| CONV-06 | Visibility enforced at database level via Supabase RLS | RLS policies on conversations and messages using squad_members join; (select auth.uid()) caching pattern; TO authenticated clause |
</phase_requirements>

---

## Summary

This phase creates the entire PostgreSQL database foundation in Supabase before any application code touches the database. The deliverable is a set of SQL migration files that produce all required tables, Row Level Security policies, performance indexes, and generated TypeScript types committed to the repository.

The architecture is driven by two non-negotiable constraints from the project's prior research: roles must be stored in a `profiles` table (not JWT metadata) because changing this later breaks all RLS policies; and RLS must be enabled at table creation time, with policies written before application queries. These are documented in STATE.md as locked decisions.

The critical technical challenge is writing performant RLS policies. Supabase's official documentation benchmarks show a 94–99% performance improvement when using `(select auth.uid())` (cached scalar subquery) instead of `auth.uid()` directly in policy USING clauses, and a 99.78% improvement when the squad membership subquery is written with the correct join direction: `squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = (select auth.uid()))` rather than the inverted form.

**Primary recommendation:** Deliver the schema in three migration files (tables+constraints, RLS policies, indexes) plus a `supabase gen types` script committed to package.json. Enable Realtime publication for the two tables that will receive live subscriptions (conversations, messages) in the same migration.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Supabase CLI | latest (v2.x) | Migrations, type generation, local dev | Official toolchain; `supabase migration new` generates timestamped files; `supabase db push` deploys to remote |
| PostgreSQL (via Supabase) | 15.x (managed) | Relational DB with RLS | Project constraint; Supabase Cloud runs Postgres 15 |
| @supabase/supabase-js | 2.99.x | JS client (consumed by later phases) | Project constraint — already established in STACK.md |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| `supabase gen types` | Generate TypeScript types from live schema | Run after each migration; output to `src/types/database.ts` |
| `supabase db push` | Deploy migrations to remote Supabase project | Use `--dry-run` to preview before applying |
| `supabase db reset` | Reapply all migrations locally | Use during development to verify migration idempotency |
| `supabase migration list` | Compare local vs remote migration history | Verify sync before deployment |

**Installation (dev dependency only — no runtime package needed for this phase):**
```bash
npm install -D supabase
```

**Add to package.json scripts:**
```json
{
  "scripts": {
    "db:types": "supabase gen types --lang=typescript --project-id \"$SUPABASE_PROJECT_ID\" > src/types/database.ts",
    "db:push": "supabase db push",
    "db:reset": "supabase db reset"
  }
}
```

**Version verification:** The Supabase CLI is installed as a dev dependency via npm. The `supabase` npm package mirrors the CLI binary. As of 2026-03-25, the npm registry lists `supabase@2.x` as current. Run `npm view supabase version` to confirm before installing.

---

## Architecture Patterns

### Recommended Migration File Structure

```
supabase/
├── migrations/
│   ├── 20260325000001_create_tables.sql       # Wave 1: tables + constraints
│   ├── 20260325000002_create_rls_policies.sql # Wave 2: RLS policies
│   └── 20260325000003_create_indexes.sql      # Wave 3: indexes + Realtime publication
└── seed.sql                                   # Optional: seed data for dev/testing
```

**Rationale for three files:**
- Splitting tables from policies makes the policy logic reviewable without table DDL noise
- Splitting indexes last means they can be tuned or added without re-running table creation
- All three files are applied atomically in order by `supabase db reset` and `supabase db push`

### Recommended Project Structure (types output)

```
src/
└── types/
    └── database.ts   # Generated by `npm run db:types` — never edit manually
```

### Pattern 1: Table Creation with RLS Enabled at Birth

**What:** Every `CREATE TABLE` statement is immediately followed by `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`. No table ever exists without RLS enabled.

**When to use:** All tables, always, from the first migration. Non-negotiable per STATE.md.

**Example:**
```sql
-- Source: Supabase official docs + STATE.md locked decision
create table public.conversations (
  id          uuid primary key default gen_random_uuid(),
  squad_id    uuid not null references public.squads(id) on delete cascade,
  contact_id  uuid not null references public.contacts(id) on delete cascade,
  status      text not null default 'open' check (status in ('open', 'closed')),
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.conversations enable row level security;
```

### Pattern 2: Performant RLS Squad Visibility Policy

**What:** RLS SELECT policy that lets a user see only conversations belonging to squads they are a member of. Uses the cached scalar subquery pattern for `auth.uid()` and the correct subquery direction for the membership join.

**When to use:** On `conversations` and `messages` tables. Also on `squad_members`, `sla_alerts`.

**Example (conversations — Agent sees only their squads):**
```sql
-- Source: https://supabase.com/docs/guides/database/postgres/row-level-security
-- Performance pattern: 99.78% improvement over inverted join form

create policy "agents_see_own_squad_conversations"
on public.conversations
for select
to authenticated
using (
  squad_id in (
    select squad_id
    from public.squad_members
    where user_id = (select auth.uid())
  )
);
```

**Why this direction matters:**
- CORRECT: `squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = auth.uid())` — Postgres evaluates the subquery once per statement
- WRONG: `auth.uid() IN (SELECT user_id FROM squad_members WHERE squad_id = conversations.squad_id)` — Postgres evaluates per row, causing full table scans

### Pattern 3: Role-Based RLS Using profiles Table

**What:** Admin and Leader roles get broader access (all squads vs. own squads). Roles are read from the `profiles` table, NOT from JWT metadata.

**Why profiles table (not JWT):** Documented in STATE.md — changing JWT-based role claims after RLS policies are written breaks all policies. Profile-table roles can be updated without migration.

**Example (Admin bypass — sees all conversations):**
```sql
-- Admin policy: read role from profiles table, not JWT
create policy "admins_see_all_conversations"
on public.conversations
for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid())
    and role = 'admin'
  )
);
```

**Example (Leader sees only squads they lead):**
```sql
create policy "leaders_see_led_squad_conversations"
on public.conversations
for select
to authenticated
using (
  squad_id in (
    select squad_id
    from public.squad_members
    where user_id = (select auth.uid())
    and role = 'leader'
  )
);
```

**Note:** Multiple SELECT policies on the same table are OR'd by Postgres. Admin policy + Leader policy + Agent policy together give correct access without a single complex CASE expression.

### Pattern 4: UNIQUE Constraint for Idempotent Webhook Inserts

**What:** `messages.external_id` carries the Z-API message ID. A UNIQUE constraint turns duplicate webhook retries into graceful no-ops (unique violation caught by the VPS handler).

**When to use:** On `messages` table. Required by success criterion 3.

```sql
-- Source: PITFALLS.md — Pitfall 5 (duplicate messages from webhook retries)
create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  external_id text unique,   -- Z-API messageId; NULL for internally-created messages
  ...
);
```

### Pattern 5: Enabling Realtime on Tables via Migration

**What:** Add tables to the `supabase_realtime` publication so Supabase can broadcast changes to subscribed clients.

**When to use:** For `conversations` and `messages` — the two tables Phase 5 (Inbox UI) will subscribe to via Broadcast channels.

```sql
-- Source: https://github.com/orgs/supabase/discussions/11573
-- Run in the indexes migration (last migration in the phase)
alter publication supabase_realtime add table public.conversations;
alter publication supabase_realtime add table public.messages;
```

### Anti-Patterns to Avoid

- **RLS added after the fact:** Never deploy a table without `ENABLE ROW LEVEL SECURITY` in the same migration. The Supabase security advisor flags this and data leakage can occur between migration and policy application.
- **auth.uid() without SELECT wrapper:** Writing `auth.uid() = user_id` instead of `(select auth.uid()) = user_id` disables per-statement caching, causing the function to execute on every row scanned.
- **Inverted membership subquery:** `auth.uid() IN (SELECT user_id FROM squad_members WHERE squad_id = table.squad_id)` is a correlated subquery — it re-executes per row. Always push the uid lookup inside the subquery WHERE clause.
- **Roles in JWT app_metadata:** `auth.jwt() -> 'app_metadata' -> 'role'` as the RLS role source means changing a user's role requires reissuing a JWT token. Use the `profiles` table instead.
- **Missing policies for INSERT/UPDATE/DELETE:** Enabling RLS without write policies means authenticated users cannot insert or modify their own data. Every table needs explicit policies for all operations it permits.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Migration version tracking | Custom migrations table | Supabase CLI (`supabase_migrations.schema_migrations`) | CLI handles ordering, deduplication, remote sync |
| TypeScript DB types | Manual interface definitions | `supabase gen types` | Types go stale; CLI generates from live schema |
| UUID generation | Application-layer UUID | `gen_random_uuid()` in Postgres default | DB-generated UUIDs are safer, no round-trip needed |
| Timestamps | `Date.now()` from app code | `now()` in Postgres default | DB timestamps are consistent across all writers (VPS, Next.js, admin) |
| Soft delete | Custom `deleted_at` column logic | Decide at schema time | Harder to add to RLS policies after the fact |

**Key insight:** Supabase CLI is the source of truth for migration state. Do not apply raw SQL directly to the remote database — always go through `supabase db push` to keep migration history in sync.

---

## Full Schema Design

Based on the success criteria and all requirements in REQUIREMENTS.md:

### Table: profiles

```sql
create table public.profiles (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null unique references auth.users(id) on delete cascade,
  full_name  text not null,
  role       text not null default 'agent' check (role in ('admin', 'leader', 'agent')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
```

**Why:** Roles stored here, not in JWT metadata. user_id FK → auth.users. The `unique` on user_id ensures one profile per auth user.

### Table: squads

```sql
create table public.squads (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.squads enable row level security;
```

### Table: squad_members

```sql
create table public.squad_members (
  id         uuid primary key default gen_random_uuid(),
  squad_id   uuid not null references public.squads(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'agent' check (role in ('leader', 'agent')),
  created_at timestamptz not null default now(),
  unique (squad_id, user_id)
);
alter table public.squad_members enable row level security;
```

**Why:** UNIQUE(squad_id, user_id) prevents duplicate memberships. `role` here is squad-level role (leader vs agent within a squad), distinct from `profiles.role` (system-wide role).

### Table: contacts

```sql
create table public.contacts (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  phone          text not null unique,
  default_squad_id uuid references public.squads(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.contacts enable row level security;
```

**Why:** `phone` is UNIQUE — used as the deduplication key when Z-API webhooks arrive with a phone number. `default_squad_id` is the contact's home squad, but conversations can belong to any squad (CONV-01).

### Table: conversations

```sql
create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  squad_id         uuid not null references public.squads(id) on delete cascade,
  contact_id       uuid not null references public.contacts(id) on delete cascade,
  status           text not null default 'open' check (status in ('open', 'closed')),
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.conversations enable row level security;
```

**Why:** `squad_id` is the primary visibility axis — RLS policies filter by this column. `last_inbound_at` is the SLA trigger timestamp. `last_outbound_at` determines if a conversation is "unanswered" (used by the SLA cron).

### Table: messages

```sql
create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  external_id     text unique,           -- Z-API messageId; NULL for system/internal messages
  direction       text not null check (direction in ('inbound', 'outbound')),
  body            text not null,
  sender_name     text,                  -- populated for outbound messages (prefixed agent name)
  status          text not null default 'sent' check (status in ('sent', 'delivered', 'read', 'failed')),
  created_at      timestamptz not null default now()
);
alter table public.messages enable row level security;
```

**Why:** `external_id` UNIQUE satisfies success criterion 3. `direction` + `sender_name` support the outbound agent name prefix feature (WAPI-03, Phase 6). No `updated_at` — messages are immutable once written.

### Table: sla_alerts

```sql
create table public.sla_alerts (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  triggered_at    timestamptz not null default now(),
  resolved_at     timestamptz,
  created_at      timestamptz not null default now()
);
alter table public.sla_alerts enable row level security;
```

**Why:** Pre-computed alerts written by the VPS cron. `resolved_at` NULL = active alert. The inbox UI queries `WHERE resolved_at IS NULL` to highlight overdue conversations.

### Table: system_health

```sql
create table public.system_health (
  id           uuid primary key default gen_random_uuid(),
  service      text not null,             -- e.g., 'zapi', 'supabase'
  status       text not null check (status in ('connected', 'disconnected', 'degraded')),
  checked_at   timestamptz not null default now(),
  metadata     jsonb
);
alter table public.system_health enable row level security;
```

**Why:** Written by the VPS health-check cron (Pitfall 1 — Z-API session disconnects). The inbox UI reads this to show the "WhatsApp disconnected" warning banner.

---

## Common Pitfalls

### Pitfall 1: Wrong Subquery Direction in RLS Membership Check

**What goes wrong:** Policy written as `auth.uid() IN (SELECT user_id FROM squad_members WHERE squad_id = conversations.squad_id)` — this is a correlated subquery that re-evaluates per row.

**Why it happens:** It reads naturally in English but is a performance disaster at scale.

**How to avoid:** Always write it inverted: `squad_id IN (SELECT squad_id FROM squad_members WHERE user_id = (select auth.uid()))`. This lets Postgres evaluate the subquery once per statement.

**Warning signs:** Slow conversation list queries even with small data sets; `EXPLAIN ANALYZE` shows "Rows Removed by Row Security" with high numbers.

### Pitfall 2: RLS Enabled But No Policies Written — Blocks All Access

**What goes wrong:** `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` without any policies causes all authenticated queries to return 0 rows. Not a security issue — just breaks the app invisibly.

**Why it happens:** Developers enable RLS but forget to add the permissive SELECT policy before testing.

**How to avoid:** In the same migration file that enables RLS, immediately write at minimum the SELECT policy. Test by querying as a non-admin user with `anon` key.

**Warning signs:** Supabase dashboard shows data in the table editor (which bypasses RLS) but the application returns empty arrays.

### Pitfall 3: Forgetting to Enable Realtime Publication

**What goes wrong:** Supabase Realtime subscriptions silently receive no events even though the subscription code is correct.

**Why it happens:** Tables must be added to the `supabase_realtime` PostgreSQL publication. This is not done automatically at table creation time.

**How to avoid:** Add `ALTER PUBLICATION supabase_realtime ADD TABLE ...` for `conversations` and `messages` in the final migration. Verify in the Supabase Dashboard → Database → Replication.

### Pitfall 4: TypeScript Types Committed Without Running gen types

**What goes wrong:** Subsequent phases use stale types that don't match the actual schema, causing type errors that appear only at runtime.

**How to avoid:** Run `npm run db:types` after every migration and commit the updated `src/types/database.ts` as part of the same PR. Add a note in the task that types must be regenerated and committed.

### Pitfall 5: messages.external_id NOT NULL Breaks Internal Messages

**What goes wrong:** If `external_id` has a NOT NULL constraint, outbound messages composed by agents (which have no Z-API message ID at insert time) cannot be inserted.

**How to avoid:** `external_id` must be nullable (`text unique` without `not null`). The UNIQUE constraint still catches duplicates for inbound messages that carry an external ID.

---

## Code Examples

### Complete RLS Policy Set for conversations

```sql
-- Source: https://supabase.com/docs/guides/database/postgres/row-level-security

-- 1. Agents: see conversations from their squads
create policy "agents_see_own_squad_conversations"
on public.conversations for select
to authenticated
using (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);

-- 2. Admins: see all conversations
create policy "admins_see_all_conversations"
on public.conversations for select
to authenticated
using (
  exists (
    select 1 from public.profiles
    where user_id = (select auth.uid()) and role = 'admin'
  )
);

-- 3. Service role (VPS webhook): INSERT without user session
-- service_role key bypasses RLS entirely — no policy needed for VPS writes
-- Only authenticated users (agents/leaders/admins) need INSERT policies:
create policy "squad_members_insert_conversations"
on public.conversations for insert
to authenticated
with check (
  squad_id in (
    select squad_id from public.squad_members
    where user_id = (select auth.uid())
  )
);
```

### Index Definitions

```sql
-- Source: https://supabase.com/docs/guides/database/postgres/indexes + PITFALLS.md Performance Traps

-- conversations: RLS filtering + SLA cron query
create index idx_conversations_squad_id on public.conversations(squad_id);
create index idx_conversations_contact_id on public.conversations(contact_id);
create index idx_conversations_last_inbound_at on public.conversations(last_inbound_at);
create index idx_conversations_status on public.conversations(status) where status = 'open';

-- messages: inbox thread loading + RLS filtering via conversation
create index idx_messages_conversation_id on public.messages(conversation_id);
create index idx_messages_created_at on public.messages(created_at);

-- squad_members: RLS policy subquery performance
create index idx_squad_members_user_id on public.squad_members(user_id);
create index idx_squad_members_squad_id on public.squad_members(squad_id);

-- profiles: RLS admin role lookup
create index idx_profiles_user_id on public.profiles(user_id);

-- sla_alerts: inbox highlighting query
create index idx_sla_alerts_conversation_id on public.sla_alerts(conversation_id);
create index idx_sla_alerts_resolved_at on public.sla_alerts(resolved_at) where resolved_at is null;
```

**Note on the partial index on conversations(status):** `WHERE status = 'open'` makes the SLA cron query fast because the cron only ever queries open conversations. The index ignores closed conversations entirely.

### TypeScript Type Generation Command

```bash
# Remote project (production/staging)
npx supabase gen types --lang=typescript --project-id "$SUPABASE_PROJECT_ID" > src/types/database.ts

# Local dev stack
npx supabase gen types --lang=typescript --local > src/types/database.ts
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `auth.uid()` directly in policy | `(select auth.uid())` wrapped in SELECT | Supabase docs update ~2023 | 94% performance improvement per Supabase benchmarks |
| `ALTER TABLE ... REPLICA IDENTITY FULL` for Realtime | Default replica identity sufficient for Broadcast pattern | 2024 (Broadcast channel pattern) | Eliminates need for FULL replica identity; reduces WAL bloat |
| Separate `gen types typescript` subcommand | `gen types --lang=typescript` (flags-based) | Supabase CLI v2 | Minor syntax change; old form still works but deprecated |

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | None detected — greenfield project, Wave 0 must create |
| Config file | None — see Wave 0 gaps |
| Quick run command | `npx supabase db reset` (verifies migrations apply cleanly) |
| Full suite command | Manual SQL verification queries (see below) |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CONV-01 | conversations.squad_id column exists, FK to squads, independent of contacts.default_squad_id | smoke | `supabase db reset` — migration must apply without error | ❌ Wave 0 |
| CONV-06 | Agent in Squad A cannot SELECT rows from Squad B's conversations | integration | Manual SQL query as authenticated user + verify 0 rows returned | ❌ Wave 0 (manual only) |
| SC-1 | All 8 tables exist with correct columns | smoke | `supabase db reset` | ❌ Wave 0 |
| SC-2 | RLS enabled on every table, cross-squad isolation | integration | Manual: query as Agent user for cross-squad data | ❌ Wave 0 (manual) |
| SC-3 | UNIQUE on messages.external_id rejects duplicates | smoke | Manual: INSERT duplicate external_id → verify unique violation | ❌ Wave 0 (manual) |
| SC-4 | Indexes present and used | smoke | `EXPLAIN ANALYZE` query on conversations WHERE squad_id = ? | ❌ Wave 0 (manual) |
| SC-5 | TypeScript types generated and committed | smoke | `npm run db:types && git diff src/types/database.ts` | ❌ Wave 0 |

**CONV-06 and cross-squad RLS verification are manual-only** because they require an authenticated Supabase session with a specific user JWT, which cannot be scripted without a running auth service. The correct verification is: create two users in different squads via Supabase Auth, query conversations as each user, confirm zero cross-contamination.

### Sampling Rate

- **Per task commit:** `npx supabase db reset` (verifies all migrations apply in order)
- **Per wave merge:** Full manual verification checklist (see above table)
- **Phase gate:** All smoke tests pass + manual RLS isolation test passes before moving to Phase 2

### Wave 0 Gaps

- [ ] `supabase/migrations/` directory does not exist — created by `supabase init`
- [ ] `src/types/` directory does not exist — created when `gen types` runs
- [ ] Supabase CLI installed as dev dependency: `npm install -D supabase`
- [ ] `supabase init` run in project root to create local config
- [ ] `supabase link --project-ref $PROJECT_ID` to link to remote project

---

## Open Questions

1. **squad_members.role vs profiles.role — two-role system**
   - What we know: `profiles.role` = system-wide (admin/leader/agent). `squad_members.role` = squad-level (leader/agent within a squad).
   - What's unclear: Does a "Leader" in the system (profiles.role = 'leader') always have leader role in every squad they belong to? Or can they be an agent in some squads and a leader in others?
   - Recommendation: Design the schema to support per-squad roles (squad_members.role). RLS can always be simplified later; adding a column later is a migration. For Phase 1, keep both columns.

2. **messages.sender_name — nullable or required?**
   - What we know: Outbound messages are prefixed with agent name (WAPI-03). Inbound messages have no sender_name.
   - What's unclear: Should sender_name be the full name or just the display value?
   - Recommendation: Make it nullable text. Phase 6 (outbound sending) populates it.

3. **system_health — one row per check or latest-only?**
   - What we know: VPS health-check cron writes to this table every 5 minutes.
   - What's unclear: Should the table accumulate history rows or only keep the latest status per service?
   - Recommendation: Accumulate rows (append-only). The UI reads `ORDER BY checked_at DESC LIMIT 1`. History is useful for debugging. Add a weekly cleanup cron in Phase 7 if table grows too large.

---

## Sources

### Primary (HIGH confidence)

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — RLS policy patterns, `(select auth.uid())` caching, membership subquery direction, performance benchmarks
- [Supabase RLS Performance](https://supabase.com/docs/guides/database/postgres/row-level-security#performance-tips) — 94.97% improvement with SELECT wrap; 99.78% with correct join direction
- [Supabase gen types CLI reference](https://supabase.com/docs/reference/cli/supabase-gen-types) — exact flags: `--lang`, `--project-id`, `--local`, `--linked`
- [Supabase Database Migrations](https://supabase.com/docs/guides/deployment/database-migrations) — timestamped file convention, `supabase migration new`, `supabase db push`
- [Supabase Generating TypeScript Types](https://supabase.com/docs/guides/api/rest/generating-types) — `--project-id` flag, package.json script pattern
- [Supabase Realtime publication SQL](https://github.com/orgs/supabase/discussions/11573) — `ALTER PUBLICATION supabase_realtime ADD TABLE` in migration files
- [Supabase Managing Indexes](https://supabase.com/docs/guides/database/postgres/indexes) — B-tree as default, foreign key indexing, partial indexes
- Project STACK.md, ARCHITECTURE.md, PITFALLS.md, STATE.md — locked decisions and established patterns

### Secondary (MEDIUM confidence)

- [Supabase RLS Best Practices — makerkit.dev](https://makerkit.dev/blog/tutorials/supabase-rls-best-practices) — production RBAC patterns, OR'd policies for role hierarchy
- [Multi-tenant RLS deep dive — dev.to](https://dev.to/blackie360/-enforcing-row-level-security-in-supabase-a-deep-dive-into-lockins-multi-tenant-architecture-4hd2) — squad isolation pattern cross-referenced in ARCHITECTURE.md

---

## Metadata

**Confidence breakdown:**
- Schema design: HIGH — derived directly from requirements and architecture docs
- RLS patterns: HIGH — verified against official Supabase docs with benchmark numbers
- Index strategy: HIGH — verified against official Postgres/Supabase indexing docs
- Type generation: HIGH — verified against official CLI reference
- Migration file structure: HIGH — verified against official Supabase migration docs

**Research date:** 2026-03-25
**Valid until:** 2026-04-25 (Supabase CLI stable; 30-day window appropriate)
