/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), "utf8");

describe("Primary organizer operations workspace", () => {
  it("keeps operations staging-only, authorized, CSRF protected, and private", () => {
    const route = read("src/app/api/staging/primary/operations/route.ts");
    expect(route).toContain("requirePrimaryStagingConsole");
    expect(route).toContain("STAGING_ORGANIZER_EMAIL");
    expect(route).toContain("enforceOriginAndCsrf");
    expect(route).toContain('Cache-Control", "private, no-store"');
    expect(route).not.toContain("token: result.token");
    expect(route).not.toContain("tokenHash: true");
    expect(route).not.toContain("payloadJson: true");
  });

  it("provides staff roles, event assignments, support lookup, finance, recovery, and audit evidence", () => {
    const page = read("src/app/staging/primary/operations/primary-operations-client.tsx");
    expect(page).toContain("Staff and roles");
    expect(page).toContain("Assign gate/event staff");
    expect(page).toContain("Support lookup");
    expect(page).toContain("Net before fees/tax");
    expect(page).toContain("Recovery and evidence");
    expect(page).toContain("Audit history");
  });

  it("exports only authorized organizer attendee and sales records without caching", () => {
    const route = read("src/app/api/staging/primary/exports/route.ts");
    expect(route).toContain("primaryOrganizerMembership.findFirst");
    expect(route).toContain("organizerId: membership.organizerId");
    expect(route).toContain('searchParams.get("kind") === "sales"');
    expect(route).toContain('"Cache-Control": "private, no-store"');
    expect(route).toContain("/^[=+\\-@]/");
  });
});
