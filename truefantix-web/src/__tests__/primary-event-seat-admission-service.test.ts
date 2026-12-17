jest.mock("@/lib/primary/authorization", () => ({ authorizePrimaryEvent: jest.fn().mockResolvedValue({}) }));
jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { authorizePrimaryEvent } from "@/lib/primary/authorization";
import { PrimaryEventSeatAdmissionService } from "@/lib/primary/seat-admission-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const input = { actor: { id: "scanner-1", role: "USER" as const }, organizerId: "org-1", eventId: "event-1", seatIds: ["seat-1", "seat-2"], requestId: "scan-1" };

function fixture(changedCount = 2, replayPayload: unknown = null) {
  const tx = {
    primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(replayPayload === null ? null : { payloadJson: replayPayload }) },
    primaryEventSeatInventory: { updateMany: jest.fn().mockResolvedValue({ count: changedCount }) },
  };
  const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>, _options: unknown) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatAdmissionService(db as never, {} as never, () => now) };
}

describe("primary event-seat admission scans", () => {
  beforeEach(() => jest.clearAllMocks());

  it("authorizes scanner access, marks SOLD seats admitted, and records audit/outbox evidence", async () => {
    const { tx, db, service } = fixture();

    await expect(service.admitSoldSeats(input)).resolves.toEqual({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], admittedAt: now, replayed: false });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(authorizePrimaryEvent).toHaveBeenCalledWith(expect.objectContaining({ allowedRoles: ["OWNER", "EVENT_MANAGER", "SCANNER"], allowPlatformAdmin: false }));
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({
      where: { eventId: "event-1", id: { in: ["seat-1", "seat-2"] }, status: "SOLD", admittedAt: null },
      data: { admittedAt: now, version: { increment: 1 } },
    });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "EVENT_SEATS_ADMITTED", topic: "primary.event-seat.admitted" }));
  });

  it("fails closed on already admitted or non-sold seats without audit/outbox mutation", async () => {
    const { service } = fixture(1);

    await expect(service.admitSoldSeats(input)).rejects.toThrow("SEAT_NOT_ADMISSIBLE");
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays a matching persisted scan without a second inventory or audit mutation", async () => {
    const { tx, service } = fixture(2, { organizerId: "org-1", eventId: "event-1", actorUserId: "scanner-1", seatIds: ["seat-1", "seat-2"], admittedAt: now.toISOString() });

    await expect(service.admitSoldSeats(input)).resolves.toEqual({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], admittedAt: now, replayed: true });
    expect(tx.primaryOutboxMessage.findUnique).toHaveBeenCalledWith({ where: { idempotencyKey: "scan-1:event-seats-admitted" }, select: { payloadJson: true } });
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed when a scan request ID is replayed for a different seat scope", async () => {
    const { tx, service } = fixture(2, { organizerId: "org-1", eventId: "event-1", actorUserId: "scanner-1", seatIds: ["seat-1"], admittedAt: now.toISOString() });

    await expect(service.admitSoldSeats(input)).rejects.toThrow("SEAT_ADMISSION_IDEMPOTENCY_CONFLICT");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects a durable scan replay from a different scanner before reserved-seat inventory mutation", async () => {
    const { tx, service } = fixture(2, { organizerId: "org-1", eventId: "event-1", actorUserId: "scanner-1", seatIds: ["seat-1", "seat-2"], admittedAt: now.toISOString() });

    await expect(service.admitSoldSeats({ ...input, actor: { id: "scanner-2", role: "USER" } })).rejects.toThrow("SEAT_ADMISSION_IDEMPOTENCY_CONFLICT");

    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects duplicate seat identifiers before a transaction begins", () => {
    const { db, service } = fixture();

    expect(() => service.admitSoldSeats({ ...input, seatIds: ["seat-1", "seat-1"] })).toThrow("DUPLICATE_SEAT_SELECTION");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects blank or padded EventSeat identities before scanner authorization or a transaction begins", () => {
    const { db, service } = fixture();

    expect(() => service.admitSoldSeats({ ...input, seatIds: ["seat-1", "  "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(() => service.admitSoldSeats({ ...input, seatIds: ["seat-1", " seat-2 "] })).toThrow("SEAT_SELECTION_REQUIRED");
    expect(authorizePrimaryEvent).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a blank scan request ID before a transaction begins", () => {
    const { db, service } = fixture();

    expect(() => service.admitSoldSeats({ ...input, requestId: "  " })).toThrow("SEAT_ADMISSION_REQUEST_REQUIRED");
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
