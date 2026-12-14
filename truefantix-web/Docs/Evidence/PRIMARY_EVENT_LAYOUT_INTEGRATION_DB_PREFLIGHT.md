# Primary event-layout local rehearsal

Scope: isolated, disposable localhost PostgreSQL only. This is not a deployment
or authorization to use development, production, or any shared database.

Commit verified: `443997e115478827b43e01098da26bd116312834`
(`Add reserved seating release rehearsal command`).

## Commands and results

```sh
npx jest src/__tests__/primary-venue-layout-immutability-schema.test.ts --runInBand
npm run test:rehearsal:reserved-seating
npm run typecheck
git diff --check
```

- Schema guardrails: 1 suite passed, 2 tests passed.
- Reserved-seating rehearsal: a fresh local Docker PostgreSQL container applied
  all 126 migrations; 1 suite passed, 11 tests passed.
- TypeScript check and whitespace check passed.

The rehearsal materializes an event snapshot and EventSeat/EventGA inventory,
preserves projection immutability, and exercises exact-seat and best-available
hold conflicts, payment binding, expiry, reclaim, and cancellation races.

## Residual gate

The local result does not replace a protected remote-preview smoke. That still
requires an approved deployment-protection access method and a Git-integrated
`staging` preview deployment so the isolated-preview migration gate can verify
its `staging` ref before migration.
