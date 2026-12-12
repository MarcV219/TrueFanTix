import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const webhook = readFileSync(join(root, "src/app/api/webhooks/stripe-primary/route.ts"), "utf8");
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");

describe("primary seat purchase webhook boundary", () => {
  it("documents why the payment webhook cannot yet invoke snapshot-scoped seat finalization", () => {
    expect(webhook).toContain("admission.issue({");
    expect(webhook).not.toContain("PrimarySeatPurchaseFinalizationService");
    expect(webhook).not.toContain("layoutSnapshotId");
    expect(webhook).not.toContain("holdToken");

    const paymentAttempt = schema.slice(schema.indexOf("model PrimaryPaymentAttempt"), schema.indexOf("model PrimaryPaymentProviderEvent"));
    expect(paymentAttempt).toContain("orderId");
    expect(paymentAttempt).not.toContain("layoutSnapshotId");
    expect(paymentAttempt).not.toContain("holdToken");

    expect(schema).toContain("model PrimaryEventSeatInventory");
    expect(schema).toContain("layoutSnapshotId String");
    expect(schema).toContain("holdToken        String?");
  });
});
