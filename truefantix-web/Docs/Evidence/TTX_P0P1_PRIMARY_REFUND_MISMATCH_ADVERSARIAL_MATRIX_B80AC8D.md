# Primary refund mismatch adversarial matrix

## Scope and boundary

- Reviewed safeguard commit: `b80ac8d9540e20a6e23111b7c1a40fcc12da8da8`.
- Branch: `fix/staging-console-qa-issues`.
- Method: read-only review of existing code and offline focused tests.
- No Preview configuration, production/live data, payment-provider call, credential access, deployment, transaction, or access-gate action was performed.

## Evidence matrix

| ID | Adversarial case | Existing control/evidence | Offline verification | Result |
| --- | --- | --- | --- | --- |
| TTX-RM-001 | Provider refund amount differs from recorded requested amount. | `src/lib/primary/refund-reconciliation.ts` rejects unequal `providerAmount` and `requestedAmountMinor` with `REFUND_PROVIDER_MISMATCH`. | `primary-refund-reconciliation.test.ts` case `amount`. | PASS |
| TTX-RM-002 | Provider refund currency differs from the recorded currency or differs only by case. | The guard compares `providerCurrency.toUpperCase()` against the recorded currency. | `primary-refund-reconciliation.test.ts` accepts `cad` for `CAD` and rejects `usd`. | PASS |
| TTX-RM-003 | Provider refund has a different or missing payment intent. | `primaryRefundPaymentIntentId` normalizes string/object evidence; the guard requires it to equal `refund.payment.providerIntentId` and rejects a missing expected ID. | `primary-refund-reconciliation.test.ts` cases `payment intent` and `missing expected payment intent`; boundary test confirms the reconciliation call uses the stored payment relation. | PASS |
| TTX-RM-004 | Duplicate/replayed provider event attempts to create new reconciliation evidence or repeat effects. | `src/lib/primary/staging-real-refund.ts` records provider events using `upsert({ where: { providerEventId } })`; successful reconciliation locks the order and returns if the refund is already `SUCCEEDED`. Refund creation also uses a deterministic request key and provider idempotency key. | Source review only in this offline checkpoint. Database-backed replay/persistence suite is not run. | NOT_RUN / HOLD |

## Focused test output

```text
Command:
npm test -- --runInBand src/__tests__/primary-refund-reconciliation.test.ts src/__tests__/primary-real-ticket-refund-boundaries.test.ts

PASS src/__tests__/primary-real-ticket-refund-boundaries.test.ts
PASS src/__tests__/primary-refund-reconciliation.test.ts
Test Suites: 2 passed, 2 total
Tests:       8 passed, 8 total
Snapshots:   0 total
```

Companion offline checks:

```text
npm run typecheck  PASS
git diff --check   PASS
```

## STOP / NOT_RUN

`src/__tests__/primary-refund-persistence.integration.test.ts` is not run for this artifact because it requires an isolated database-backed integration environment. Do not infer live-payment or provider verification from this matrix. Before staging QA acceptance of duplicate/replay behavior, run that suite only in the approved isolated environment and retain its output with the reviewed commit.
