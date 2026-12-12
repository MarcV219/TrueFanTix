import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReservedSeatCheckoutBinding } from "@/lib/primary/reserved-seat-checkout-binding";

const root = process.cwd();
const checkout = readFileSync(join(root, "src/app/api/primary/events/[id]/checkout/route.ts"), "utf8");
const payment = readFileSync(join(root, "src/lib/primary/payment-service.ts"), "utf8");

describe("reserved-seat checkout binding boundary", () => {
  it.each([
    [{ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: [] }],
    [{ layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"] }],
    [{ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-1"] }],
  ])("fails closed before checkout persistence for invalid reserved-seat scope", (body) => {
    expect(() => parseReservedSeatCheckoutBinding(body)).toThrow("INVALID_RESERVED_SEAT_CHECKOUT");
  });

  it("preserves GA checkout when reserved-seat fields are absent and normalizes a complete seat binding", () => {
    expect(parseReservedSeatCheckoutBinding({})).toEqual({ requested: false });
    expect(parseReservedSeatCheckoutBinding({ layoutSnapshotId: " snapshot-1 ", holdToken: " hold-1 ", seatIds: [" seat-1 "] })).toEqual({
      requested: true, layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"],
    });
  });

  it("validates requested hold scope and creates the payment attempt and binding in one transaction", () => {
    expect(checkout).toContain("parseReservedSeatCheckoutBinding(body)");
    expect(checkout).toContain("seatHoldBinding: reservedSeatBinding.requested ? reservedSeatBinding : undefined");
    expect(payment).toContain("seatHoldBinding?: { layoutSnapshotId: string; holdToken: string; seatIds: string[] }");
    expect(payment).toContain("if (input.seatHoldBinding) await bindPaymentSeatHoldInTransaction");
    expect(payment).toContain("paymentAttemptId: created.id");
    expect(payment).toContain("layoutSnapshotId: input.seatHoldBinding.layoutSnapshotId");
    expect(payment).toContain("holdToken: input.seatHoldBinding.holdToken");
    expect(payment).toContain("seatIds: input.seatHoldBinding.seatIds");
    expect(payment).toContain("}, { isolationLevel: \"Serializable\" });");
  });
});
