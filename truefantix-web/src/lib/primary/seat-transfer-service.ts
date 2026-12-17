import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";
import { requireTransferableSeat } from "./seat-transfer-policy";

type LifecycleLink = { eventSeatId: string; organizerId: string; eventId: string; layoutSnapshotId: string; admissionTicketId: string; orderLineId: string; refundId: string | null };
type SeatAssignment = { eventSeatId: string; organizerId: string; eventId: string; layoutSnapshotId: string; currentHolderUserId: string; activeTicketId: string; lockedAt: Date | null };
type EventSeat = { id: string; status: "SOLD" | "CANCELLED" | "HELD"; admittedAt: Date | null; version: number };
type AdmissionTicket = { id: string; orderLineId: string };

type SeatTransferTx = {
  primaryOutboxMessage: { findUnique(args: object): Promise<{ payloadJson: unknown } | null> };
  primaryEventSeatLifecycleLink: {
    findUnique(args: object): Promise<LifecycleLink | { id: string } | null>;
    update(args: object): Promise<unknown>;
  };
  primaryEventSeatAssignment: {
    findUnique(args: object): Promise<SeatAssignment | null>;
    updateMany(args: object): Promise<{ count: number }>;
  };
  primaryEventSeatInventory: {
    findFirst(args: object): Promise<EventSeat | null>;
    updateMany(args: object): Promise<{ count: number }>;
  };
  primaryAdmissionTicket: {
    findFirst(args: object): Promise<AdmissionTicket | null>;
    update(args: object): Promise<unknown>;
  };
  primaryEventSeatTransferHistory: { create(args: object): Promise<unknown> };
};

