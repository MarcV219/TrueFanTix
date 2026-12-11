# Primary cancellation credential-suppression review

## Scope

- Reviewed implementation commit: `4e47b6a7ec5c6a348304f54e21b976f8bfbe2ef7` (`Hide primary QR credentials during cancellations`).
- Branch at review: `fix/staging-console-qa-issues`.
- Review type: offline, source-level adversarial regression only.
- Excluded: Preview configuration, live data, payment-provider calls, credentials, deployment, production, and admission-gate interaction.

## Adversarial condition and result

For a buyer order with a modeled cancellation status of `ACTIVE`, `REFUNDING`, or `RECONCILIATION_REQUIRED`, a signed admission credential must not be reconstructed or rendered as a QR code.

The regression asserts all of the following:

1. Each unresolved cancellation projection sets `blocksAdmission: true`.
2. The order page derives the event exception before constructing the ticket projection.
3. The ticket projection returns `qr: null` when `blocksAdmission` is true, before the only `admission.reconstructToken(ticket.credential)` call.
4. The ticket card requires `!admissionBlocked` before it can render a QR and labels the state `ADMISSION TEMPORARILY UNAVAILABLE`, not `TICKET REVOKED`.

Result: PASS. No mutation or external action is present in this review test.

## Saved test output

Command:

```text
npm test -- --runInBand src/__tests__/primary-buyer-event-exception.test.ts
```

Output summary, run against the reviewed implementation with this adversarial regression:

```text
PASS src/__tests__/primary-buyer-event-exception.test.ts
Test Suites: 1 passed, 1 total
Tests:       9 passed, 9 total
Snapshots:   0 total
```

Companion offline checks:

```text
npm run typecheck                         PASS
npx eslint src/__tests__/primary-buyer-event-exception.test.ts  PASS
git diff --check                          PASS
```

## Review boundary

This confirms only the currently modeled cancellation states. Postponement and reschedule remain unsupported by the Primary domain and are intentionally not inferred as cancellation behavior.
