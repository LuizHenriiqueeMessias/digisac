# Phase 8: Dashboard + Metrics - Research

**Researched:** 2026-03-26
**Domain:** React data visualization, PostgreSQL analytics queries, URL-state filter management
**Confidence:** HIGH

## Summary

Phase 8 adds a read-only analytics dashboard for Leaders and Admins showing squad/agent performance data. The data model (messages, conversations, squad_members, sla_alerts, profiles) is already in the database — Phase 8 is entirely about querying it correctly and rendering it with charts and filters.

The central challenge is computing "average first response time per agent" from raw message rows. This requires a SQL window-function CTE: for each conversation, find the first inbound message, then find the first outbound message that is later, compute the gap, and average. This cannot be done with a simple Supabase `.select()` chain — it requires a raw `rpc()` call to a Postgres function.

The filter mechanism (squad, agent, period) must update the page without a full reload. The project already uses `router.push()` with URL `searchParams` for the contacts filter; the same pattern scales to the dashboard. No new state library is needed.

**Primary recommendation:** Use shadcn `chart` component (wraps Recharts v3) for all visualizations. Use Postgres `rpc()` functions for the response-time CTE and agent ranking queries. Use the existing `router.push()` + `searchParams` URL pattern for filters — do NOT add nuqs.

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| DASH-01 | Average response time displayed per squad and per agent | Postgres CTE/window-function RPC; ChartContainer BarChart per agent |
| DASH-02 | Open conversations count (total and per squad) | Simple Supabase `.select()` with `.eq('status','open')` grouped by squad_id |
| DASH-03 | SLA alerts triggered per period (day/week/month) | Query sla_alerts WHERE triggered_at in period; counts for triggered and resolved |
| DASH-04 | Agent ranking by response speed and message volume | Same CTE as DASH-01 plus COUNT of outbound messages; returns ranked rows for a table |
| DASH-05 | Filters by squad, period, and agent; apply without page reload | URL searchParams + router.replace() pattern (already used in contacts page) |
</phase_requirements>

---

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| recharts | 3.8.1 | SVG chart rendering | De-facto React chart library; used by shadcn chart component |
| shadcn chart | (component, not versioned) | ChartContainer + ChartTooltip wrapper | Consistent styling with existing Radix/shadcn UI; CSS variable theming |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| lucide-react | already installed (^1.7.0) | Icons for stat cards (TrendingUp, AlertTriangle, etc.) | Already in project — no install needed |
| next/navigation useRouter | built-in | URL-based filter updates without page reload | Already used in contact-filter.tsx |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| shadcn chart + recharts | chart.js / victory / visx | Recharts is already the shadcn default; no reason to diverge from project UI stack |
| URL searchParams | nuqs | nuqs adds a dependency and requires NuqsAdapter in root layout; the existing router.replace() pattern is sufficient for 3 filter params |
| Postgres RPC functions | Supabase JS client chaining | Complex aggregations (first-response CTE) cannot be expressed in the PostgREST query builder; RPC is required |

**Installation:**
```bash
npm install recharts
npx shadcn@latest add chart
```

**Version verification:** recharts 3.8.1 confirmed via `npm view recharts version` on 2026-03-26. nuqs 2.8.9 confirmed but NOT needed for this phase.

---

## Architecture Patterns

### Recommended Project Structure
```
src/
├── app/
│   └── (leader)/
│       └── dashboard/
│           └── page.tsx              # Server Component — reads searchParams, runs queries
├── components/
│   └── dashboard/
│       ├── dashboard-filters.tsx     # 'use client' — squad/agent/period selects
│       ├── stat-card.tsx             # Server-compatible — pure display, no interactivity
│       ├── response-time-chart.tsx   # 'use client' — recharts BarChart
│       ├── open-convos-chart.tsx     # 'use client' — recharts BarChart per squad
│       └── agent-ranking-table.tsx   # Server-compatible — pure table, data passed as props
└── lib/
    └── dashboard/
        └── queries.ts                # 'server-only' — all Supabase aggregate queries
```

