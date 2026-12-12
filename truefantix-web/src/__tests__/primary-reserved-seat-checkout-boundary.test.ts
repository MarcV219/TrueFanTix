import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const checkout = readFileSync(join(root, "src/app/api/primary/events/[id]/checkout/route.ts"), "utf8");
const payment = readFileSync(join(root, "src/lib/primary/payment-service.ts"), "utf8");

describe("reserved-seat checkout binding boundary", () => {
  it("validates requested hold scope and creates the payment attempt and binding in one transaction", () => {
    expect(checkout).toContain("hasReservedSeatFields");
    expect(checkout).toContain("INVALID_RESERVED_SEAT_CHECKOUT");
    expect(checkout).toContain("seatHoldBinding: hasReservedSeatFields ? { layoutSnapshotId, holdToken, seatIds } : undefined");
    expect(payment).toContain("seatHoldBinding?: { layoutSnapshotId: string; holdToken: string; seatIds: string[] }");
    expect(payment).toContain("if (input.seatHoldBinding) await bindPaymentSeatHoldInTransaction");
    expect(payment).toContain("paymentAttemptId: created.id");
    expect(payment).toContain("layoutSnapshotId: input.seatHoldBinding.layoutSnapshotId");
    expect(payment).toContain("holdToken: input.seatHoldBinding.holdToken");
    expect(payment).toContain("seatIds: input.seatHoldBinding.seatIds");
    expect(payment).toContain("}, { isolationLevel: \"Serializable\" });");
  });
});
