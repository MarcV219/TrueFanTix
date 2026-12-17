jest.mock("@/lib/primary/authorization", () => ({ authorizePrimaryEvent: jest.fn().mockResolvedValue({}) }));
jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { authorizePrimaryEvent } from "@/lib/primary/authorization";
import { PrimaryEventSeatCancellationService } from "@/lib/primary/seat-cancellation-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const input = { actor: { id: "manager-1", role: "USER" as const }, organizerId: "org-1", eventId: "event-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", refundId: "refund-1", requestId: "request-1" };
type TestSeat = { id: string; eventId: string; status: "SOLD" | "CANCELLED" | "HELD"; admittedAt: Date | null; cancellationKey: string | null };
const sold = (id: string): TestSeat => ({ id, eventId: "event-1", status: "SOLD", admittedAt: null, cancellationKey: null });

function fixture(seats: TestSeat[] = [sold("seat-1"), sold("seat-2")], changedCount = seats.length, replay: unknown = null) {
  const tx = {
    primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(replay === null ? null : { payloadJson: replay }) },
    primaryEventSeatInventory: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { cancellationKey?: string } }) =>
        where.cancellationKey ? seats.filter((seat) => seat.cancellationKey === where.cancellationKey) : seats),
      updateMany: jest.fn().mockResolvedValue({ count: changedCount }),
    },
  };
  const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>, _options: unknown) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatCancellationService(db as never, {} as never, () => now) };
}