The dashboard page lives at `/dashboard` inside the `(leader)` route group. The existing `(leader)/layout.tsx` already enforces `admin | leader` role guard — this is the correct placement (same pattern as contacts page at `(leader)/contacts/page.tsx`).

### Pattern 1: Server Component fetches data, passes to client chart

**What:** Page component is async Server Component. It reads `searchParams`, runs all DB queries, then passes plain data arrays as props to `'use client'` chart components.

**When to use:** All dashboard data — this avoids loading states, keeps DB credentials server-side, and uses the Supabase server client correctly.

**Example:**
```typescript
// src/app/(leader)/dashboard/page.tsx
// Source: established project pattern from src/app/(leader)/contacts/page.tsx

interface DashboardPageProps {
  searchParams: Promise<{ squad?: string; agent?: string; period?: string }>
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const { squad, agent, period = 'week' } = await searchParams
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', user!.id)
    .single()

  // Scope squad list to leader's own squads if role === 'leader'
  const squadOptions = await getSquadOptions(supabase, user!.id, profile!.role)

  // All metric queries run in parallel
  const [openCounts, responseTimeRows, slaStats, agentRanking] = await Promise.all([
    getOpenConversationCounts(supabase, { squad }),
    getResponseTimeStats(supabase, { squad, agent, period }),
    getSlaAlertStats(supabase, { squad, period }),
    getAgentRanking(supabase, { squad, period }),
  ])

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <DashboardFilters
        squads={squadOptions}
        currentSquad={squad}
        currentPeriod={period}
        currentAgent={agent}
      />
      {/* stat cards, charts, ranking table rendered with fetched data */}
    </div>
  )
}
```

### Pattern 2: URL searchParams for filters (no page reload)

**What:** Filter selects call `router.replace()` with updated query string. Next.js client-side navigation replaces the URL and triggers a Server Component re-render — no full page load, no browser history pollution.

**When to use:** All three filters (squad, agent, period). This is the exact pattern from `contact-filter.tsx` — use `replace()` instead of `push()`.

**Example:**
```typescript
// src/components/dashboard/dashboard-filters.tsx
'use client'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'

export function DashboardFilters({ squads, agents, currentSquad, currentAgent, currentPeriod }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  function updateFilter(key: string, value: string) {
    const params = new URLSearchParams(searchParams.toString())
    if (value === '__all__' || !value) {
      params.delete(key)
    } else {
      params.set(key, value)
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  return (
    <div className="flex gap-3 mb-6 flex-wrap">
      {/* Squad, Agent, Period selects using existing Radix Select components */}
    </div>
  )
}
```

### Pattern 3: Recharts bar chart with shadcn ChartContainer

**What:** Client component wraps Recharts with shadcn's ChartContainer for CSS variable theming consistent with the existing Tailwind/shadcn color system.

**When to use:** Response time bar chart (per agent), open conversations bar chart (per squad).

**Example:**
```typescript
// src/components/dashboard/response-time-chart.tsx
// Source: https://ui.shadcn.com/docs/components/chart
'use client'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'

const chartConfig = {
  avgMinutes: { label: 'Tempo médio (min)', color: 'var(--color-primary)' },
}

interface ResponseTimeChartProps {
  data: Array<{ agentName: string; avgMinutes: number }>
}

export function ResponseTimeChart({ data }: ResponseTimeChartProps) {
  return (
    <ChartContainer config={chartConfig} className="min-h-[250px] w-full">
      <BarChart data={data}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="agentName" tickLine={false} axisLine={false} />
        <YAxis unit=" min" tickLine={false} axisLine={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="avgMinutes" fill="var(--color-avgMinutes)" radius={4} />
      </BarChart>
    </ChartContainer>
  )
}
```

### Pattern 4: Postgres RPC for first-response-time calculation

**What:** A Postgres function using CTEs computes first-response time per agent. Called via `supabase.rpc()`. This is required because PostgREST cannot express multi-step aggregations.

**When to use:** DASH-01 and DASH-04.

