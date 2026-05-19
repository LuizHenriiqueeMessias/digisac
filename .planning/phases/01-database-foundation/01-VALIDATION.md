---
phase: 1
slug: database-foundation
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-25
---

# Phase 1 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Supabase MCP tools (execute_sql) |
| **Config file** | supabase/migrations/ |
| **Quick run command** | `mcp__supabase__execute_sql: SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'` |
| **Full suite command** | `mcp__supabase__list_tables` + RLS policy verification queries |
| **Estimated runtime** | ~5 seconds |

---

## Sampling Rate

- **After every task commit:** Run table existence check via Supabase MCP
- **After every plan wave:** Run full RLS verification queries
- **Before `/gsd:verify-work`:** All tables, RLS policies, indexes, and types verified
- **Max feedback latency:** 5 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 1-01-01 | 01 | 1 | CONV-01 | sql | `SELECT count(*) FROM information_schema.tables WHERE table_schema='public'` | N/A | ⬜ pending |
| 1-01-02 | 01 | 1 | CONV-06 | sql | `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='public'` | N/A | ⬜ pending |
| 1-01-03 | 01 | 1 | CONV-01 | sql | `SELECT indexname FROM pg_indexes WHERE schemaname='public'` | N/A | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Supabase project connected and accessible via MCP tools
- [ ] Migration files directory exists at `supabase/migrations/`

*If none: "Existing infrastructure covers all phase requirements."*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| RLS cross-squad isolation | CONV-06 | Requires two different user sessions | Create two test users in different squads, verify one cannot see the other's data |

---

## Validation Sign-Off

- [ ] All tasks have automated verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 5s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
