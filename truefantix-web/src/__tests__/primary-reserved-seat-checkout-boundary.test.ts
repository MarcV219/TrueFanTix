import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertActivePaymentSeatHold } from "@/lib/primary/payment-seat-hold-binding-service";
import { assertReservedSeatCheckoutQuantity, parseReservedSeatCheckoutBinding } from "@/lib/primary/reserved-seat-checkout-binding";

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

  it("requires the order quantity to match the held seat set before checkout writes", () => {
    const binding = parseReservedSeatCheckoutBinding({ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-2"] });

    expect(() => assertReservedSeatCheckoutQuantity(binding, 1)).toThrow("RESERVED_SEAT_QUANTITY_MISMATCH");
    expect(() => assertReservedSeatCheckoutQuantity(binding, 2)).not.toThrow();
    expect(() => assertReservedSeatCheckoutQuantity(parseReservedSeatCheckoutBinding({}), 3)).not.toThrow();
    expect(checkout).toContain("assertReservedSeatCheckoutQuantity(reservedSeatBinding, quantity)");
    expect(checkout.indexOf("assertReservedSeatCheckoutQuantity")).toBeLessThan(checkout.indexOf("reservationService.createHold"));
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

  it("preflights an active hold before reservation and order preparation", () => {
    expect(checkout).toContain("await assertActivePaymentSeatHold");
    expect(checkout.indexOf("await assertActivePaymentSeatHold")).toBeLessThan(checkout.indexOf("reservationService.createHold"));
    expect(checkout.indexOf("await assertActivePaymentSeatHold")).toBeLessThan(checkout.indexOf("orderService.create"));
  });

  it.each(["expired", "mismatched", "already consumed"])("rejects a %s hold before any checkout write", async () => {
    const reader = { primaryEventSeatInventory: { findMany: jest.fn().mockResolvedValue([]) } };

    await expect(assertActivePaymentSeatHold(reader, { organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"], now: new Date("2026-12-13T12:00:00.000Z") })).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");

    expect(reader.primaryEventSeatInventory.findMany).toHaveBeenCalledWith({ where: expect.objectContaining({ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", status: "HELD", holdExpiresAt: { gt: new Date("2026-12-13T12:00:00.000Z") } }), select: { id: true } });
  });
});
