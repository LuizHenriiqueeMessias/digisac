---
phase: 3
slug: squad-contact-management
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | None detected — greenfield project; Wave 0 must verify TypeScript config |
| **Config file** | `tsconfig.json` — verify `"strict": true` |
| **Quick run command** | `npx tsc --noEmit` |
| **Full suite command** | `npx tsc --noEmit` + manual smoke test checklist |
| **Estimated runtime** | ~10 seconds (tsc) + manual verification |

---

## Sampling Rate

- **After every task commit:** Run `npx tsc --noEmit`
- **After every plan wave:** Run `npx tsc --noEmit` + manual smoke test per success criterion
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 10 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 03-01-01 | 01 | 1 | SQUD-01 | smoke | Manual: create squad as admin | ❌ W0 | ⬜ pending |
| 03-01-02 | 01 | 1 | SQUD-02 | smoke | Manual: add/remove squad members | ❌ W0 | ⬜ pending |
| 03-01-03 | 01 | 1 | SQUD-03 | smoke | Manual: assign squad leader | ❌ W0 | ⬜ pending |
| 03-01-04 | 01 | 1 | SQUD-04 | integration | Manual: leader sees only own squad | ❌ W0 | ⬜ pending |
| 03-02-01 | 02 | 1 | CONT-01 | smoke | Manual: create contact with name+phone | ❌ W0 | ⬜ pending |
| 03-02-02 | 02 | 1 | CONT-02 | smoke | Manual: edit/delete contact | ❌ W0 | ⬜ pending |
| 03-02-03 | 02 | 1 | CONT-03 | smoke | Manual: assign contact to squad | ❌ W0 | ⬜ pending |
| 03-02-04 | 02 | 1 | CONT-04 | smoke | `npx tsc --noEmit` + manual filter | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `src/lib/supabase/server.ts` — verify Phase 2 created it; create stub if not
- [ ] `src/lib/supabase/client.ts` — verify Phase 2 created it; create stub if not
- [ ] `src/types/database.ts` — must exist from Phase 1; run `npm run db:types` if missing
- [ ] `tsconfig.json` — verify `"strict": true`
- [ ] `src/app/(admin)/` route group directory
- [ ] `src/app/(leader)/` route group directory
- [ ] New migration: `supabase/migrations/YYYYMMDDXXXXXX_phase3_rls_write_policies.sql`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Admin CRUD squads | SQUD-01 | Requires auth session with admin JWT | Log in as admin, create/edit/delete squad, verify list updates |
| Admin add/remove members | SQUD-02 | Requires auth session + squad context | Log in as admin, add user to squad, remove user, verify member list |
| Assign squad leader | SQUD-03 | Requires auth session + role change | Log in as admin, set member as leader, verify badge/role updates |
| Leader squad isolation | SQUD-04 | Requires two auth sessions (leader + other) | Log in as leader, verify only own squad members visible |
| Create contact | CONT-01 | Requires auth session + Supabase write | Log in as leader/admin, create contact, verify in list |
| Edit/delete contact | CONT-02 | Requires auth session + Supabase write | Edit contact name, delete contact, verify changes |
| Default squad assignment | CONT-03 | Requires squad context | Create contact with squad selected, verify default_squad_id |
| Squad filter | CONT-04 | Requires populated data + URL params | Select squad filter, verify list shows only matching contacts |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 10s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
