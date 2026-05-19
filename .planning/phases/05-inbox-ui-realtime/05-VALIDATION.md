---
phase: 5
slug: inbox-ui-realtime
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 5 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest + React Testing Library + jsdom |
| **Config file** | vitest.config.ts (Wave 0 creates) |
| **Quick run command** | `npx vitest run src/components/inbox/ src/lib/inbox/` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~10 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run src/components/inbox/ src/lib/inbox/`
- **After every plan wave:** Run `npx vitest run`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 10 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 5-01-01 | 01 | 1 | INBX-03, INBX-06 | sql | `grep -c "unread_count" supabase/migrations/*unread*` | ❌ W0 | ⬜ pending |
| 5-01-02 | 01 | 1 | INBX-06 | sql | `grep -c "body_tsv" supabase/migrations/*fts*` | ❌ W0 | ⬜ pending |
| 5-02-01 | 02 | 2 | CONV-05, INBX-02 | unit | `npx vitest run src/lib/inbox/queries.test.ts` | ❌ W0 | ⬜ pending |
| 5-02-02 | 02 | 2 | INBX-04 | unit | `npx vitest run src/components/inbox/hooks/useConversationRealtime.test.ts` | ❌ W0 | ⬜ pending |
| 5-03-01 | 03 | 3 | INBX-03 | unit | `npx vitest run src/components/inbox/ConversationItem.test.tsx` | ❌ W0 | ⬜ pending |
| 5-03-02 | 03 | 3 | INBX-01 | smoke | `npx vitest run src/components/inbox/InboxLayout.test.tsx` | ❌ W0 | ⬜ pending |
| 5-04-01 | 04 | 3 | INBX-05 | unit | `npx vitest run src/lib/inbox/queries.test.ts` | ❌ W0 | ⬜ pending |
| 5-05-01 | 05 | 4 | ALL | manual | Human checkpoint — browser verification | N/A | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `vitest.config.ts` — test framework configuration
- [ ] `package.json` test script: `"test": "vitest run"`
- [ ] `npm install -D vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/jest-dom`
- [ ] `src/lib/inbox/queries.test.ts` — stubs for CONV-02 through CONV-05, INBX-02, INBX-05, INBX-06
- [ ] `src/components/inbox/ConversationItem.test.tsx` — stubs for INBX-03
- [ ] `src/components/inbox/InboxLayout.test.tsx` — stubs for INBX-01
- [ ] `src/components/inbox/hooks/useConversationRealtime.test.ts` — stubs for INBX-04

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| RLS enforcement at network level | CONV-02 | Requires real Supabase session with different users | Login as agent, inspect network — no other squad data |
| Realtime < 2s latency | INBX-04 | Requires live VPS + Supabase Broadcast | Send message via Z-API, measure time to inbox update |
| Reverse scroll UX | INBX-05 | Visual behavior — no scroll jump | Open long conversation, scroll up, verify no jump |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 10s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
