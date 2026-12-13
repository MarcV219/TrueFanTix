import { buildBuyerCheckoutBody, buildBuyerSeatHoldRequest, isBuyerReservedSeatHold } from "@/lib/primary/buyer-reserved-seat-checkout";

describe("buyer reserved-seat checkout boundary", () => {
  it("passes the map's selected seat IDs through the hold request and into the checkout binding", () => {
    const selection = buildBuyerSeatHoldRequest({ layoutSnapshotId: " snapshot-1 ", seatIds: [" seat-a1 ", "seat-a2"] });
    expect(selection).toEqual({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"] });
    expect(buildBuyerCheckoutBody({ ticketTypeId: "ticket-1", quantity: 2, idempotencyKey: "checkout-1", hold: { ...selection, holdToken: "hold-1" } })).toEqual({
      ticketTypeId: "ticket-1", quantity: 2, idempotencyKey: "checkout-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-a1", "seat-a2"],
    });
  });

  it("fails closed for missing or duplicate selected seat IDs", () => {
    expect(() => buildBuyerSeatHoldRequest({ layoutSnapshotId: "snapshot-1", seatIds: [] })).toThrow("INVALID_RESERVED_SEAT_CHECKOUT");
    expect(() => buildBuyerSeatHoldRequest({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a1"] })).toThrow("INVALID_RESERVED_SEAT_CHECKOUT");
  });

  it("rejects malformed hold-boundary responses before checkout", () => {
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1"], holdToken: "hold-1" })).toBe(true);
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a1"], holdToken: "hold-1" })).toBe(false);
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1"], holdToken: " " })).toBe(false);
  });
});