**SQL logic (Postgres function body):**
```sql
-- Function: first_response_time_stats(p_period text, p_squad_id uuid, p_agent_name text)
-- Returns TABLE(agent_name text, avg_minutes numeric, message_count bigint)
WITH period_start AS (
  SELECT
    CASE p_period
      WHEN 'day'   THEN date_trunc('day', NOW() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
      WHEN 'week'  THEN NOW() - INTERVAL '7 days'
      ELSE              NOW() - INTERVAL '30 days'
    END AS since
),
first_inbound AS (
  SELECT m.conversation_id, MIN(m.created_at) AS first_inbound_at
  FROM messages m
  WHERE m.direction = 'inbound'
    AND m.created_at >= (SELECT since FROM period_start)
  GROUP BY m.conversation_id
),
first_outbound AS (
  SELECT m.conversation_id, m.sender_name, MIN(m.created_at) AS first_outbound_at
  FROM messages m
  WHERE m.direction = 'outbound'
    AND m.sender_name IS NOT NULL
  GROUP BY m.conversation_id, m.sender_name
),
response_times AS (
  SELECT
    fo.sender_name AS agent_name,
    EXTRACT(EPOCH FROM (fo.first_outbound_at - fi.first_inbound_at)) / 60.0 AS response_minutes
  FROM first_outbound fo
  JOIN first_inbound fi ON fo.conversation_id = fi.conversation_id
  JOIN conversations c  ON c.id = fo.conversation_id
  WHERE fo.first_outbound_at > fi.first_inbound_at
    AND (p_squad_id IS NULL OR c.squad_id = p_squad_id)
    AND (p_agent_name IS NULL OR fo.sender_name = p_agent_name)
)
SELECT
  agent_name,
  ROUND(AVG(response_minutes)::numeric, 1) AS avg_minutes,
  COUNT(*) AS message_count
FROM response_times
GROUP BY agent_name
ORDER BY avg_minutes ASC;
```

**TypeScript call:**
```typescript
// Source: Supabase JS client docs
const { data, error } = await supabase.rpc('first_response_time_stats', {
  p_period: period,
  p_squad_id: squad ?? null,
  p_agent_name: agent ?? null,
})
```

### Anti-Patterns to Avoid

- **Using the admin client unnecessarily for dashboard:** `createAdminClient()` bypasses RLS entirely. Use the regular `createClient()` (session-scoped) for queries that should respect the user's visibility — only use admin client if role-scoped queries prove impossible.
- **Fetching raw message rows client-side and computing stats in JS:** The messages table grows large. Compute all aggregations in Postgres.
- **Using `router.push()` instead of `router.replace()` for filters:** `push()` adds a browser history entry for every filter change. Use `replace()` for filter state — the contacts filter uses `push()` but this is a minor issue worth correcting on the dashboard.
- **Recharts outside `'use client'`:** Recharts requires DOM access. Any component importing from `recharts` must have `'use client'` directive.
- **Importing `ChartContainer` before running `npx shadcn@latest add chart`:** The chart component does not exist in the project yet.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Chart rendering | Custom SVG bar/line charts | recharts + shadcn ChartContainer | Responsive sizing, axis formatting, tooltip, accessibility — all handled |
| CSS-variable chart theming | Inline color strings | `var(--color-*)` via ChartContainer config | Consistent with existing shadcn dark/light theme |
| URL state management | useState + useEffect sync to URL | URL searchParams + router.replace() | State survives navigation, shareable links, consistent with contacts filter pattern |
| Agent response time calculation | JS array reduction on message rows | Postgres CTE via RPC | Scales with data volume; avoids sending raw message rows to the Next.js layer |
| Period boundary math | Manual date arithmetic | `date_trunc` + `AT TIME ZONE 'America/Sao_Paulo'` in SQL | Handles BRT day boundary correctly |

**Key insight:** The data is already in the correct shape in Postgres. Phase 8 is a query + display problem, not a computation problem. Write SQL correctly once, then display results.

---

## Common Pitfalls

### Pitfall 1: messages.sender_name is null for some outbound messages

**What goes wrong:** Some messages have `direction = 'outbound'` but `sender_name = null` (e.g., system-generated or VPS-inserted messages without agent attribution). Including these corrupts per-agent metrics.

**Why it happens:** The schema has `sender_name: string | null` — nullable by design (webhook VPS may insert outbound rows with no sender).

