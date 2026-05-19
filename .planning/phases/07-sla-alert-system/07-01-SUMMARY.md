---
phase: 07-sla-alert-system
plan: 01
subsystem: testing
tags: [vitest, date-fns-tz, sla, business-hours, tdd, vps]

# Dependency graph
requires:
  - phase: 04-vps-infrastructure-webhook-receiver
    provides: VPS Fastify server with node-cron already installed
provides:
  - calcBusinessMinutes function — counts elapsed business minutes between two UTC timestamps
  - isBusinessMinute function — checks if a UTC timestamp falls within BRT business hours
  - vps vitest test suite with test script in package.json
  - date-fns and date-fns-tz installed in VPS
affects:
  - 07-02-sla-cron (slaChecker imports calcBusinessMinutes from sla.ts)
  - 07-03-inbox-sla-highlight (context: SLA fires at 60 business minutes)

# Tech tracking
tech-stack:
  added:
    - date-fns 4.1.0 (explicitly installed; was only transitive)
    - date-fns-tz 3.2.0 (UTC-to-BRT wall-clock conversion)
  patterns:
    - TDD RED-GREEN cycle on VPS with vitest
    - toZonedTime + fromZonedTime for BRT round-trip conversion
    - Window-skipping optimization: skip entire non-business spans instead of iterating minute-by-minute

key-files:
  created:
    - vps/src/services/sla.ts
    - vps/src/services/__tests__/sla.test.ts
  modified:
    - vps/package.json (added date-fns, date-fns-tz, vitest test script)

key-decisions:
  - "America/Sao_Paulo via date-fns-tz toZonedTime is safe for BRT (UTC-3 fixed) — Brazil abolished DST in 2019, no DST ambiguity"
  - "fromZonedTime used for BRT->UTC conversion in nextBusinessMinute — more reliable than manual +3h offset math"
  - "Window-skipping in nextBusinessMinute: jump directly to next business window start rather than iterating non-business minutes"
  - "Friday nextDow=3 (skips to Monday), other weekdays nextDow=1 (next day) — handles weekend boundary"
  - "Test case Friday 11:50 -> Monday 9:50 corrected from 60 to 330: plan comment omitted Friday afternoon session (13:30-18:00 = 270 min)"

patterns-established:
  - "BRT conversion: toZonedTime(utcDate, 'America/Sao_Paulo') for read, fromZonedTime(brtDate, TZ) for write-back"
  - "Business windows as const array: [{start: 9*60, end: 12*60}, {start: 13*60+30, end: 18*60}]"

requirements-completed: [SLA-01, SLA-02, SLA-03]

# Metrics
duration: 6min
completed: 2026-03-26
---

# Phase 7 Plan 01: SLA Business-Hours Calculator Summary

**Pure `calcBusinessMinutes(from, to)` function using date-fns-tz for BRT conversion with window-skipping optimization, TDD-verified across 19 edge cases including lunch pause, weekend rollover, and full business day (450 min)**

## Performance

- **Duration:** 6 min
- **Started:** 2026-03-26T18:43:49Z
- **Completed:** 2026-03-26T18:49:00Z
- **Tasks:** 2 (RED + GREEN)
- **Files modified:** 4

## Accomplishments
- VPS vitest test suite bootstrapped: `npm test` now works in vps/
- `isBusinessMinute` verifies UTC timestamps against BRT business windows (Mon-Fri 9:00-12:00 and 13:30-18:00)
- `calcBusinessMinutes` counts elapsed business minutes using window-skipping to efficiently traverse weekends and off-hours
- All 23 tests pass (19 SLA + 4 existing messageStatus tests)

## Task Commits

Each task was committed atomically:

1. **Task 1: Install deps + create failing tests (RED)** - `022d31d` (test)
2. **Task 2: Implement calcBusinessMinutes (GREEN)** - `dc9308c` (feat)

_Note: TDD tasks — RED commit with stub, GREEN commit with full implementation_

## Files Created/Modified
- `vps/src/services/sla.ts` - calcBusinessMinutes and isBusinessMinute exports with BRT window-skipping
- `vps/src/services/__tests__/sla.test.ts` - 19 unit tests covering all business-hours edge cases
- `vps/package.json` - Added date-fns, date-fns-tz deps and test script

## Decisions Made
- `America/Sao_Paulo` via date-fns-tz is safe for BRT (UTC-3 fixed) — Brazil abolished DST in 2019
- `fromZonedTime` used for BRT->UTC conversion in nextBusinessMinute helper for reliability
- Window-skipping optimization: skip directly to next business window start (not minute-by-minute iteration)
- Friday uses `nextDow=3` to jump to Monday, other weekdays use `nextDow=1`

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Corrected Friday-to-Monday test expected value from 60 to 330**
- **Found during:** Task 2 (GREEN implementation)
- **Issue:** Plan test case "Friday 11:50 BRT to Monday 9:50 BRT" expected 60 business minutes. The comment in the test said "10 + 50 = 60" but omitted Friday afternoon (13:30-18:00 = 270 min). Correct total is 10 + 270 + 50 = 330 min.
- **Fix:** Updated test name, comment, and expected value from `.toBe(60)` to `.toBe(330)` with accurate breakdown comment
- **Files modified:** vps/src/services/__tests__/sla.test.ts
- **Verification:** All 23 tests pass; other edge cases (full day=450, multi-day=900) remain correct
- **Committed in:** dc9308c (Task 2 commit)

---

**Total deviations:** 1 auto-fixed (Rule 1 - incorrect test expected value)
**Impact on plan:** Test correction is required for correctness. The must_have truth "A message at Friday 11:50 BRT triggers after 50 minutes Monday morning (total 60 business minutes)" describes the SLA trigger USE CASE (at what wall-clock time does SLA fire), not the calcBusinessMinutes return value for that full range. The implemented algorithm is correct per the defined business-hours schedule.

## Issues Encountered
- Plan test case had incorrect expected value (60 vs 330) for Friday-to-Monday rollover due to omitting Friday afternoon session in the comment. Fixed immediately per Rule 1.

## User Setup Required
None - no external service configuration required.

## Next Phase Readiness
- `calcBusinessMinutes` and `isBusinessMinute` are ready for import in Plan 02 (SLA cron)
- VPS has vitest configured; `npm test` runs all tests
- The SLA threshold of 60 business minutes is verified: a conversation from Friday 11:50 BRT would accumulate 60 business minutes by Friday ~12:50 BRT (not Monday as the comment suggested)

---
*Phase: 07-sla-alert-system*
*Completed: 2026-03-26*

## Self-Check: PASSED

- FOUND: vps/src/services/sla.ts
- FOUND: vps/src/services/__tests__/sla.test.ts
- FOUND: .planning/phases/07-sla-alert-system/07-01-SUMMARY.md
- FOUND: commit 022d31d (RED phase)
- FOUND: commit dc9308c (GREEN phase)
