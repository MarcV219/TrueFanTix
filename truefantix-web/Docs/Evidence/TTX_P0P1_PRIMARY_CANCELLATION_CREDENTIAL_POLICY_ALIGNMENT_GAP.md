# Primary cancellation credential policy-alignment gap

## Review record

- Branch: `fix/staging-console-qa-issues`.
- Reviewed implementation commit: `4e47b6a7ec5c6a348304f54e21b976f8bfbe2ef7`.
- Reviewed suppression-test evidence commit: `ede142ae284a3b25d171335b50d12ec875059848`.
- Method: read-only source review and offline regression execution.
- No Preview configuration, live data, credentials, payment-provider calls, deployment, production access, or admission-gate activity was performed.

## Finding

| ID | Severity | Observable evidence | Disposition |
| --- | --- | --- | --- |
| TTX-CECS-GAP-001 | P1 release-consistency gap | `getPrimaryBuyerEventException("RESOLVED")` sets `blocksAdmission: false`, so the buyer order may reconstruct and display a QR after a resolved cancellation. `PrimaryAdmissionScanService` rejects a scan whenever a cancellation exists with status other than `REQUESTED`, which includes `RESOLVED`. | HOLD — do not represent a ticket as scannable until the buyer projection and scanner policy are explicitly aligned. |

## Impact boundary

The existing suppression control remains effective for `ACTIVE`, `REFUNDING`, and `RECONCILIATION_REQUIRED`: it returns `qr: null` before credential reconstruction. This review does not assert a preferred outcome for `RESOLVED`; it identifies the mismatch only. Changing cancellation finality or scanner eligibility requires an approved domain-policy decision.

## Offline closure criterion

Before release, record the approved `RESOLVED` cancellation admission policy and add an offline regression proving both surfaces agree:

1. If `RESOLVED` remains scanner-blocking, buyer credential reconstruction and QR display remain suppressed for that state.
2. If `RESOLVED` becomes scanner-eligible, the scanner predicate must admit only the approved resolved outcome with an explicit domain invariant and regression coverage.
3. In either case, the test must prove no QR is disclosed for a state that the scanner rejects.

Until one criterion is completed, retain HOLD/STOP for acceptance of resolved-cancellation credentials. No live verification is authorized or required for this finding.

## Saved offline test output

```text
Command: npm test -- --runInBand src/__tests__/primary-buyer-event-exception.test.ts
PASS src/__tests__/primary-buyer-event-exception.test.ts
Test Suites: 1 passed, 1 total
Tests:       9 passed, 9 total
Snapshots:   0 total
```

Companion checks:

```text
npm run typecheck  PASS
git diff --check   PASS
```