**How to avoid:** Always add `WHERE sender_name IS NOT NULL` when computing per-agent metrics. This is reflected in the RPC SQL above.

**Warning signs:** Agent names appear as "null" in the ranking table or average chart.

---

### Pitfall 2: Period filter "day" boundary — UTC vs BRT

**What goes wrong:** `NOW() - INTERVAL '1 day'` in Postgres uses UTC. The business operates in BRT (UTC-3). A "today" filter at midnight BRT is 03:00 UTC, so a simple interval filter shows data from yesterday afternoon as "today."

**Why it happens:** Postgres timestamps are stored as UTC. Simple `INTERVAL` arithmetic doesn't respect timezone day boundaries.

**How to avoid:** Use `date_trunc('day', NOW() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'` for the "day" period start. This was flagged in STATE.md as a Phase 7 concern — same fix applies here.

**Warning signs:** "Hoje" filter shows data from the previous evening.

---

### Pitfall 3: Leader must not see data from squads they don't lead

**What goes wrong:** An aggregate query run server-side with the regular Supabase client returns data scoped by RLS correctly — but if the admin client is used (service_role), a Leader would see all squads.

**Why it happens:** `createAdminClient()` bypasses RLS entirely. If used accidentally in dashboard queries, Leaders see all data.

**How to avoid:** Use `createClient()` (session-scoped, RLS applies) for all dashboard queries. The RLS on `conversations` already scopes data to the user's squads. Only use `createAdminClient()` if a specific query cannot be expressed with session-scoped RLS.

**Warning signs:** Leaders see more squads in charts than they belong to.

---

### Pitfall 4: Recharts React 19 peer dependency conflict

**What goes wrong:** `npm install recharts` may fail or show peer dependency warnings because recharts depends on an older `react-is` version incompatible with React 19.2.4.

**Why it happens:** Recharts 3.x addresses this but the `react-is` peer may still conflict.

**How to avoid:** If a peer conflict appears, add an override in `package.json`:
```json
"overrides": {
  "react-is": "^19.0.0"
}
```
Confirmed by shadcn official docs: "To use recharts with React 19, you will need to override the react-is dependency."

**Warning signs:** `npm install recharts` outputs peer dependency conflict on `react-is`.

---

### Pitfall 5: shadcn chart component does not exist in project yet

**What goes wrong:** Trying to import `@/components/ui/chart` fails — the file doesn't exist until added via the shadcn CLI.

**Why it happens:** shadcn components are copy-pasted into the project on demand, not installed as a package. The existing project has button, dialog, table, etc. but `chart` was never added.

**How to avoid:** Wave 0 of the plan must include `npx shadcn@latest add chart` as the first setup task.

---

## Code Examples

Verified patterns from official sources and project schema:

### Open conversation counts per squad
```typescript
// src/lib/dashboard/queries.ts
// Source: Supabase JS client docs + project schema
export async function getOpenConversationCounts(
  supabase: SupabaseClient,
  filters: { squad?: string }
) {
  let query = supabase
    .from('conversations')
    .select('squad_id, squads!inner(name)')
    .eq('status', 'open')

  if (filters.squad) {
    query = query.eq('squad_id', filters.squad)
  }

  const { data, error } = await query
  if (error) return []

  // Group by squad client-side — result set is small (one row per squad)
  const grouped = new Map<string, { squadName: string; count: number }>()
  for (const row of data ?? []) {
    const squadName = Array.isArray(row.squads) ? row.squads[0]?.name : (row.squads as any)?.name
    const existing = grouped.get(row.squad_id) ?? { squadName: squadName ?? row.squad_id, count: 0 }
    existing.count++
    grouped.set(row.squad_id, existing)
  }
  return Array.from(grouped.values())
}
```