describe("primary event-seat cancellation", () => {
  beforeEach(() => jest.clearAllMocks());

  it("authorizes cancellation, transitions unscanned sold seats, and records refund-aware audit/outbox evidence", async () => {
    const { tx, service } = fixture();

    await expect(service.cancelSoldSeats(input)).resolves.toEqual(expect.objectContaining({ replayed: false, cancelledAt: now }));
    expect(authorizePrimaryEvent).toHaveBeenCalledWith(expect.objectContaining({ allowedRoles: ["OWNER", "FINANCE", "EVENT_MANAGER"], allowPlatformAdmin: false }));
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { organizerId: "org-1", eventId: "event-1", id: { in: ["seat-1", "seat-2"] }, status: "SOLD", admittedAt: null },
      data: { status: "CANCELLED", cancellationKey: "cancel-1", cancelledAt: now, version: { increment: 1 } },
    });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "EVENT_SEATS_CANCELLED", payload: expect.objectContaining({ refundId: "refund-1" }) }));
    expect(tx.primaryEventSeatInventory.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { organizerId: "org-1", eventId: "event-1", cancellationKey: "cancel-1" },
    }));
    expect(tx.primaryEventSeatInventory.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { organizerId: "org-1", eventId: "event-1", id: { in: ["seat-1", "seat-2"] } },
    }));
  });

  it("does not read or mutate reserved-seat inventory when organizer cancellation authorization is denied", async () => {
    (authorizePrimaryEvent as jest.Mock).mockRejectedValueOnce(new Error("PRIMARY_EVENT_FORBIDDEN"));
    const { tx, service } = fixture();

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("PRIMARY_EVENT_FORBIDDEN");

    expect(tx.primaryEventSeatInventory.findMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("short-circuits a matching durable cancellation replay before reserved-seat inventory reads or mutations", async () => {
    const replay = { organizerId: "org-1", eventId: "event-1", actorUserId: "manager-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", refundId: "refund-1" };
    const { tx, service } = fixture(undefined, undefined, replay);

    await expect(service.cancelSoldSeats(input)).resolves.toEqual({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", replayed: true });

    expect(tx.primaryOutboxMessage.findUnique).toHaveBeenCalledWith({ where: { idempotencyKey: "request-1:event-seats-cancelled" }, select: { payloadJson: true } });
    expect(tx.primaryEventSeatInventory.findMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects a durable cancellation replay whose scope differs before reserved-seat inventory access", async () => {
    const replay = { organizerId: "org-1", eventId: "event-1", actorUserId: "manager-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", refundId: "refund-other" };
    const { tx, service } = fixture(undefined, undefined, replay);

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_IDEMPOTENCY_CONFLICT");

    expect(tx.primaryEventSeatInventory.findMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays an identical prior cancellation without a second inventory or audit mutation", async () => {
    const seats = ["seat-1", "seat-2"].map((id) => ({ id, eventId: "event-1", status: "CANCELLED" as const, admittedAt: null, cancellationKey: "cancel-1" }));
    const { tx, service } = fixture(seats);

    await expect(service.cancelSoldSeats(input)).resolves.toEqual({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", replayed: true });
    await expect(service.cancelSoldSeats({ ...input, seatIds: ["seat-2", "seat-1"] })).resolves.toEqual({ eventId: "event-1", seatIds: ["seat-2", "seat-1"], cancellationKey: "cancel-1", replayed: true });
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("retries a serializable cancellation abort through the same idempotency boundary and records one release", async () => {
    const { tx, db, service } = fixture();
    db.$transaction
      .mockRejectedValueOnce(Object.assign(new Error("serialization failure"), { code: "P2034" }))
      .mockImplementationOnce((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx));

    await expect(service.cancelSoldSeats(input)).resolves.toEqual(expect.objectContaining({ replayed: false, cancelledAt: now }));

    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(1);
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "SOLD", admittedAt: null }),
      data: expect.objectContaining({ status: "CANCELLED", cancellationKey: "cancel-1" }),
    }));
  });

  it("rolls back a post-mutation serializable abort before committing the retry exactly once", async () => {
    const inventory = [{ ...sold("seat-1"), version: 0 }];
    let attempts = 0;
    let committedTransitions = 0;
    const db = {
      $transaction: jest.fn(async (callback: (transaction: {
        primaryOutboxMessage: { findUnique(args: object): Promise<null> };
        primaryEventSeatInventory: {
          findMany(args: { where: { cancellationKey?: string } }): Promise<typeof inventory>;
          updateMany(args: { where: { eventId: string; id: { in: string[] }; status: "SOLD"; admittedAt: null }; data: { status: "CANCELLED"; cancellationKey: string; cancelledAt: Date; version: { increment: number } } }): Promise<{ count: number }>;
        };
      }) => Promise<unknown>) => {
        const working = inventory.map((seat) => ({ ...seat }));
        const tx = {
          primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(null) },
          primaryEventSeatInventory: {
            findMany: jest.fn().mockImplementation(async ({ where }) =>
              where.cancellationKey ? working.filter((seat) => seat.cancellationKey === where.cancellationKey) : working),
            updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
              const eligible = working.filter((seat) => seat.eventId === where.eventId && where.id.in.includes(seat.id) && seat.status === where.status && seat.admittedAt === where.admittedAt);
              eligible.forEach((seat) => Object.assign(seat, data, { version: seat.version + data.version.increment }));
              return { count: eligible.length };
            }),
          },
        };
        const result = await callback(tx);
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error("serialization failure after callback"), { code: "P2034" });
        inventory.splice(0, inventory.length, ...working);
        committedTransitions += 1;
        return result;
      }),
    };
    const service = new PrimaryEventSeatCancellationService(db as never, {} as never, () => now);

    await expect(service.cancelSoldSeats({ ...input, seatIds: ["seat-1"] })).resolves.toEqual(expect.objectContaining({ replayed: false }));

    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(committedTransitions).toBe(1);
    expect(inventory).toEqual([expect.objectContaining({ status: "CANCELLED", cancellationKey: "cancel-1", version: 1 })]);
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledTimes(2);
  });

  it("rejects reuse of a cancellation key for a different seat scope before mutation", async () => {
    const seats = [
      { ...sold("seat-1"), status: "CANCELLED" as const, cancellationKey: "cancel-1" },
      sold("seat-2"),
    ];
    const { tx, service } = fixture(seats);

    await expect(service.cancelSoldSeats({ ...input, seatIds: ["seat-2"] })).rejects.toThrow("SEAT_CANCELLATION_IDEMPOTENCY_CONFLICT");
    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_IDEMPOTENCY_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("commits one competing cancellation transition and replays the winning key without another mutation", async () => {
    const inventory = [{ ...sold("seat-1"), version: 0 }];
    let reads = 0;
    let releaseObserved!: () => void;
    const bothObserved = new Promise<void>((resolve) => { releaseObserved = resolve; });
    const tx = {
      primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(null) },
      primaryEventSeatInventory: {
        findMany: jest.fn().mockImplementation(async () => {
          const observed = inventory.map((seat) => ({ ...seat }));
          reads += 1;
          if (reads <= 2) {
            if (reads === 2) releaseObserved();
            await bothObserved;
          }
          return observed;
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: { eventId: string; id: { in: string[] }; status: string; admittedAt: null }; data: { status: "CANCELLED"; cancellationKey: string; cancelledAt: Date; version: { increment: number } } }) => {
          const eligible = inventory.filter((seat) => seat.eventId === where.eventId
            && where.id.in.includes(seat.id)
            && seat.status === where.status
            && seat.admittedAt === where.admittedAt);
          eligible.forEach((seat) => Object.assign(seat, data, { version: seat.version + data.version.increment }));
          return { count: eligible.length };
        }),
      },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventSeatCancellationService(db as never, {} as never, () => now);

    const results = await Promise.allSettled([
      service.cancelSoldSeats({ ...input, seatIds: ["seat-1"], cancellationKey: "cancel-a", requestId: "request-a" }),
      service.cancelSoldSeats({ ...input, seatIds: ["seat-1"], cancellationKey: "cancel-b", requestId: "request-b" }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")[0]).toMatchObject({ reason: expect.objectContaining({ message: "SEAT_CANCELLATION_CONFLICT" }) });
    expect(inventory).toEqual([expect.objectContaining({ status: "CANCELLED", cancellationKey: expect.stringMatching(/^cancel-[ab]$/), version: 1 })]);

    await expect(service.cancelSoldSeats({ ...input, seatIds: ["seat-1"], cancellationKey: inventory[0].cancellationKey!, requestId: "replay-request" }))
      .resolves.toEqual({ eventId: "event-1", seatIds: ["seat-1"], cancellationKey: inventory[0].cancellationKey, replayed: true });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(2);
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledTimes(1);
  });

  it("rejects a blank cancellation request ID before opening a transaction", () => {
    const { db, service } = fixture();

    expect(() => service.cancelSoldSeats({ ...input, requestId: "   " })).toThrow("SEAT_CANCELLATION_REQUEST_REQUIRED");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects blank or noncanonical EventSeat identities before authorization or a transaction begins", () => {
    const { db, service } = fixture();

    expect(() => service.cancelSoldSeats({ ...input, seatIds: ["seat-1", "  "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(() => service.cancelSoldSeats({ ...input, seatIds: ["seat-1", " seat-2 "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(authorizePrimaryEvent).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects blank or noncanonical refund identities before they can become cancellation replay evidence", () => {
    const { db, service } = fixture();

    expect(() => service.cancelSoldSeats({ ...input, refundId: "   " })).toThrow("SEAT_CANCELLATION_REFUND_ID_INVALID");
    expect(() => service.cancelSoldSeats({ ...input, refundId: " refund-1 " })).toThrow("SEAT_CANCELLATION_REFUND_ID_INVALID");

    expect(authorizePrimaryEvent).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("fails closed for a mixed held/already-admitted selection without mutation", async () => {
    const { tx, service } = fixture([{ ...sold("seat-1"), admittedAt: now }, sold("seat-2")]);

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed when a prior cancellation uses a different cancellation key", async () => {
    const seats = ["seat-1", "seat-2"].map((id) => ({ id, eventId: "event-1", status: "CANCELLED" as const, admittedAt: null, cancellationKey: "cancel-prior" }));
    const { tx, service } = fixture(seats);

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_NOT_ALLOWED");

    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed on a partial conditional cancellation without audit/outbox evidence", async () => {
    const { tx, service } = fixture([sold("seat-1"), sold("seat-2")], 1);

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_CONFLICT");

    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "SOLD", admittedAt: null }),
    }));
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects a mixed sold/non-sold selection atomically before inventory or audit mutation", async () => {
    const { tx, service } = fixture([sold("seat-1"), { ...sold("seat-2"), status: "HELD" }]);

    await expect(service.cancelSoldSeats(input)).rejects.toThrow("SEAT_CANCELLATION_CONFLICT");

    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });
});
