import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const expiresAt = new Date("2026-12-12T12:10:00.000Z");

function seat(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    eventId: "event-1",
    layoutSnapshotId: "snapshot-1",
    sectionCode: "ORCH",
    rowCode: "A",
    seatCode: id,
    status: "AVAILABLE" as const,
    updatedAt: now,
    ...overrides,
  };
}

function fixture(inventory: ReturnType<typeof seat>[], conditionalCount = inventory.length) {
  const tx = {
    primaryEventSeatInventory: {
      findMany: jest.fn().mockResolvedValue(inventory),
      updateMany: jest.fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValue({ count: conditionalCount }),
    },
  };
  const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatHoldService(db as never, () => now) };
}

describe("event seat hold contract", () => {
  it("holds exact seats only inside the requested immutable layout snapshot", async () => {
    const { tx, db, service } = fixture([seat("seat-2"), seat("seat-1")]);

    await expect(service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-2", "seat-1"], holdToken: "exact-1", expiresAt,
    })).resolves.toEqual({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-2", "seat-1"], holdToken: "exact-1", expiresAt,
    });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-2", "seat-1"] } },
    }));
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-2", "seat-1"] }, status: "AVAILABLE" },
      data: { status: "HELD", holdToken: "exact-1", holdExpiresAt: expiresAt },
    });
  });

  it("fails closed for unavailable, snapshot-mismatched, or duplicate exact seats", async () => {
    const unavailable = fixture([seat("seat-1", { status: "SOLD" })]);
    await expect(unavailable.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "unavailable", expiresAt,
    })).rejects.toThrow("EXACT_SEAT_UNAVAILABLE");

    const mismatched = fixture([seat("seat-1", { layoutSnapshotId: "snapshot-other" })]);
    await expect(mismatched.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "mismatch", expiresAt,
    })).rejects.toThrow("EXACT_SEAT_UNAVAILABLE");

    const duplicate = fixture([seat("seat-1")]);
    await expect(duplicate.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-1"], holdToken: "duplicate", expiresAt,
    })).rejects.toThrow("DUPLICATE_SEAT_SELECTION");
    expect(duplicate.tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(1);
  });

  it("deterministically selects best available seats and excludes another snapshot", async () => {
    const { tx, service } = fixture([
      seat("seat-2", { seatCode: "2" }),
      seat("foreign-low", { layoutSnapshotId: "snapshot-other", seatCode: "0" }),
      seat("seat-1", { seatCode: "1" }),
      seat("sold", { seatCode: "3", status: "SOLD" }),
    ], 2);

    await expect(service.createBestAvailableHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 2, holdToken: "best-1", expiresAt,
    })).resolves.toMatchObject({ seatIds: ["seat-1", "seat-2"] });

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-1", "seat-2"] }, status: "AVAILABLE" },
    }));
  });

  it("rejects a partial conditional write so a conflicting concurrent hold cannot succeed", async () => {
    const { tx, service } = fixture([seat("seat-1"), seat("seat-2")], 1);

    await expect(service.createBestAvailableHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 2, holdToken: "race-1", expiresAt,
    })).rejects.toThrow("SEAT_HOLD_CONFLICT");

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "AVAILABLE", layoutSnapshotId: "snapshot-1" }),
    }));
  });

  it("reclaims expired holds before an exact-seat conditional claim", async () => {
    const { tx, service } = fixture([seat("seat-1")]);

    await expect(service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "reclaim-1", expiresAt,
    })).resolves.toMatchObject({ seatIds: ["seat-1"] });

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenNthCalledWith(1, {
      where: { eventId: "event-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null },
    });
  });
});