### SLA alert stats (count triggered and resolved in period)
```typescript
// Source: project schema — sla_alerts has triggered_at and resolved_at
export async function getSlaAlertStats(
  supabase: SupabaseClient,
  filters: { squad?: string; period: string }
) {
  const since = getPeriodStart(filters.period)

  // Count triggered in period
  let triggeredQuery = supabase
    .from('sla_alerts')
    .select('id, resolved_at, conversations!inner(squad_id)', { count: 'exact' })
    .gte('triggered_at', since)

  if (filters.squad) {
    triggeredQuery = triggeredQuery.eq('conversations.squad_id', filters.squad)
  }

  const { count: triggered, data } = await triggeredQuery
  const resolved = (data ?? []).filter(r => r.resolved_at !== null).length

  return { triggered: triggered ?? 0, resolved }
}
```

### Period start helper (BRT-aware for 'day')
```typescript
// src/lib/dashboard/queries.ts
export function getPeriodStart(period: string): string {
  const now = new Date()
  if (period === 'day') {
    // Start of today in BRT (UTC-3, no DST)
    const utcMidnightBrt = new Date(now)
    utcMidnightBrt.setUTCHours(3, 0, 0, 0) // 03:00 UTC = 00:00 BRT
    if (now.getUTCHours() < 3) {
      utcMidnightBrt.setUTCDate(utcMidnightBrt.getUTCDate() - 1)
    }
    return utcMidnightBrt.toISOString()
  }
  if (period === 'week') {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  }
  return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
}
```