type SeatTransferDb = {
  $transaction<T>(fn: (tx: SeatTransferTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};

type TransferInput = {
  organizerId: string;
  eventId: string;
  layoutSnapshotId: string;
  eventSeatId: string;
  actorUserId: string;
  recipientUserId: string;
  recipientTicketId: string;
  requestId: string;
};

function clean(value: string) {
  const normalized = value.trim();
  if (!normalized) throw new PrimaryDomainError("SEAT_TRANSFER_INVALID_SCOPE");
  return normalized;
}

function requestScope(input: TransferInput) {
  return {
    organizerId: clean(input.organizerId),
    eventId: clean(input.eventId),
    layoutSnapshotId: clean(input.layoutSnapshotId),
    eventSeatId: clean(input.eventSeatId),
    actorUserId: clean(input.actorUserId),
    recipientUserId: clean(input.recipientUserId),
    recipientTicketId: clean(input.recipientTicketId),
  };
}

function matchingReplay(payload: unknown, scope: ReturnType<typeof requestScope>) {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return Object.entries(scope).every(([key, value]) => candidate[key] === value)
    && typeof candidate.priorTicketId === "string"
    && candidate.newTicketId === scope.recipientTicketId;
}

/** Transfers one paid, unadmitted reserved seat to a pre-issued recipient ticket. */
export class PrimaryEventSeatTransferService {
  constructor(private readonly db: SeatTransferDb, private readonly capability: PrimaryPreflightCapability, private readonly clock: () => Date = () => new Date()) {}

  transfer(input: TransferInput) {
    const scope = requestScope(input);
    const requestId = clean(input.requestId);
    const idempotencyKey = `${requestId}:event-seat-transferred`;
    return this.db.$transaction(async (tx) => {
      const replay = await tx.primaryOutboxMessage.findUnique({ where: { idempotencyKey }, select: { payloadJson: true } });
      if (replay) {
        if (!matchingReplay(replay.payloadJson, scope)) throw new PrimaryDomainError("SEAT_TRANSFER_IDEMPOTENCY_CONFLICT");
        const payload = replay.payloadJson as Record<string, string>;
        return { eventSeatId: scope.eventSeatId, priorTicketId: payload.priorTicketId, newTicketId: payload.newTicketId, replayed: true };
      }

      const link = await tx.primaryEventSeatLifecycleLink.findUnique({
        where: { eventSeatId: scope.eventSeatId },
        select: { eventSeatId: true, organizerId: true, eventId: true, layoutSnapshotId: true, admissionTicketId: true, orderLineId: true, refundId: true },
      });
      if (!link || !("admissionTicketId" in link) || link.organizerId !== scope.organizerId || link.eventId !== scope.eventId || link.layoutSnapshotId !== scope.layoutSnapshotId) {
        throw new PrimaryDomainError("SEAT_TRANSFER_LIFECYCLE_MISSING");
      }
      const assignment = await tx.primaryEventSeatAssignment.findUnique({
        where: { eventSeatId: scope.eventSeatId },
        select: { eventSeatId: true, organizerId: true, eventId: true, layoutSnapshotId: true, currentHolderUserId: true, activeTicketId: true, lockedAt: true },
      });
      if (!assignment || assignment.organizerId !== scope.organizerId || assignment.eventId !== scope.eventId || assignment.layoutSnapshotId !== scope.layoutSnapshotId || assignment.activeTicketId !== link.admissionTicketId) {
        throw new PrimaryDomainError("SEAT_TRANSFER_ASSIGNMENT_MISMATCH");
      }
      const seat = await tx.primaryEventSeatInventory.findFirst({
        where: { id: scope.eventSeatId, organizerId: scope.organizerId, eventId: scope.eventId, layoutSnapshotId: scope.layoutSnapshotId },
        select: { id: true, status: true, admittedAt: true, version: true },
      });
      if (!seat) throw new PrimaryDomainError("SEAT_TRANSFER_SEAT_NOT_FOUND");
      const { fromUserId, toUserId } = requireTransferableSeat({
        status: seat.status,
        admittedAt: seat.admittedAt,
        refundLocked: Boolean(link.refundId || assignment.lockedAt),
        currentHolderUserId: assignment.currentHolderUserId,
        senderUserId: scope.actorUserId,
        recipientUserId: scope.recipientUserId,
      });
      const priorTicket = await tx.primaryAdmissionTicket.findFirst({
        where: { id: link.admissionTicketId, organizerId: scope.organizerId, eventId: scope.eventId, buyerUserId: fromUserId, orderLineId: link.orderLineId, status: "ISSUED" },
        select: { id: true, orderLineId: true },
      });
      if (!priorTicket) throw new PrimaryDomainError("SEAT_TRANSFER_PRIOR_TICKET_MISMATCH");
      const recipientLink = await tx.primaryEventSeatLifecycleLink.findUnique({ where: { admissionTicketId: scope.recipientTicketId }, select: { id: true } });
      if (recipientLink) throw new PrimaryDomainError("SEAT_TRANSFER_RECIPIENT_ALREADY_LINKED");
      const recipientTicket = await tx.primaryAdmissionTicket.findFirst({
        where: { id: scope.recipientTicketId, organizerId: scope.organizerId, eventId: scope.eventId, buyerUserId: toUserId, status: "ISSUED", order: { is: { status: "PAID" } } },
        select: { id: true, orderLineId: true },
      });
      if (!recipientTicket) throw new PrimaryDomainError("SEAT_TRANSFER_RECIPIENT_TICKET_MISMATCH");

      const reassigned = await tx.primaryEventSeatAssignment.updateMany({
        where: {
          eventSeatId: scope.eventSeatId,
          organizerId: scope.organizerId,
          eventId: scope.eventId,
          layoutSnapshotId: scope.layoutSnapshotId,
          currentHolderUserId: fromUserId,
          activeTicketId: priorTicket.id,
        },
        data: { currentHolderUserId: toUserId, activeTicketId: recipientTicket.id },
      });
      if (reassigned.count !== 1) throw new PrimaryDomainError("SEAT_TRANSFER_CONCURRENT_MODIFICATION");
      const versioned = await tx.primaryEventSeatInventory.updateMany({
        where: { id: scope.eventSeatId, organizerId: scope.organizerId, eventId: scope.eventId, layoutSnapshotId: scope.layoutSnapshotId, status: "SOLD", admittedAt: null, version: seat.version },
        data: { version: { increment: 1 } },
      });
      if (versioned.count !== 1) throw new PrimaryDomainError("SEAT_TRANSFER_CONCURRENT_MODIFICATION");
      await tx.primaryEventSeatLifecycleLink.update({ where: { eventSeatId: scope.eventSeatId }, data: { admissionTicketId: recipientTicket.id, orderLineId: recipientTicket.orderLineId } });
      await tx.primaryAdmissionTicket.update({ where: { id: priorTicket.id }, data: { status: "VOIDED", voidedAt: this.clock(), voidReason: "RESERVED_SEAT_TRANSFERRED" } });
      await tx.primaryEventSeatTransferHistory.create({ data: { eventSeatId: scope.eventSeatId, fromUserId, toUserId, priorTicketId: priorTicket.id, newTicketId: recipientTicket.id, requestKey: idempotencyKey } });
      const payload = { ...scope, priorTicketId: priorTicket.id, newTicketId: recipientTicket.id };
      await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
        organizerId: scope.organizerId,
        eventId: scope.eventId,
        actorUserId: fromUserId,
        actorType: "USER",
        action: "EVENT_SEAT_TRANSFERRED",
        targetType: "PrimaryEventSeatAssignment",
        targetId: scope.eventSeatId,
        after: { eventId: scope.eventId },
        requestId,
        topic: "primary.event-seat.transferred",
        payload,
        idempotencyKey,
      });
      return { eventSeatId: scope.eventSeatId, priorTicketId: priorTicket.id, newTicketId: recipientTicket.id, replayed: false };
    }, { isolationLevel: "Serializable" });
  }
}
