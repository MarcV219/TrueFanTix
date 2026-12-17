jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { PrimaryEventSeatAdmissionLifecycleService } from "@/lib/primary/seat-admission-lifecycle-service";

const input = {
  organizerId: "organizer-1",
  eventId: "event-1",
  layoutSnapshotId: "snapshot-1",
  buyerUserId: "buyer-1",
  orderId: "order-1",
  orderLineId: "line-1",
  eventSeatId: "seat-1",
  admissionTicketId: "ticket-1",
  requestId: "lifecycle-1",
};

function fixture() {
  const tx = {
    primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(null) },
    primaryOrder: { findFirst: jest.fn().mockResolvedValue({ id: "order-1" }) },
    primaryEventSeatInventory: { findFirst: jest.fn().mockResolvedValue({ id: "seat-1" }) },
    primaryAdmissionTicket: { findFirst: jest.fn().mockResolvedValue({ id: "ticket-1" }) },
    primaryEventSeatLifecycleLink: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: "link-1" }) },
  };
  const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatAdmissionLifecycleService(db as never, {} as never) };
}

describe("paid event-seat admission lifecycle contract", () => {
  beforeEach(() => jest.clearAllMocks());

  it("durably links a SOLD snapshot-scoped seat to its matching issued ticket", async () => {
    const { tx, db, service } = fixture();
    const { requestId: _requestId, ...payload } = input;

    await expect(service.link(input)).resolves.toMatchObject({ ...payload, linkId: "link-1", replayed: false });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({
      id: "seat-1", layoutSnapshotId: "snapshot-1", status: "SOLD",
    }), select: { id: true } });
    expect(tx.primaryAdmissionTicket.findFirst).toHaveBeenCalledWith({ where: expect.objectContaining({
      id: "ticket-1", orderId: "order-1", orderLineId: "line-1", status: "ISSUED",
    }), select: { id: true } });
    expect(tx.primaryEventSeatLifecycleLink.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventSeatId: "seat-1", admissionTicketId: "ticket-1" }) });
    expect(tx.primaryEventSeatLifecycleLink.create).toHaveBeenCalledWith({ data: expect.not.objectContaining({ buyerUserId: expect.anything() }) });
    expect(tx.primaryEventSeatLifecycleLink.create).toHaveBeenCalledWith({ data: expect.not.objectContaining({ orderId: expect.anything() }) });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "EVENT_SEAT_ADMISSION_LINKED" }));
  });

  it("replays the identical durable link without another link or audit mutation", async () => {
    const { tx, service } = fixture();
    const { requestId: _requestId, ...payload } = input;
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: payload });

    await expect(service.link(input)).resolves.toEqual({ ...payload, replayed: true });

    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays the same lifecycle identity after PostgreSQL JSON storage changes key order", async () => {
    const { tx, service } = fixture();
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: {
      admissionTicketId: input.admissionTicketId, eventSeatId: input.eventSeatId, orderLineId: input.orderLineId,
      orderId: input.orderId, buyerUserId: input.buyerUserId, layoutSnapshotId: input.layoutSnapshotId,
      eventId: input.eventId, organizerId: input.organizerId,
    } });

    await expect(service.link(input)).resolves.toMatchObject({ eventSeatId: input.eventSeatId, admissionTicketId: input.admissionTicketId, replayed: true });
  });

  it("retries a concurrent durable-link collision and converges to its matching replay", async () => {
    const { tx, db, service } = fixture();
    const { requestId: _requestId, ...payload } = input;
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error("unique constraint"), { code: "P2002" }));
    tx.primaryOutboxMessage.findUnique.mockResolvedValueOnce({ payloadJson: payload });

    await expect(service.link(input)).resolves.toEqual({ ...payload, replayed: true });

    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails with a stable error after exhausting transient lifecycle-link retries", async () => {
    const { db, service } = fixture();
    db.$transaction.mockRejectedValue(Object.assign(new Error("serialization failure"), { code: "P2034" }));

    await expect(service.link(input)).rejects.toThrow("SEAT_LIFECYCLE_RETRY_EXHAUSTED");

    expect(db.$transaction).toHaveBeenCalledTimes(5);
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("exhausts repeated P2002 collisions when no lifecycle replay receipt becomes visible", async () => {
    const { tx, db, service } = fixture();
    db.$transaction.mockRejectedValue(Object.assign(new Error("unique constraint"), { code: "P2002" }));

    await expect(service.link(input)).rejects.toThrow("SEAT_LIFECYCLE_RETRY_EXHAUSTED");

    expect(db.$transaction).toHaveBeenCalledTimes(5);
    expect(tx.primaryOutboxMessage.findUnique).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it.each([
    ["non-sold seat", "primaryEventSeatInventory"],
    ["ticket/order mismatch", "primaryAdmissionTicket"],
  ])("rejects a %s without creating a durable link", async (_reason, missing) => {
    const { tx, service } = fixture();
    if (missing === "primaryEventSeatInventory") tx.primaryEventSeatInventory.findFirst.mockResolvedValue(null);
    else tx.primaryAdmissionTicket.findFirst.mockResolvedValue(null);

    await expect(service.link(input)).rejects.toThrow(missing === "primaryEventSeatInventory" ? "SEAT_LIFECYCLE_SEAT_NOT_SOLD" : "SEAT_LIFECYCLE_TICKET_MISMATCH");

    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects an already-linked sold seat before creating a second ticket lifecycle link", async () => {
    const { tx, service } = fixture();
    tx.primaryEventSeatLifecycleLink.findUnique.mockResolvedValue({ id: "existing-link" });

    await expect(service.link({ ...input, admissionTicketId: "ticket-2" })).rejects.toThrow("SEAT_LIFECYCLE_ALREADY_LINKED");

    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects an already-linked ticket before the database uniqueness constraint must intervene", async () => {
    const { tx, service } = fixture();
    tx.primaryEventSeatLifecycleLink.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "existing-ticket-link" });

    await expect(service.link(input)).rejects.toThrow("SEAT_LIFECYCLE_ALREADY_LINKED");

    expect(tx.primaryEventSeatLifecycleLink.findUnique).toHaveBeenCalledWith({ where: { admissionTicketId: "ticket-1" }, select: { id: true } });
    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed when an idempotent replay changes ticket scope", async () => {
    const { tx, service } = fixture();
    const { requestId: _requestId, ...payload } = input;
    tx.primaryOutboxMessage.findUnique.mockResolvedValue({ payloadJson: payload });

    await expect(service.link({ ...input, admissionTicketId: "ticket-2" })).rejects.toThrow("SEAT_LIFECYCLE_IDEMPOTENCY_CONFLICT");

    expect(tx.primaryEventSeatLifecycleLink.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("rejects a blank lifecycle request ID before opening an idempotency transaction", () => {
    const { db, service } = fixture();

    expect(() => service.link({ ...input, requestId: "   " })).toThrow("SEAT_LIFECYCLE_REQUEST_REQUIRED");

    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
