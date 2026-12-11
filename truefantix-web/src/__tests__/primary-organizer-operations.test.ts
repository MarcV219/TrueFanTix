/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";
import { summarizePrimaryOutboxRecovery } from "@/lib/primary/outbox-recovery";

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), "utf8");

describe("Primary organizer operations workspace", () => {
  it("keeps operations staging-only, authorized, CSRF protected, and private", () => {
    const route = read("src/app/api/staging/primary/operations/route.ts");
    expect(route).toContain("requirePrimaryStagingConsole");
    expect(route).toContain("STAGING_ORGANIZER_EMAIL");
    expect(route).toContain("const current = await access();");
    expect(route).toContain("ORGANIZER_SESSION_REQUIRED");
    expect(route).toContain("where: { userId: current.actor.id, status: \"ACTIVE\" }");
    expect(route).toContain("enforceOriginAndCsrf");
    expect(route).toContain('Cache-Control", "private, no-store"');
    expect(route).not.toContain("token: result.token");
    expect(route).not.toContain("tokenHash: true");
    expect(route).not.toContain("payloadJson: true");
    expect(route).not.toContain("lastError: true");
    expect(route).not.toContain("primaryOutboxMessage.update");
    expect(route).not.toContain("primaryOutboxMessage.create");
    expect(route).not.toContain("primaryOutboxMessage.delete");
    expect(route).toContain("availableAt: true");
    expect(route).toContain("deliveredAt: true");
  });

  it("provides staff roles, event assignments, support lookup, finance, recovery, and audit evidence", () => {
    const page = read("src/app/staging/primary/operations/primary-operations-client.tsx");
    expect(page).toContain("Staff and roles");
    expect(page).toContain("Assign gate/event staff");
    expect(page).toContain("Support lookup");
    expect(page).toContain("Net before fees/tax");
    expect(page).toContain("Recovery and evidence");
    expect(page).toContain("Audit history");
    expect(page).toContain("summarizePrimaryOutboxRecovery");
    expect(page).toContain("Next eligible delivery");
  });

  it.each([
    ["PENDING", 0, "Queued", false],
    ["PENDING", 1, "Retry scheduled", false],
    ["PROCESSING", 1, "Processing", false],
    ["DELIVERED", 1, "Delivered", false],
    ["FAILED", 3, "Manual recovery review required", true],
    ["UNRECOGNIZED", 0, "Manual recovery review required", true],
  ])("summarizes the safe %s outbox lifecycle state", (status, attempts, label, needsReview) => {
    expect(summarizePrimaryOutboxRecovery({ status, attempts, availableAt: "2026-12-11T00:00:00.000Z" })).toMatchObject({ label, needsReview });
  });

  it("keeps recovery descriptive and free of payloads, provider errors, and mutations", () => {
    const source = read("src/lib/primary/outbox-recovery.ts");
    expect(source).toContain("never retries or changes a");
    expect(source).not.toContain("lastError");
    expect(source).not.toContain("payloadJson");
    expect(source).not.toContain(".update(");
    expect(source).not.toContain(".create(");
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
