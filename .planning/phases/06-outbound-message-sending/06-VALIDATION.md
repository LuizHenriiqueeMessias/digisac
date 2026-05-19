---
phase: 6
slug: outbound-message-sending
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 6 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest |
| **Config file** | vitest.config.ts (Wave 0 installs if missing) |
| **Quick run command** | `npx vitest run --reporter=dot` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~10 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run --reporter=dot`
- **After every plan wave:** Run `npx vitest run`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 15 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 06-01-01 | 01 | 1 | WAPI-02 | unit | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ W0 | ⬜ pending |
| 06-01-02 | 01 | 1 | WAPI-03 | unit | `vitest run src/app/api/conversations/[id]/messages/route.test.ts` | ❌ W0 | ⬜ pending |
| 06-02-01 | 02 | 1 | WAPI-02 | unit | `vitest run vps/src/services/messageStatus.test.ts` | ❌ W0 | ⬜ pending |
| 06-03-01 | 03 | 2 | WAPI-02 | manual | Browser: send message, verify in WhatsApp | N/A | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `vitest` + `@vitejs/plugin-react` — install if not present
- [ ] `vitest.config.ts` — create if not present
- [ ] `src/app/api/conversations/[id]/messages/route.test.ts` — stubs for WAPI-02, WAPI-03
- [ ] `vps/src/services/messageStatus.test.ts` — stubs for status mapping

*If none: "Existing infrastructure covers all phase requirements."*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Message appears in WhatsApp with agent name prefix | WAPI-03 | Requires live Z-API + WhatsApp | Send message from inbox, check WhatsApp conversation |
| Delivery ticks update in real-time | WAPI-02 | Requires live Z-API status webhook | Send message, watch thread for sent→delivered→read |
| Non-member agent gets 403 | WAPI-02 | RLS + Route Handler integration | Log in as non-member, attempt send |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 15s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
