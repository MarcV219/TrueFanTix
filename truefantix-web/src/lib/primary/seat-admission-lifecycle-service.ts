import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type SeatLifecycleTx = {
  primaryOutboxMessage: { findUnique(args: object): Promise<{ payloadJson: unknown } | null> };
  primaryOrder: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryEventSeatInventory: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryAdmissionTicket: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryEventSeatLifecycleLink: {
    findUnique(args: object): Promise<{ id: string } | null>;
    create(args: object): Promise<{ id: string }>;
  };
};

type SeatLifecycleDb = {
  $transaction<T>(fn: (tx: SeatLifecycleTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};

type LifecycleInput = {
  organizerId: string;
  eventId: string;
  layoutSnapshotId: string;
  buyerUserId: string;
  orderId: string;
  orderLineId: string;
  eventSeatId: string;
  admissionTicketId: string;
  requestId: string;
};

const identity = (input: LifecycleInput) => ({
  organizerId: input.organizerId,
  eventId: input.eventId,
  layoutSnapshotId: input.layoutSnapshotId,
  buyerUserId: input.buyerUserId,
  orderId: input.orderId,
  orderLineId: input.orderLineId,
  eventSeatId: input.eventSeatId,
  admissionTicketId: input.admissionTicketId,
});

function isRetryableLifecycleError(error: unknown) {
  return String(error).includes("40001") || (typeof error === "object" && error !== null && "code" in error && (error.code === "P2034" || error.code === "P2002"));
}

/** Links a paid, sold event seat to exactly one issued admission ticket. */
export class PrimaryEventSeatAdmissionLifecycleService {
  constructor(private readonly db: SeatLifecycleDb, private readonly capability: PrimaryPreflightCapability) {}

  link(input: LifecycleInput) {
    const requestId = input.requestId.trim();
    if (!requestId) throw new PrimaryDomainError("SEAT_LIFECYCLE_REQUEST_REQUIRED");
    const idempotencyKey = `${requestId}:event-seat-admission-linked`;
    const expected = identity(input);
    const { buyerUserId: _buyerUserId, orderId: _orderId, ...linkData } = expected;
    return (async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          return await this.db.$transaction(async (tx) => {
            const replay = await tx.primaryOutboxMessage.findUnique({ where: { idempotencyKey }, select: { payloadJson: true } });
            if (replay) {
              const replayed = replay.payloadJson as Partial<LifecycleInput>;
              if (replayed.organizerId !== expected.organizerId || replayed.eventId !== expected.eventId || replayed.layoutSnapshotId !== expected.layoutSnapshotId || replayed.buyerUserId !== expected.buyerUserId || replayed.orderId !== expected.orderId || replayed.orderLineId !== expected.orderLineId || replayed.eventSeatId !== expected.eventSeatId || replayed.admissionTicketId !== expected.admissionTicketId) throw new PrimaryDomainError("SEAT_LIFECYCLE_IDEMPOTENCY_CONFLICT");
              return { ...expected, replayed: true };
            }
            const order = await tx.primaryOrder.findFirst({ where: { id: input.orderId, organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.buyerUserId, status: "PAID" }, select: { id: true } });
            if (!order) throw new PrimaryDomainError("SEAT_LIFECYCLE_ORDER_NOT_PAID");
            const seat = await tx.primaryEventSeatInventory.findFirst({ where: { id: input.eventSeatId, organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, status: "SOLD" }, select: { id: true } });
            if (!seat) throw new PrimaryDomainError("SEAT_LIFECYCLE_SEAT_NOT_SOLD");
            const ticket = await tx.primaryAdmissionTicket.findFirst({ where: { id: input.admissionTicketId, organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.buyerUserId, orderId: input.orderId, orderLineId: input.orderLineId, status: "ISSUED" }, select: { id: true } });
            if (!ticket) throw new PrimaryDomainError("SEAT_LIFECYCLE_TICKET_MISMATCH");
            const [existingSeat, existingTicket] = await Promise.all([
              tx.primaryEventSeatLifecycleLink.findUnique({ where: { eventSeatId: input.eventSeatId }, select: { id: true } }),
              tx.primaryEventSeatLifecycleLink.findUnique({ where: { admissionTicketId: input.admissionTicketId }, select: { id: true } }),
            ]);
            if (existingSeat || existingTicket) throw new PrimaryDomainError("SEAT_LIFECYCLE_ALREADY_LINKED");
            const link = await tx.primaryEventSeatLifecycleLink.create({ data: linkData });
            await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
              organizerId: input.organizerId,
              eventId: input.eventId,
              actorType: "SYSTEM",
              action: "EVENT_SEAT_ADMISSION_LINKED",
              targetType: "PrimaryEventSeatLifecycleLink",
              targetId: link.id,
              after: expected,
              requestId,
              topic: "primary.event-seat.admission-linked",
              payload: expected,
              idempotencyKey,
            });
            return { ...expected, linkId: link.id, replayed: false };
          }, { isolationLevel: "Serializable" });
        } catch (error) {
          if (isRetryableLifecycleError(error)) {
            if (attempt < 4) continue;
            throw new PrimaryDomainError("SEAT_LIFECYCLE_RETRY_EXHAUSTED");
          }
          throw error;
        }
      }
      throw new PrimaryDomainError("SEAT_LIFECYCLE_RETRY_EXHAUSTED");
    })();
  }
}
