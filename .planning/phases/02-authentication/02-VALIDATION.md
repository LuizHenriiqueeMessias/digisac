---
phase: 2
slug: authentication
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | jest 29.x (via next/jest) |
| **Config file** | `jest.config.ts` — Wave 0 creates |
| **Quick run command** | `npx jest --testPathPattern=auth --passWithNoTests` |
| **Full suite command** | `npx jest --passWithNoTests` |
| **Estimated runtime** | ~5 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx jest --testPathPattern=middleware --passWithNoTests`
- **After every plan wave:** Run `npx jest --passWithNoTests`
- **Before `/gsd:verify-work`:** Full suite must be green + manual smoke test checklist
- **Max feedback latency:** 5 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 02-01-01 | 01 | 1 | AUTH-01 | integration (manual) | Manual: create user via admin UI, verify in Supabase Dashboard | ❌ W0 | ⬜ pending |
| 02-01-02 | 01 | 1 | AUTH-02 | smoke (manual) | Manual: open /login, enter credentials, confirm redirect | ❌ W0 | ⬜ pending |
| 02-01-03 | 01 | 1 | AUTH-03 | smoke (manual) | Manual: log in, refresh browser tab, confirm still logged in | ❌ W0 | ⬜ pending |
| 02-01-04 | 01 | 1 | AUTH-04 | unit | `npx jest tests/middleware.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `jest` + `@types/jest` + `ts-jest` — install as devDependencies
- [ ] `jest.config.ts` — configure for Next.js (use `next/jest`)
- [ ] `tests/middleware.test.ts` — unit tests for updateSession RBAC route-matching logic using mocked getClaims() responses

*Note: AUTH-01 through AUTH-03 depend on live Supabase and browser cookies. For v1 they are manual smoke tests at the phase gate.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Admin creates user via UI | AUTH-01 | Requires live Supabase admin API + service_role key | 1. Log in as Admin 2. Navigate to user management 3. Create user with email/password 4. Verify profile row in Supabase Dashboard |
| Login with email/password | AUTH-02 | Requires live Supabase Auth + browser cookies | 1. Navigate to /login 2. Enter valid credentials 3. Confirm redirect to dashboard |
| Session persists on refresh | AUTH-03 | Requires browser cookie persistence | 1. Log in 2. Refresh page 3. Confirm still authenticated |
| Role-based route blocking | AUTH-04 | Partially automatable via middleware unit test | 1. Log in as Agent 2. Navigate to /admin 3. Confirm redirect to unauthorized page |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 5s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
