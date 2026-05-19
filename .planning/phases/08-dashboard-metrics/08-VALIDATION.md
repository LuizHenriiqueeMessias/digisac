---
phase: 8
slug: dashboard-metrics
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 8 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest |
| **Config file** | vitest.config.ts or "none — Wave 0 installs" |
| **Quick run command** | `npx vitest run --reporter=verbose` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~15 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run --reporter=verbose`
- **After every plan wave:** Run `npx vitest run`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 15 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 8-01-01 | 01 | 1 | DASH-01 | integration | `npx vitest run` | ❌ W0 | ⬜ pending |
| 8-01-02 | 01 | 1 | DASH-02 | integration | `npx vitest run` | ❌ W0 | ⬜ pending |
| 8-02-01 | 02 | 1 | DASH-03 | integration | `npx vitest run` | ❌ W0 | ⬜ pending |
| 8-02-02 | 02 | 1 | DASH-04 | integration | `npx vitest run` | ❌ W0 | ⬜ pending |
| 8-03-01 | 03 | 2 | DASH-05 | e2e | `npx vitest run` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Test framework setup if not already configured
- [ ] Shared fixtures for Supabase RPC mocking
- [ ] Stubs for DASH-01 through DASH-05

*If none: "Existing infrastructure covers all phase requirements."*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Filter UI updates without page reload | DASH-05 | Browser interaction required | Apply squad/agent/date filters, verify URL updates and data refreshes without full reload |
| Chart rendering with real data | DASH-01, DASH-03 | Visual verification | Check charts render correctly with sample metric data |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 15s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
