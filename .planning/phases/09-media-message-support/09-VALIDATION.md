---
phase: 9
slug: media-message-support
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 9 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest ^4.1.2 (both root and vps) |
| **Config file** | vitest.config.ts (root) / inline in vps |
| **Quick run command** | `cd vps && npx vitest run src/services/mediaUpload.test.ts` |
| **Full suite command** | `npx vitest run && cd vps && npx vitest run` |
| **Estimated runtime** | ~15 seconds |

---

## Sampling Rate

- **After every task commit:** Run `cd vps && npx vitest run src/services/mediaUpload.test.ts`
- **After every plan wave:** Run `npx vitest run && cd vps && npx vitest run`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 15 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 09-01-01 | 01 | 1 | MEDIA-01 | migration | `mcp__supabase__execute_sql` | ✅ | ⬜ pending |
| 09-01-02 | 01 | 1 | MEDIA-01 | migration | `mcp__supabase__execute_sql` | ✅ | ⬜ pending |
| 09-02-01 | 02 | 1 | MEDIA-01 | unit | `cd vps && npx vitest run src/services/mediaUpload.test.ts` | ❌ W0 | ⬜ pending |
| 09-02-02 | 02 | 1 | MEDIA-01,02,03 | unit | `cd vps && npx vitest run src/services/message.test.ts` | ❌ W0 | ⬜ pending |
| 09-03-01 | 03 | 2 | MEDIA-01,02,03 | unit | `npx vitest run src/components/inbox/MessageBubble.test.tsx` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `vps/src/services/mediaUpload.test.ts` — covers upload helper for all 4 media types
- [ ] `src/components/inbox/MessageBubble.test.tsx` — covers all 5 render branches (image/audio/video/document/text)
- [ ] `vps/src/services/message.test.ts` — extend existing processInboundMessage tests for media payload paths

*Test stubs created in Wave 0 of each plan.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Image lightbox opens full-size on click | MEDIA-01 | Requires browser interaction | Send image via WhatsApp → verify thumbnail renders → click → verify full-size opens in dialog |
| Audio plays in browser | MEDIA-03 | Requires browser audio | Send voice note via WhatsApp → verify `<audio>` player renders → click play → verify audio plays |
| Video plays in browser | MEDIA-03 | Requires browser video | Send video via WhatsApp → verify `<video>` player renders → click play → verify video plays |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 15s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
