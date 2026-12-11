# Primary untracked evidence acceptance and gate matrix

## Context

- Branch: `fix/staging-console-qa-issues`.
- HEAD observed: `1b2ad269f8b3dcf6a9e6ca57a037ce7704ce173f`.
- Status observed: 14 commits ahead of `origin/staging`; the two source paths below remain untracked.
- The committed provenance inventory `TTX_P0P1_PRIMARY_UNTRACKED_SOURCE_PROVENANCE_GATE_INVENTORY_FC43492.md` reports the same source hashes observed here.
- This is a read-only acceptance record. Neither source artifact was modified, staged, moved, or removed.

## Acceptance matrix

| Source artifact | Observed SHA-256 | Provenance acceptance | Scope freshness | Acceptance outcome | Required gate |
| --- | --- | --- | --- | --- | --- |
| `Docs/Evidence/TTX_P0P1_PRIMARY_BUYER_SUPPORT_LIFECYCLE_COMMIT_F2A8B78_REVIEW.md` | `2af89996054d755d4f6d63cadae516ac491b8ff35c03da4b3deb691918d210bf` | Fails committed-evidence acceptance: local `??`, no index entry, no reachable commit, and no ignore rule, as documented by the provenance inventory. | Reviews the bounded `f2a8b78` buyer-support slice only. | **HOLD** | **STOP** release/staging acceptance. An authorized owner must choose retention/provenance treatment and current-head evidence must cover subsequent changes. |
| `Docs/Evidence/TTX_P0P1_PRIMARY_RELEASE_READINESS_F2A8B78_CHECKPOINT.md` | `60536ad8cb47ab1af13e261036c0654619b5d5a6e7c247010c965ef63bb7069e` | Fails committed-evidence acceptance for the same untracked provenance condition. | Its branch/HEAD/ahead-count and six-test result are historical `f2a8b78` observations, not current branch evidence. | **HOLD** | **STOP** release/staging acceptance. It cannot supersede current P0/P1 holds or operational approval gates. |

## Cross-cutting HOLD / STOP / NOT_RUN gates

1. **HOLD / STOP:** Current-head acceptance remains blocked by the resolved-cancellation QR/scanner policy alignment decision.
2. **HOLD / STOP:** Historical artifacts are not a substitute for independently reviewed current-head evidence.
3. **NOT_RUN:** Database-backed refund duplicate/replay persistence verification has not run in the approved isolated database environment.
4. **NOT_RUN:** Staging QA, Preview approval/configuration, deployment, production/live data, payment-provider interaction, credential handling, and access-gate activity are prohibited by this artifact.

## Focused non-network verification output

```text
npm test -- --runInBand src/__tests__/primary-buyer-support-lifecycle.test.ts src/__tests__/primary-buyer-event-exception.test.ts src/__tests__/primary-refund-reconciliation.test.ts
PASS src/__tests__/primary-buyer-event-exception.test.ts
PASS src/__tests__/primary-buyer-support-lifecycle.test.ts
PASS src/__tests__/primary-refund-reconciliation.test.ts
Test Suites: 3 passed, 3 total
Tests:       17 passed, 17 total

npm run typecheck
PASS (exit 0)

git diff --check HEAD^ HEAD
PASS (no output)
```

Both source artifacts passed read-only whitespace and final-newline checks. Those hygiene checks do not alter the HOLD/STOP outcomes.
