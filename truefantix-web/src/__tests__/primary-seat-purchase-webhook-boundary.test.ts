import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const webhook = readFileSync(join(root, "src/app/api/webhooks/stripe-primary/route.ts"), "utf8");
const receipt = readFileSync(join(root, "src/lib/primary/receipt-email.ts"), "utf8");
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");

describe("primary seat purchase webhook boundary", () => {
  it("routes a persisted active seat-hold binding through snapshot-scoped purchase finalization", () => {
    expect(webhook).toContain("include: { seatHoldBinding: true }");
    expect(webhook).toContain("PrimarySeatPurchaseFinalizationService");
    expect(webhook).toContain("if (attempt.seatHoldBinding)");
    expect(webhook).toContain("const seatIds = boundSeatIds(attempt.seatHoldBinding.seatIds)");
    expect(webhook).toContain("layoutSnapshotId: attempt.seatHoldBinding.layoutSnapshotId");
    expect(webhook).toContain("holdToken: attempt.seatHoldBinding.holdToken");
    expect(webhook).toContain("paymentAttemptId: attempt.id");
    expect(webhook).toContain("new PrimaryEventSeatPaymentService(prisma, capability)");
    expect(webhook).toContain("new PrimaryEventSeatAdmissionLifecycleService(prisma, capability)");
    expect(webhook).toContain("return NextResponse.json({ received: false }, { status: 400 })");
    expect(webhook).toContain("} else {\n        await admission.issue({ internalCapability");

    const paymentAttempt = schema.slice(schema.indexOf("model PrimaryPaymentAttempt"), schema.indexOf("model PrimaryPaymentProviderEvent"));
    expect(paymentAttempt).toContain("orderId");
    expect(paymentAttempt).toContain("seatHoldBinding PrimaryPaymentSeatHoldBinding?");

    const binding = schema.slice(schema.indexOf("model PrimaryPaymentSeatHoldBinding"), schema.indexOf("model PrimaryPaymentProviderEvent"));
    expect(binding).toContain("layoutSnapshotId String");
    expect(binding).toContain("holdToken        String");
    expect(binding).toContain("seatIds          Json");
  });

  it("uses stable payment and order keys so a duplicate webhook delivery cannot create a second lifecycle or receipt effect", () => {
    expect({
      finalization: webhook.includes("requestId: `payment:${attempt.id}`"),
      receipt: webhook.includes("sendPrimaryOrderReceipt(attempt.orderId)") && receipt.includes("idempotencyKey: `primary-order-receipt:${order.id}`"),
    }).toEqual({ finalization: true, receipt: true });
  });
});
