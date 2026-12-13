import { buildBuyerCheckoutBody, buildBuyerSeatHoldRequest, isActiveBuyerReservedSeatHold, isBuyerReservedSeatHold } from "@/lib/primary/buyer-reserved-seat-checkout";

describe("buyer reserved-seat checkout boundary", () => {
  it("passes the map's selected seat IDs through the hold request and into the checkout binding", () => {
    const selection = buildBuyerSeatHoldRequest({ layoutSnapshotId: " snapshot-1 ", seatIds: [" seat-a1 ", "seat-a2"] });
    expect(selection).toEqual({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"] });
    expect(buildBuyerCheckoutBody({ ticketTypeId: "ticket-1", quantity: 2, idempotencyKey: "checkout-1", hold: { ...selection, holdToken: "hold-1", expiresAt: "2026-12-14T00:00:00.000Z" } })).toEqual({
      ticketTypeId: "ticket-1", quantity: 2, idempotencyKey: "checkout-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-a1", "seat-a2"],
    });
  });

  it("fails closed for missing or duplicate selected seat IDs", () => {
    expect(() => buildBuyerSeatHoldRequest({ layoutSnapshotId: "snapshot-1", seatIds: [] })).toThrow("INVALID_RESERVED_SEAT_CHECKOUT");
    expect(() => buildBuyerSeatHoldRequest({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a1"] })).toThrow("INVALID_RESERVED_SEAT_CHECKOUT");
  });

  it("rejects malformed hold-boundary responses before checkout", () => {
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1"], holdToken: "hold-1", expiresAt: "2026-12-14T00:00:00.000Z" })).toBe(true);
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a1"], holdToken: "hold-1", expiresAt: "2026-12-14T00:00:00.000Z" })).toBe(false);
    expect(isBuyerReservedSeatHold({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1"], holdToken: " ", expiresAt: "2026-12-14T00:00:00.000Z" })).toBe(false);
  });

  it("rejects holds whose expiry has elapsed before checkout", () => {
    const hold = { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1"], holdToken: "hold-1", expiresAt: "2026-12-13T12:00:00.000Z" };
    expect(isActiveBuyerReservedSeatHold(hold, Date.parse("2026-12-13T11:59:59.000Z"))).toBe(true);
    expect(isActiveBuyerReservedSeatHold(hold, Date.parse("2026-12-13T12:00:00.000Z"))).toBe(false);
  });
});
