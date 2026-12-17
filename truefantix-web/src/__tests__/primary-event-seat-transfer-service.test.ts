jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));

import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { PrimaryEventSeatTransferService } from "@/lib/primary/seat-transfer-service";

const now = new Date("2026-12-13T12:00:00.000Z");
const input = { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", eventSeatId: "seat-1", actorUserId: "buyer-1", recipientUserId: "buyer-2", recipientTicketId: "ticket-2", requestId: "transfer-1" };

function fixture(options: { replay?: unknown; lifecycle?: unknown; assignmentCount?: number; versionCount?: number; recipientLinked?: boolean } = {}) {
  const lifecycle = options.lifecycle === undefined ? { eventSeatId: "seat-1", organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", admissionTicketId: "ticket-1", orderLineId: "line-1", refundId: null } : options.lifecycle;
  const tx = {
    primaryOutboxMessage: { findUnique: jest.fn().mockResolvedValue(options.replay === undefined ? null : { payloadJson: options.replay }) },
    primaryEventSeatLifecycleLink: { findUnique: jest.fn().mockImplementation(({ where }: { where: { eventSeatId?: string; admissionTicketId?: string } }) => Promise.resolve(where.eventSeatId ? lifecycle : (options.recipientLinked ? { id: "other-link" } : null))), update: jest.fn().mockResolvedValue({}) },
    primaryEventSeatAssignment: { findUnique: jest.fn().mockResolvedValue({ eventSeatId: "seat-1", organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", currentHolderUserId: "buyer-1", activeTicketId: "ticket-1", lockedAt: null }), updateMany: jest.fn().mockResolvedValue({ count: options.assignmentCount ?? 1 }) },
    primaryEventSeatInventory: { findFirst: jest.fn().mockResolvedValue({ id: "seat-1", status: "SOLD", admittedAt: null, version: 4 }), updateMany: jest.fn().mockResolvedValue({ count: options.versionCount ?? 1 }) },
    primaryAdmissionTicket: { findFirst: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(where.id === "ticket-1" ? { id: "ticket-1", orderLineId: "line-1" } : { id: "ticket-2", orderLineId: "line-2" })), update: jest.fn().mockResolvedValue({}) },
    primaryEventSeatTransferHistory: { create: jest.fn().mockResolvedValue({}) },
  };
  const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>, _options: unknown) => callback(tx)) };
  return { tx, db, service: new PrimaryEventSeatTransferService(db as never, {} as never, () => now) };
}

describe("primary event-seat transfer", () => {
  beforeEach(() => jest.clearAllMocks());

  it("atomically rebinds only the exact lifecycle-linked seat scope, invalidates the prior ticket, and versions inventory", async () => {
    const { tx, db, service } = fixture();
    await expect(service.transfer(input)).resolves.toEqual({ eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: false });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatAssignment.updateMany).toHaveBeenCalledWith({ where: { eventSeatId: "seat-1", organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", currentHolderUserId: "buyer-1", activeTicketId: "ticket-1" }, data: { currentHolderUserId: "buyer-2", activeTicketId: "ticket-2" } });
    expect(tx.primaryEventSeatInventory.updateMany).toHaveBeenCalledWith({ where: { id: "seat-1", organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", status: "SOLD", admittedAt: null, version: 4 }, data: { version: { increment: 1 } } });
    expect(tx.primaryEventSeatLifecycleLink.update).toHaveBeenCalledWith({ where: { eventSeatId: "seat-1" }, data: { admissionTicketId: "ticket-2", orderLineId: "line-2" } });
    expect(tx.primaryAdmissionTicket.update).toHaveBeenCalledWith({ where: { id: "ticket-1" }, data: { status: "VOIDED", voidedAt: now, voidReason: "RESERVED_SEAT_TRANSFERRED" } });
    expect(tx.primaryEventSeatTransferHistory.create).toHaveBeenCalledWith({ data: { eventSeatId: "seat-1", fromUserId: "buyer-1", toUserId: "buyer-2", priorTicketId: "ticket-1", newTicketId: "ticket-2", requestKey: "transfer-1:event-seat-transferred" } });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: "EVENT_SEAT_TRANSFERRED", topic: "primary.event-seat.transferred" }));
  });

  it("replays the same transfer without a second lifecycle, ticket, or inventory mutation", async () => {
    const replay = { newTicketId: "ticket-2", priorTicketId: "ticket-1", recipientTicketId: input.recipientTicketId, recipientUserId: input.recipientUserId, actorUserId: input.actorUserId, eventSeatId: input.eventSeatId, layoutSnapshotId: input.layoutSnapshotId, eventId: input.eventId, organizerId: input.organizerId };
    const { tx, service } = fixture({ replay });
    await expect(service.transfer(input)).resolves.toEqual({ eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: true });
    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatLifecycleLink.update).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.update).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatTransferHistory.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("short-circuits a verified transfer replay before reading reserved-seat lifecycle state", async () => {
    const replay = { newTicketId: "ticket-2", priorTicketId: "ticket-1", recipientTicketId: input.recipientTicketId, recipientUserId: input.recipientUserId, actorUserId: input.actorUserId, eventSeatId: input.eventSeatId, layoutSnapshotId: input.layoutSnapshotId, eventId: input.eventId, organizerId: input.organizerId };
    const { tx, service } = fixture({ replay });

    await expect(service.transfer(input)).resolves.toEqual({ eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: true });

    expect(tx.primaryEventSeatLifecycleLink.findUnique).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatAssignment.findUnique).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatTransferHistory.create).not.toHaveBeenCalled();
  });

  it("fails closed when a request key is replayed for a different recipient scope", async () => {
    const { tx, service } = fixture({ replay: { ...input, recipientUserId: "buyer-3", priorTicketId: "ticket-1", newTicketId: "ticket-2" } });
    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_IDEMPOTENCY_CONFLICT");
    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
  });

  it("fails closed when a persisted transfer audit payload substitutes the recipient ticket", async () => {
    const { tx, service } = fixture({ replay: { ...input, priorTicketId: "ticket-1", newTicketId: "ticket-forged" } });

    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_IDEMPOTENCY_CONFLICT");

    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatLifecycleLink.update).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.update).not.toHaveBeenCalled();
  });

  it("rejects a ticket-only/GA path with no EventSeat lifecycle link without mutation", async () => {
    const { tx, service } = fixture({ lifecycle: null });
    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_LIFECYCLE_MISSING");
    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.update).not.toHaveBeenCalled();
  });

  it("rejects a foreign lifecycle identity before reading or mutating downstream transfer state", async () => {
    const { tx, service } = fixture({ lifecycle: { eventSeatId: "seat-1", organizerId: "org-other", eventId: "event-1", layoutSnapshotId: "snapshot-1", admissionTicketId: "ticket-1", orderLineId: "line-1", refundId: null } });

    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_LIFECYCLE_MISSING");

    expect(tx.primaryEventSeatAssignment.findUnique).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatLifecycleLink.update).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatTransferHistory.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("fails closed if another transition changes the exact seat assignment first", async () => {
    const { tx, service } = fixture({ assignmentCount: 0 });
    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_CONCURRENT_MODIFICATION");
    expect(tx.primaryEventSeatInventory.updateMany).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatLifecycleLink.update).not.toHaveBeenCalled();
  });

  it("fails closed if another transition changes the exact seat version after reassignment", async () => {
    const { tx, service } = fixture({ versionCount: 0 });

    await expect(service.transfer(input)).rejects.toThrow("SEAT_TRANSFER_CONCURRENT_MODIFICATION");

    expect(tx.primaryEventSeatLifecycleLink.update).not.toHaveBeenCalled();
    expect(tx.primaryAdmissionTicket.update).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatTransferHistory.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("requires the active holder to authorize the transfer", async () => {
    const { tx, service } = fixture();
    await expect(service.transfer({ ...input, actorUserId: "buyer-other" })).rejects.toThrow("SEAT_TRANSFER_NOT_AUTHORIZED");
    expect(tx.primaryEventSeatAssignment.updateMany).not.toHaveBeenCalled();
  });
});
