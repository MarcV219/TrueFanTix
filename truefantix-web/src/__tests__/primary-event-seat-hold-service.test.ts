import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const expiresAt = new Date("2026-12-12T12:10:00.000Z");
const seat = (id: string, status: "AVAILABLE" | "HELD" = "AVAILABLE") => ({
  id, eventId: "event-1", sectionCode: "ORCH", rowCode: "A", seatCode: id, status, updatedAt: now,
});

function fixture(inventory: ReturnType<typeof seat>[], changedCount = inventory.length) {
  const tx = {
    primaryEventSeatInventory: {
      findMany: jest.fn().mockResolvedValue(inventory),
      updateMany: jest.fn().mockResolvedValue({ count: changedCount }),
    },
  };
  const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>, _options: unknown) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatHoldService(db as never, () => now) };
}

describe("primary event exact-seat holds", () => {
  it("holds every requested available seat in one serializable conditional write", async () => {
    const { tx, db, service } = fixture([seat("seat-1"), seat("seat-2")]);

    await expect(service.createExactHold({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .resolves.toEqual({ holdToken: "hold-1", eventId: "event-1", seatIds: ["seat-1", "seat-2"], expiresAt });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { eventId: "event-1", id: { in: ["seat-1", "seat-2"] }, status: "AVAILABLE" },
      data: { status: "HELD", holdToken: "hold-1", holdExpiresAt: expiresAt },
    });
  });

  it("fails closed without a write when any exact seat is already held", async () => {
    const { tx, service } = fixture([seat("seat-1"), seat("seat-2", "HELD")]);

    await expect(service.createExactHold({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .rejects.toThrow("EXACT_SEAT_UNAVAILABLE");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a partial conditional update so the enclosing transaction rolls back", async () => {
    const { tx, service } = fixture([seat("seat-1"), seat("seat-2")], 1);

    await expect(service.createExactHold({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .rejects.toThrow("SEAT_HOLD_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(1);
  });

  it("releases only expired holds and clears their hold metadata", async () => {
    const { tx, service } = fixture([]);
    tx.primaryEventSeatInventory.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.releaseExpired({ eventId: "event-1" })).resolves.toEqual({ releasedCount: 2 });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { eventId: "event-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null },
    });
  });
});
