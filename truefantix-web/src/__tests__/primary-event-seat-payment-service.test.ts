jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { PrimaryEventSeatPaymentService } from "@/lib/primary/seat-payment-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const input = { actorUserId: "user-1", organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", orderId: "order-1", paymentAttemptId: "payment-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1", requestId: "request-1" };

function fixture(changedCount = 2) {
  const tx = { primaryOrder: { findFirst: jest.fn().mockResolvedValue({ id: "order-1" }) }, primaryPaymentAttempt: { findFirst: jest.fn().mockResolvedValue({ id: "payment-1" }) }, primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(null) }, primaryEventSeatInventory: { updateMany: jest.fn().mockResolvedValue({ count: changedCount }) } };
  const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>, _options: unknown) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatPaymentService(db as never, {} as never, () => now) };
}

describe("primary event-seat payment finalization", () => {
  beforeEach(() => jest.clearAllMocks());

  it("atomically marks an unexpired matching hold SOLD and records an outbox-backed audit", async () => {
    const { tx, db, service } = fixture();

    await expect(service.finalizeHeldSeats(input)).resolves.toEqual({ eventId: "event-1", orderId: "order-1", seatIds: ["seat-1", "seat-2"], soldCount: 2, replayed: false });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-1", "seat-2"] }, status: "HELD", holdToken: "hold-1", holdExpiresAt: { gt: now } },
      data: { status: "SOLD", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "EVENT_SEATS_SOLD", topic: "primary.event-seat.sold", payload: expect.objectContaining({ orderId: "order-1", seatIds: ["seat-1", "seat-2"] }) }));
  });

  it("retries a serializable finalization conflict so the persisted receipt can be replayed", async () => {
    const { tx, db, service } = fixture();
    const serializationFailure = Object.assign(new Error("serialization failure"), { code: "P2034" });
    db.$transaction
      .mockRejectedValueOnce(serializationFailure)
      .mockImplementationOnce((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx));

    await expect(service.finalizeHeldSeats(input)).resolves.toMatchObject({ soldCount: 2, replayed: false });
    expect(db.$transaction).toHaveBeenCalledTimes(2);
  });

  it("fails closed with a stable error after exhausting serializable finalization retries", async () => {
    const { db, service } = fixture();
    const serializationFailure = Object.assign(new Error("serialization failure"), { code: "P2034" });
    db.$transaction.mockRejectedValue(serializationFailure);

    await expect(service.finalizeHeldSeats(input)).rejects.toThrow("SEAT_FINALIZATION_RETRY_EXHAUSTED");
    expect(db.$transaction).toHaveBeenCalledTimes(5);
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it.each(["expired", "released", "mismatched hold token"])("rejects a %s hold before audit/outbox mutation", async () => {
    const { tx, service } = fixture(0);

    await expect(service.finalizeHeldSeats(input)).rejects.toThrow("SEAT_HOLD_NOT_PAYABLE");
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", id: { in: ["seat-1", "seat-2"] }, status: "HELD", holdToken: "hold-1", holdExpiresAt: { gt: now } },
      data: { status: "SOLD", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects duplicate seat identifiers without starting a transaction", async () => {
    const { db, service } = fixture();

    expect(() => service.finalizeHeldSeats({ ...input, seatIds: ["seat-1", "seat-1"] })).toThrow("DUPLICATE_SEAT_SELECTION");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects blank or noncanonical EventSeat identities without starting a transaction", () => {
    const { db, service } = fixture();

    expect(() => service.finalizeHeldSeats({ ...input, seatIds: ["seat-1", "  "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(() => service.finalizeHeldSeats({ ...input, seatIds: ["seat-1", " seat-2 "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a blank finalization request ID without starting a transaction", () => {
    const { db, service } = fixture();

    expect(() => service.finalizeHeldSeats({ ...input, requestId: "  " })).toThrow("SEAT_FINALIZATION_REQUEST_REQUIRED");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("fails closed before inventory mutation when the paid order or successful payment is outside the buyer scope", async () => {
    const { tx, service } = fixture();
    tx.primaryPaymentAttempt.findFirst.mockResolvedValue(null);
    await expect(service.finalizeHeldSeats(input)).rejects.toThrow("SEAT_PAYMENT_NOT_PAYABLE");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays a matching persisted finalization without a second inventory mutation", async () => {
    const { tx, service } = fixture();
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", orderId: "order-1", paymentAttemptId: "payment-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1" } });
    await expect(service.finalizeHeldSeats(input)).resolves.toEqual({ eventId: "event-1", orderId: "order-1", seatIds: ["seat-1", "seat-2"], soldCount: 2, replayed: true });
    expect(tx.primaryOrder.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed when a replayed finalization request changes its hold scope", async () => {
    const { tx, service } = fixture();
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", orderId: "order-1", paymentAttemptId: "payment-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1" } });

    await expect(service.finalizeHeldSeats({ ...input, holdToken: "hold-2" })).rejects.toThrow("SEAT_FINALIZATION_IDEMPOTENCY_CONFLICT");
    expect(tx.primaryOrder.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed when a replayed finalization request changes its layout snapshot", async () => {
    const { tx, service } = fixture();
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", orderId: "order-1", paymentAttemptId: "payment-1", seatIds: ["seat-1", "seat-2"], holdToken: "hold-1" } });

    await expect(service.finalizeHeldSeats({ ...input, layoutSnapshotId: "snapshot-2" })).rejects.toThrow("SEAT_FINALIZATION_IDEMPOTENCY_CONFLICT");

    expect(tx.primaryOrder.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });
});
