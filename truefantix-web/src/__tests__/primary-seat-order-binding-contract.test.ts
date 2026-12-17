jest.mock("@/lib/primary/audit-outbox", () => ({
  recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}),
}));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { PrimaryEventSeatPaymentService } from "@/lib/primary/seat-payment-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const input = {
  actorUserId: "buyer-1",
  organizerId: "organizer-1",
  eventId: "event-1",
  layoutSnapshotId: "snapshot-1",
  orderId: "order-1",
  paymentAttemptId: "payment-1",
  seatIds: ["seat-1"],
  holdToken: "hold-1",
  requestId: "finalize-1",
};

function fixture(seat: { status: "HELD" | "AVAILABLE"; holdToken: string | null; holdExpiresAt: Date | null }) {
  const state = { version: 0, ...seat };
  const tx = {
    primaryOrder: { findFirst: jest.fn().mockResolvedValue({ id: "order-1" }) },
    primaryPaymentAttempt: { findFirst: jest.fn().mockResolvedValue({ id: "payment-1" }) },
    primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(null) },
    primaryEventSeatInventory: {
      updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: any; data: any }) => {
        const payable = where.eventId === "event-1"
          && where.id.in.length === 1 && where.id.in[0] === "seat-1"
          && state.status === where.status
          && state.holdToken === where.holdToken
          && state.holdExpiresAt !== null && state.holdExpiresAt > where.holdExpiresAt.gt;
        if (!payable) return { count: 0 };
        Object.assign(state, data, data.version?.increment ? { version: state.version + data.version.increment } : {});
        return { count: 1 };
      }),
    },
  };
  const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { state, tx, db, service: new PrimaryEventSeatPaymentService(db as never, {} as never, () => now) };
}

describe("held seat order-binding contract", () => {
  beforeEach(() => jest.clearAllMocks());

  it("binds an exact active hold to the paid buyer order by selling it once", async () => {
    const { state, tx, db, service } = fixture({ status: "HELD", holdToken: "hold-1", holdExpiresAt: new Date("2026-12-12T12:05:00.000Z") });

    await expect(service.finalizeHeldSeats(input)).resolves.toEqual({
      eventId: "event-1", orderId: "order-1", seatIds: ["seat-1"], soldCount: 1, replayed: false,
    });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryOrder.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({
      id: "order-1", eventId: "event-1", buyerUserId: "buyer-1", status: "PAID",
    }), select: { id: true } });
    expect(state).toEqual({ status: "SOLD", holdToken: null, holdExpiresAt: null, version: 1 });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-1"] }, status: "HELD", holdToken: "hold-1", holdExpiresAt: { gt: now } },
      data: { status: "SOLD", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      action: "EVENT_SEATS_SOLD",
      payload: expect.objectContaining({ orderId: "order-1", paymentAttemptId: "payment-1", seatIds: ["seat-1"], holdToken: "hold-1" }),
    }));
  });

  it.each([
    ["non-held", { status: "AVAILABLE" as const, holdToken: null, holdExpiresAt: null }],
    ["expired", { status: "HELD" as const, holdToken: "hold-1", holdExpiresAt: new Date("2026-12-12T11:59:00.000Z") }],
  ])("rejects %s seats before creating an order-bound audit record", async (_kind, seat) => {
    const { state, tx, service } = fixture(seat);

    await expect(service.finalizeHeldSeats(input)).rejects.toThrow("SEAT_HOLD_NOT_PAYABLE");

    expect(state).toEqual({ ...seat, version: 0 });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledTimes(1);
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails before seat mutation when the payment is not tied to the paid buyer order", async () => {
    const { state, tx, service } = fixture({ status: "HELD", holdToken: "hold-1", holdExpiresAt: new Date("2026-12-12T12:05:00.000Z") });
    tx.primaryPaymentAttempt.findFirst.mockResolvedValue(null);

    await expect(service.finalizeHeldSeats(input)).rejects.toThrow("SEAT_PAYMENT_NOT_PAYABLE");

    expect(state.status).toBe("HELD");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });
});
