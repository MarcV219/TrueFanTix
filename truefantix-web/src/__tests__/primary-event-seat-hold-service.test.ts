import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const expiresAt = new Date("2026-12-12T12:10:00.000Z");
const seat = (id: string, status: "AVAILABLE" | "HELD" = "AVAILABLE") => ({
  id, eventId: "event-1", layoutSnapshotId: "snapshot-1", sectionCode: "ORCH", rowCode: "A", seatCode: id, status, updatedAt: now, version: 0,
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
  it("rejects invalid hold inputs before opening a transaction", () => {
    const { db, service } = fixture([seat("seat-1")]);

    expect(() => service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: " ", expiresAt }))
      .toThrow("SEAT_HOLD_TOKEN_REQUIRED");
    expect(() => service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "hold-1", expiresAt: now }))
      .toThrow("SEAT_HOLD_EXPIRY_REQUIRED");
    expect(() => service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-1"], holdToken: "hold-1", expiresAt }))
      .toThrow("DUPLICATE_SEAT_SELECTION");
    expect(() => service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: [" "], holdToken: "hold-1", expiresAt }))
      .toThrow("SEAT_SELECTION_REQUIRED");
    expect(() => service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: [" seat-1 "], holdToken: "hold-1", expiresAt }))
      .toThrow("SEAT_SELECTION_REQUIRED");
    expect(() => service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 0, holdToken: "hold-1", expiresAt }))
      .toThrow("INVALID_SEAT_QUANTITY");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a blank best-available snapshot scope before opening a transaction or mutating inventory", () => {
    const { tx, db, service } = fixture([seat("seat-1")]);

    expect(() => service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: " ", quantity: 1, holdToken: "hold-1", expiresAt }))
      .toThrow("SEAT_HOLD_SCOPE_REQUIRED");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.findMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
  });

  it("holds every requested available seat in one serializable conditional write", async () => {
    const { tx, db, service } = fixture([seat("seat-1"), seat("seat-2")]);

    await expect(service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .resolves.toEqual({ holdToken: "hold-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], expiresAt });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "AVAILABLE", OR: [{ id: "seat-1", version: 0 }, { id: "seat-2", version: 0 }] },
      data: { status: "HELD", holdToken: "hold-1", holdExpiresAt: expiresAt, version: { increment: 1 } },
    });
  });

  it("fails closed without a write when any exact seat is already held", async () => {
    const { tx, service } = fixture([seat("seat-1"), seat("seat-2", "HELD")]);

    await expect(service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .rejects.toThrow("EXACT_SEAT_UNAVAILABLE");
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
  });

  it("rejects a partial conditional update so the enclosing transaction rolls back", async () => {
    const { tx, service } = fixture([seat("seat-1"), seat("seat-2")], 1);

    await expect(service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", expiresAt }))
      .rejects.toThrow("SEAT_HOLD_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(2);
  });

  it("holds the stable best-available seats in one serializable conditional write", async () => {
    const { tx, service } = fixture([seat("seat-2"), seat("seat-1")], 1);

    await expect(service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-1", expiresAt }))
      .resolves.toMatchObject({ holdToken: "best-1", seatIds: ["seat-1"] });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "AVAILABLE", OR: [{ id: "seat-1", version: 0 }] },
      data: { status: "HELD", holdToken: "best-1", holdExpiresAt: expiresAt, version: { increment: 1 } },
    }));
  });

  it("retries one serializable best-available conflict without duplicating the hold mutation", async () => {
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockResolvedValue([seat("seat-1")]),
        updateMany: jest.fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 }),
      },
    };
    const db = { $transaction: jest.fn().mockRejectedValueOnce({ code: "P2034" }).mockImplementationOnce((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-retry", expiresAt }))
      .resolves.toMatchObject({ holdToken: "best-retry", seatIds: ["seat-1"] });
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.primaryEventSeatInventory.findMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "AVAILABLE", OR: [{ id: "seat-1", version: 0 }] },
      data: { status: "HELD", holdToken: "best-retry", holdExpiresAt: expiresAt, version: { increment: 1 } },
    }));
  });

  it("allows only one concurrent conflicting best-available hold to win", async () => {
    const inventory = [seat("seat-1")];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => inventory.map((item) => ({ ...item }))),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          const eligible = inventory.filter((item) => item.eventId === where.eventId
            && (!where.id ? (!where.OR || where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version)) : where.id.in.includes(item.id))
            && item.status === where.status);
          eligible.forEach((item) => { item.status = data.status; });
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);
    const [first, second] = await Promise.allSettled([
      service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "race-1", expiresAt }),
      service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "race-2", expiresAt }),
    ]);

    expect([first, second].filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect([first, second].filter((result) => result.status === "rejected")[0]).toMatchObject({ reason: expect.objectContaining({ message: "SEAT_HOLD_CONFLICT" }) });
    expect(inventory[0].status).toBe("HELD");
  });

  it("releases only expired holds and clears their hold metadata", async () => {
    const { tx, service } = fixture([]);
    tx.primaryEventSeatInventory.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.releaseExpired({ eventId: "event-1" })).resolves.toEqual({ releasedCount: 2 });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { eventId: "event-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
  });

  it("atomically reclaims an expired hold before assigning that exact seat", async () => {
    const reclaimedSeat = { ...seat("seat-1", "HELD"), holdExpiresAt: new Date("2026-12-12T11:59:00.000Z") };
    const inventory = [reclaimedSeat];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => inventory.map(({ holdExpiresAt: _holdExpiresAt, ...item }) => ({ ...item }))),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          const eligible = inventory.filter((item) => item.eventId === where.eventId
            && (where.status !== undefined ? item.status === where.status : true)
            && (!where.id ? (!where.OR || where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version)) : where.id.in.includes(item.id))
            && (!where.holdExpiresAt || (item.holdExpiresAt && item.holdExpiresAt <= where.holdExpiresAt.lte)));
          eligible.forEach((item) => Object.assign(item, data, data.version?.increment ? { version: item.version + data.version.increment } : {}));
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "reclaimed", expiresAt }))
      .resolves.toMatchObject({ seatIds: ["seat-1"] });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenNthCalledWith(1, {
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
    expect(inventory[0]).toMatchObject({ status: "HELD", holdToken: "reclaimed", holdExpiresAt: expiresAt });
  });

  it("reclaims expired inventory before deterministically selecting best available", async () => {
    const inventory = [
      { ...seat("seat-2"), seatCode: "2", holdExpiresAt: null },
      { ...seat("seat-1", "HELD"), seatCode: "1", holdExpiresAt: new Date("2026-12-12T11:59:00.000Z") },
    ];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => inventory.map(({ holdExpiresAt: _holdExpiresAt, ...item }) => ({ ...item }))),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          const eligible = inventory.filter((item) => item.eventId === where.eventId
            && item.status === where.status
            && (!where.id ? (!where.OR || where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version)) : where.id.in.includes(item.id))
            && (!where.holdExpiresAt || (item.holdExpiresAt && item.holdExpiresAt <= where.holdExpiresAt.lte)));
          eligible.forEach((item) => Object.assign(item, data, data.version?.increment ? { version: item.version + data.version.increment } : {}));
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-reclaimed", expiresAt }))
      .resolves.toMatchObject({ seatIds: ["seat-1"] });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenNthCalledWith(1, {
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
    expect(inventory.find((item) => item.id === "seat-1")).toMatchObject({ status: "HELD", holdToken: "best-reclaimed", holdExpiresAt: expiresAt });
  });

  it("does not reclaim an expired hold from a foreign snapshot while creating a best-available hold", async () => {
    const inventory = [
      { ...seat("seat-1"), holdToken: null as string | null, holdExpiresAt: null as Date | null },
      { ...seat("foreign", "HELD"), layoutSnapshotId: "snapshot-other", holdToken: "foreign-expired", holdExpiresAt: new Date("2026-12-12T11:59:00.000Z") },
    ];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => inventory.map(({ holdToken: _holdToken, holdExpiresAt: _holdExpiresAt, ...item }) => ({ ...item }))),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          const matching = inventory.filter((item) => item.eventId === where.eventId
            && (!where.layoutSnapshotId || item.layoutSnapshotId === where.layoutSnapshotId)
            && item.status === where.status
            && (!where.holdExpiresAt || (item.holdExpiresAt && item.holdExpiresAt <= where.holdExpiresAt.lte))
            && (!where.OR || where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version)));
          matching.forEach((item) => Object.assign(item, data, data.version?.increment ? { version: item.version + data.version.increment } : {}));
          return { count: matching.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-1", expiresAt }))
      .resolves.toMatchObject({ seatIds: ["seat-1"] });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "HELD" }),
    }));
    expect(inventory.find((item) => item.id === "foreign")).toMatchObject({ status: "HELD", holdToken: "foreign-expired" });
  });
});
