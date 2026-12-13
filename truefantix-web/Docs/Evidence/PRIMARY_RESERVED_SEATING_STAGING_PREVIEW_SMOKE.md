# Reserved-seating staging preview smoke

Source commit: `697e81a301629c5b01a5b51a99a1716df97ab78e`.

## Deployment

- Project: `truefantix-staging` (Vercel preview target; project root is `truefantix-web`)
- Deployment: `dpl_Bg3BPKGWEmg2RunBrTDDSxuKhBrZ`
- URL: `https://truefantix-staging-jdya1tir0-marc-villeneuves-projects.vercel.app`
- State: `READY`
- Command: `vercel deploy --yes` from the repository root. Invoking it from
  `truefantix-web` was rejected before upload because the project Root Directory
  would resolve to the nonexistent nested path `truefantix-web/truefantix-web`.

Vercel completed `npm run vercel-build`; its guarded migration command did not
print `Applying migrations to the verified isolated staging database.` This was
a preview deployment only: no production alias, push, database command,
payment action, or credential change was performed.

## Read-only smoke result

The following commands intentionally did not follow redirects:

```sh
BASE_URL=https://truefantix-staging-jdya1tir0-marc-villeneuves-projects.vercel.app
curl -sS --connect-timeout 10 --max-time 30 -o /tmp/truefantix-primary-health.json \
  -w '%{http_code}' "$BASE_URL/api/primary/health"
curl -sS --connect-timeout 10 --max-time 30 -o /tmp/truefantix-staging-state.json \
  -w '%{http_code}' "$BASE_URL/api/staging/primary/state"
```

Result: both endpoints returned `302` from Vercel Deployment Protection. The
JSON bodies were therefore not parsed, no protected route was reached, and no
attempt was made to bypass that gate. An authorized deployment-protection
credential or approved access method is the required input for endpoint-level
smoke completion.

## Local focused check

```sh
npm test -- --runInBand \
  src/__tests__/primary-venue-layout-editor.test.tsx \
  src/__tests__/primary-venue-layout-service.test.ts
```

Result: 2 suites passed; 17 tests passed.

## Remaining gates

- Deployment-protection authorization is needed for endpoint-level preview
  smoke checks.
- `PRIMARY_INTEGRATION_DATABASE_URL` remains required for the opt-in PostgreSQL
  layout/inventory concurrency suites; no such URL was used here.
