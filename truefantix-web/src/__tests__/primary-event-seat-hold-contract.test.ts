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
    version: 0,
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
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "AVAILABLE", OR: [{ id: "seat-2", version: 0 }, { id: "seat-1", version: 0 }] },
      data: { status: "HELD", holdToken: "exact-1", holdExpiresAt: expiresAt, version: { increment: 1 } },
    });
  });

  it("fails closed for unavailable, snapshot-mismatched, or duplicate exact seats", async () => {
    const unavailable = fixture([seat("seat-1", { status: "SOLD" })]);
    await expect(unavailable.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "unavailable", expiresAt,
    })).rejects.toThrow("EXACT_SEAT_UNAVAILABLE");
    expect(unavailable.tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "HELD" }) }));

    const mismatched = fixture([seat("seat-1", { layoutSnapshotId: "snapshot-other" })]);
    await expect(mismatched.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "mismatch", expiresAt,
    })).rejects.toThrow("EXACT_SEAT_UNAVAILABLE");
    expect(mismatched.tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "HELD" }) }));

    const duplicate = fixture([seat("seat-1")]);
    expect(() => duplicate.service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-1"], holdToken: "duplicate", expiresAt,
    })).toThrow("DUPLICATE_SEAT_SELECTION");
    expect(duplicate.tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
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
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "AVAILABLE", OR: [{ id: "seat-1", version: 0 }, { id: "seat-2", version: 0 }] },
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

  it("rolls back every staged seat when a stale overlapping exact hold loses one versioned seat", async () => {
    let persisted = [seat("seat-1"), seat("seat-2")];
    const updateMany = jest.fn();
    const db = {
      $transaction: async (callback: (value: { primaryEventSeatInventory: { findMany(args: object): Promise<typeof persisted>; updateMany(args: { where: any; data: any }): Promise<{ count: number }> } }) => Promise<unknown>) => {
        const staged = persisted.map((item) => ({ ...item }));
        const tx = {
          primaryEventSeatInventory: {
            findMany: jest.fn().mockResolvedValue(staged.map((item) => ({ ...item }))),
            updateMany: updateMany.mockImplementation(async ({ where, data }) => {
              if (where.status === "HELD") return { count: 0 };
              // Simulate a concurrent holder changing seat-2 after this
              // transaction observed both seats. The database reports only
              // seat-1 as conditionally updated.
              const held = staged.filter((item) => item.id === "seat-1" && item.status === "AVAILABLE" && where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version));
              held.forEach((item) => Object.assign(item, data, { version: item.version + 1 }));
              return { count: held.length };
            }),
          },
        };
        try {
          const result = await callback(tx);
          persisted = staged;
          return result;
        } catch (error) {
          // Mirrors the serializable database transaction: staged partial
          // updates cannot survive the service's conflict exception.
          throw error;
        }
      },
    };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], holdToken: "stale-overlap", expiresAt,
    })).rejects.toThrow("SEAT_HOLD_CONFLICT");

    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: [{ id: "seat-1", version: 0 }, { id: "seat-2", version: 0 }] }),
    }));
    expect(persisted).toEqual([seat("seat-1"), seat("seat-2")]);
  });

  it("rejects a stale observed seat version without holding any seat", async () => {
    const stale = new Date("2026-12-12T12:00:01.000Z");
    const { tx, service } = fixture([seat("seat-1", { updatedAt: stale })], 0);
    await expect(service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "stale-1", expiresAt })).rejects.toThrow("SEAT_HOLD_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: [{ id: "seat-1", version: 0 }] }) }));
  });

  it("fails closed when best available loses a version CAS while the seat remains available", async () => {
    const inventory = [seat("seat-1", { seatCode: "1", version: 0 })];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => {
          const observed = inventory.map((item) => ({ ...item }));
          inventory[0].version = 1;
          return observed;
        }),
        updateMany: jest.fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockImplementation(async ({ where }: { where: { OR?: Array<{ id: string; version: number }> } }) => ({
            count: where.OR?.every(({ id, version }) => inventory.some((item) => item.id === id && item.version === version)) ? 1 : 0,
          })),
      },
    };
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    // Simulate another transaction incrementing its version after our read,
    // without changing availability; status-only predicates would incorrectly win.
    await expect(service.createBestAvailableHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-stale", expiresAt,
    })).rejects.toThrow("SEAT_HOLD_CONFLICT");

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: [{ id: "seat-1", version: 0 }] }),
    }));
    expect(inventory[0]).toMatchObject({ status: "AVAILABLE", version: 1 });
  });

  it("allows only one concurrent exact claim to win for the same seat and snapshot", async () => {
    const inventory = [{ ...seat("seat-1"), status: "AVAILABLE" as "AVAILABLE" | "HELD", holdExpiresAt: null as Date | null }];
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => inventory.map(({ holdExpiresAt: _holdExpiresAt, ...item }) => ({ ...item }))),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: any; data: any }) => {
          const eligible = inventory.filter((item) => item.eventId === where.eventId
            && (!where.layoutSnapshotId || item.layoutSnapshotId === where.layoutSnapshotId)
            && (!where.id || where.id.in.includes(item.id))
            && item.status === where.status
            && (!where.holdExpiresAt || (item.holdExpiresAt && item.holdExpiresAt <= where.holdExpiresAt.lte)));
          eligible.forEach((item) => Object.assign(item, data));
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    const results = await Promise.allSettled([
      service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "race-1", expiresAt }),
      service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "race-2", expiresAt }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")[0]).toMatchObject({
      reason: expect.objectContaining({ message: "SEAT_HOLD_CONFLICT" }),
    });
    expect(inventory[0]).toMatchObject({ status: "HELD" });
  });

  it("allows only one exact-or-best-available claimant to win after both observe the same seat", async () => {
    const inventory = [{ ...seat("seat-1"), status: "AVAILABLE" as "AVAILABLE" | "HELD", holdToken: null as string | null, holdExpiresAt: null as Date | null }];
    let observed = 0;
    let releaseObserved!: () => void;
    const bothObserved = new Promise<void>((resolve) => { releaseObserved = resolve; });
    const tx = {
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => {
          observed += 1;
          if (observed === 2) releaseObserved();
          await bothObserved;
          return inventory.map(({ holdToken: _holdToken, holdExpiresAt: _holdExpiresAt, ...item }) => ({ ...item }));
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: any; data: any }) => {
          if (where.status === "HELD") return { count: 0 };
          const eligible = inventory.filter((item) => item.eventId === where.eventId
            && item.layoutSnapshotId === where.layoutSnapshotId
            && item.status === "AVAILABLE"
            && where.OR.some((candidate: { id: string; version: number }) => candidate.id === item.id && candidate.version === item.version));
          eligible.forEach((item) => Object.assign(item, data, { version: item.version + data.version.increment }));
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    const results = await Promise.allSettled([
      service.createExactHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "exact-race", expiresAt }),
      service.createBestAvailableHold({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 1, holdToken: "best-race", expiresAt }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")[0]).toMatchObject({ reason: expect.objectContaining({ message: "SEAT_HOLD_CONFLICT" }) });
    expect(inventory).toEqual([expect.objectContaining({ status: "HELD", holdToken: expect.stringMatching(/^(exact|best)-race$/), version: 1 })]);
  });

  it("reclaims expired holds before an exact-seat conditional claim", async () => {
    const { tx, service } = fixture([seat("seat-1")]);

    await expect(service.createExactHold({
      eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], holdToken: "reclaim-1", expiresAt,
    })).resolves.toMatchObject({ seatIds: ["seat-1"] });

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenNthCalledWith(1, {
      where: { eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
  });

  it("releases expired holds once and makes a replay idempotent", async () => {
    const inventory = [{
      ...seat("expired-seat", { status: "HELD" as const }),
      holdToken: "expired-token",
      holdExpiresAt: new Date("2026-12-12T11:59:00.000Z"),
    }];
    const tx = {
      primaryEventSeatInventory: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: { eventId: string; status: string; holdExpiresAt: { lte: Date } }; data: { status: string; holdToken: null; holdExpiresAt: null; version?: { increment: number } } }) => {
          const expired = inventory.filter((item) => item.eventId === where.eventId
            && item.status === where.status
            && item.holdExpiresAt !== null
            && item.holdExpiresAt <= where.holdExpiresAt.lte);
          expired.forEach((item) => Object.assign(item, data, data.version?.increment ? { version: item.version + data.version.increment } : {}));
          return { count: expired.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatHoldService(db as never, () => now);

    await expect(service.releaseExpired({ eventId: "event-1" })).resolves.toEqual({ releasedCount: 1 });
    await expect(service.releaseExpired({ eventId: "event-1" })).resolves.toEqual({ releasedCount: 0 });

    expect(inventory[0]).toMatchObject({ status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: 1 });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(2);
  });
});
