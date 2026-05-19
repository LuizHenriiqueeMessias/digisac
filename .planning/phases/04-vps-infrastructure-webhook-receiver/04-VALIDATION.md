---
phase: 4
slug: vps-infrastructure-webhook-receiver
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-26
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Manual smoke + integration (greenfield VPS — no test framework yet) |
| **Config file** | none — Wave 0 installs |
| **Quick run command** | `tsx src/index.ts` (server starts without error) |
| **Full suite command** | Manual end-to-end: send test webhook → verify DB row |
| **Estimated runtime** | ~10 seconds (manual curl + DB query) |

---

## Sampling Rate

- **After every task commit:** Run `tsx src/index.ts` (server starts without crashing)
- **After every plan wave:** Manual end-to-end webhook test (curl + DB query)
- **Before `/gsd:verify-work`:** All 5 success criteria verified manually
- **Max feedback latency:** 10 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|-----------|-------------------|-------------|--------|
| 04-01-01 | 01 | 1 | WAPI-01 | smoke | `tsx src/index.ts` (server starts) | ❌ W0 | ⬜ pending |
| 04-01-02 | 01 | 1 | WAPI-01 | smoke | `curl -X POST http://localhost:3001/webhook/message -H 'Client-Token: test'` → 200 | ❌ W0 | ⬜ pending |
| 04-02-01 | 02 | 1 | WAPI-01 | integration | Send webhook → `SELECT count(*) FROM messages WHERE external_id = 'TEST_ID'` → 1 | ❌ W0 | ⬜ pending |
| 04-02-02 | 02 | 1 | WAPI-01 | integration | Send same payload twice → count still 1 (idempotency) | ❌ W0 | ⬜ pending |
| 04-02-03 | 02 | 1 | WAPI-04 | integration | Webhook from known phone → message links to existing contact's conversation | ❌ W0 | ⬜ pending |
| 04-02-04 | 02 | 1 | WAPI-05 | integration | Webhook from unknown phone → new contact + new conversation created | ❌ W0 | ⬜ pending |
| 04-03-01 | 03 | 2 | SC-5 | smoke | `SELECT * FROM system_health WHERE service = 'zapi' LIMIT 1` → row exists | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `vps/` directory — `npm init` + TypeScript setup
- [ ] `vps/tsconfig.json` — TypeScript config
- [ ] `vps/.env.example` — document required env variables
- [ ] `vps/ecosystem.config.js` — PM2 configuration
- [ ] Nginx config + Let's Encrypt on VPS — manual server setup

*Greenfield VPS project — all infrastructure must be created.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Webhook responds HTTP 200 in < 500ms | WAPI-01 | Requires running VPS + network | `curl -w '%{time_total}' -X POST https://VPS_URL/webhook/message` |
| Duplicate webhook = 1 DB row | WAPI-01 | Requires live Supabase + Z-API payload | Send same messageId twice, query messages table |
| Known contact matched by phone | WAPI-04 | Requires seeded contact in DB | Insert test contact, send webhook with matching phone |
| Unknown phone auto-creates contact | WAPI-05 | Requires live DB + no matching contact | Send webhook with unseen phone, verify new rows |
| Health-check cron writes status | SC-5 | Requires running cron + Z-API instance | Wait 5 min, query system_health table |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 10s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