### shadcn chart component installation
```bash
# Run once during Wave 0 setup
npx shadcn@latest add chart
# Creates: src/components/ui/chart.tsx
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| recharts v2 + `hsl()` CSS vars | recharts v3 — bare CSS vars, no `hsl()` wrapper | recharts 3.0, ~2024 | ChartContainer config uses `var(--color-*)` directly |
| shadcn had no chart component | shadcn `chart` component built on recharts v3 | 2024 | Add via CLI; provides ChartContainer theming layer |
| Recharts `<ResponsiveContainer>` as outermost wrapper | shadcn `<ChartContainer>` replaces it | 2024 | Must set height via `min-h-*` or `aspect-*` Tailwind classes |
| `router.push()` for filter changes | `router.replace()` to avoid history pollution | Next.js 13+ | Filters don't add back-button entries |

**Deprecated/outdated:**
- Recharts v2 `hsl(var(--primary))` color pattern: still works but shadcn ChartContainer's config-based color system is the current standard
- `<ResponsiveContainer>` as top-level recharts wrapper: still valid but ChartContainer provides the same with theming built in

---

## Open Questions

1. **Unanswered conversations — include or exclude from average?**
   - What we know: The CTE approach computes response time only for conversations with at least one outbound reply after the first inbound. Conversations with no reply have no entry.
   - What's unclear: Whether to show "unanswered count" as a separate stat.
   - Recommendation: Exclude from average (standard practice). Optionally add a "sem resposta" stat card if desired — decide during planning.

2. **Postgres RPC function for response time — security definer vs invoker?**
   - What we know: The function will be called with the session-scoped Supabase client (anon key + session). If using `SECURITY INVOKER` (default), RLS applies automatically. If `SECURITY DEFINER`, it runs as the owner (bypasses RLS).
   - What's unclear: Whether cross-squad admin queries require SECURITY DEFINER or whether the session-scoped RLS already handles it correctly for both roles.
   - Recommendation: Use `SECURITY INVOKER` first — test with both admin and leader sessions. Only switch to `SECURITY DEFINER` if admin cannot see cross-squad data.

3. **Agent filter dropdown — source of agent names**
   - What we know: `messages.sender_name` stores agent names. `profiles.full_name` is the canonical source. These should match but may diverge if a user changes their full_name.
   - What's unclear: Whether to populate the agent dropdown from `profiles` (live) or from distinct `sender_name` values in `messages` (historical).
   - Recommendation: Populate from `profiles` joined via `squad_members` for the selected squad — this shows current agents. During planning, clarify if historical agents (who left the squad) should also appear.

---

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Jest 30 + jsdom + @testing-library/react |
| Config file | `jest.config.ts` |
| Quick run command | `npm test -- --testPathPattern=dashboard --passWithNoTests` |
| Full suite command | `npm test` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DASH-01 | `getPeriodStart()` returns correct UTC boundary for 'day', 'week', 'month' | unit | `npm test -- --testPathPattern=queries` | ❌ Wave 0 |
| DASH-01 | ResponseTimeChart renders bars from data array | unit | `npm test -- --testPathPattern=response-time-chart` | ❌ Wave 0 |
| DASH-02 | StatCard renders provided count value | unit | `npm test -- --testPathPattern=stat-card` | ❌ Wave 0 |
| DASH-03 | SLA stats section renders triggered and resolved counts | unit | `npm test -- --testPathPattern=sla-stats` | ❌ Wave 0 |
| DASH-04 | AgentRankingTable renders rows sorted by avg_minutes ascending | unit | `npm test -- --testPathPattern=agent-ranking-table` | ❌ Wave 0 |
| DASH-05 | DashboardFilters calls router.replace with correct params on change | unit | `npm test -- --testPathPattern=dashboard-filters` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `npm test -- --testPathPattern=dashboard --passWithNoTests`
- **Per wave merge:** `npm test`
- **Phase gate:** Full suite green before `/gsd:verify-work`

### Wave 0 Gaps
- [ ] Install recharts: `npm install recharts`
- [ ] Add shadcn chart: `npx shadcn@latest add chart` — creates `src/components/ui/chart.tsx`
- [ ] `src/__tests__/dashboard/queries.test.ts` — covers DASH-01 period boundary logic (`getPeriodStart`)
- [ ] `src/__tests__/dashboard/dashboard-filters.test.tsx` — covers DASH-05 router.replace behavior
- [ ] `src/__tests__/dashboard/response-time-chart.test.tsx` — covers DASH-01 chart render
- [ ] `src/__tests__/dashboard/agent-ranking-table.test.tsx` — covers DASH-04 table row render
- [ ] `src/__tests__/dashboard/stat-card.test.tsx` — covers DASH-02 count display

---

## Sources

### Primary (HIGH confidence)
- `src/types/database.ts` (project) — full schema: messages, conversations, sla_alerts, squad_members, profiles
- `src/components/contacts/contact-filter.tsx` (project) — URL filter pattern with router.push()
- `src/app/(leader)/contacts/page.tsx` (project) — server component + searchParams + role-scoped data pattern
- `src/lib/supabase/admin.ts` (project) — createAdminClient() exists for service_role bypass
- `src/app/(leader)/layout.tsx` (project) — admin|leader route guard pattern
- [shadcn chart docs](https://ui.shadcn.com/docs/components/chart) — ChartContainer API, recharts v3 integration, React 19 react-is override
- `npm view recharts version` — 3.8.1 verified 2026-03-26

### Secondary (MEDIUM confidence)
- [recharts npm page](https://www.npmjs.com/package/recharts) — version history, 3.8.1 current
- [Next.js useSearchParams docs](https://nextjs.org/docs/app/api-reference/functions/use-search-params) — URL param management
- [nuqs docs](https://nuqs.dev) — useQueryState pattern (researched, not recommended — adds unnecessary dependency)
- [Medium: Average response time with Postgres CTEs](https://medium.com/@chamini2/average-response-time-with-postgres-window-functions-and-ctes-a19adb7ed4f7) — CTE approach for message response time

### Tertiary (LOW confidence)
- STATE.md Phase 7 concern: "Confirm America/Sao_Paulo IANA identifier returns fixed UTC-3 (no DST) with date-fns-tz" — applies to dashboard period filter; assumed UTC-3 fixed (-3h) for BRT but should be confirmed when Phase 7 is implemented

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — recharts + shadcn chart confirmed from official docs; versions confirmed via npm registry on 2026-03-26
- Architecture: HIGH — directly modeled on existing project patterns (contacts page, contact-filter, leader layout guard)
- SQL/RPC patterns: MEDIUM — CTE logic is sound PostgreSQL; exact RPC parameter shape must be validated against live Supabase project during implementation
- Pitfalls: HIGH — derived from actual schema inspection (sender_name nullable), project decisions log (BRT timezone concern), and shadcn official docs (React 19 react-is override)

**Research date:** 2026-03-26
**Valid until:** 2026-04-25 (recharts 3.x and shadcn chart are stable; Next.js 16 App Router patterns are stable)
