import type { UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryEvent } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type CancelableSeat = { id: string; eventId: string; status: "SOLD" | "CANCELLED" | "HELD" | "AVAILABLE" | "BLOCKED" | "PRODUCTION_KILLED"; admittedAt: Date | null; cancellationKey: string | null };
type SeatCancellationTx = {
  primaryEventSeatInventory: {
    findMany(args: object): Promise<CancelableSeat[]>;
    updateMany(args: object): Promise<{ count: number }>;
  };
};
type SeatCancellationDb = { $transaction<T>(fn: (tx: SeatCancellationTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T> };
type Actor = { id: string; role: UserRole };
export type SeatCancellationInput = { actor: Actor; organizerId: string; eventId: string; seatIds: string[]; cancellationKey: string; refundId?: string; requestId: string };

function selection(seatIds: string[]) {
  if (seatIds.length === 0 || seatIds.some((seatId) => !seatId.trim() || seatId !== seatId.trim())) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
}

/** Cancels only unscanned sold seats; the same cancellation key is a no-write replay. */
export class PrimaryEventSeatCancellationService {
  constructor(private readonly db: SeatCancellationDb, private readonly capability: PrimaryPreflightCapability, private readonly clock: () => Date = () => new Date()) {}

  cancelSoldSeats(input: SeatCancellationInput) {
    selection(input.seatIds);
    const cancellationKey = input.cancellationKey.trim();
    if (!cancellationKey) throw new PrimaryDomainError("SEAT_CANCELLATION_KEY_REQUIRED");
    const requestId = input.requestId.trim();
    if (!requestId) throw new PrimaryDomainError("SEAT_CANCELLATION_REQUEST_REQUIRED");
    const cancelledAt = this.clock();
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx as never, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "FINANCE", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      const priorScope = await tx.primaryEventSeatInventory.findMany({
        where: { organizerId: input.organizerId, eventId: input.eventId, cancellationKey },
        select: { id: true },
      });
      if (priorScope.length !== 0 && (priorScope.length !== input.seatIds.length || priorScope.some((seat) => !input.seatIds.includes(seat.id)))) {
        throw new PrimaryDomainError("SEAT_CANCELLATION_IDEMPOTENCY_CONFLICT");
      }
      const seats = await tx.primaryEventSeatInventory.findMany({ where: { organizerId: input.organizerId, eventId: input.eventId, id: { in: input.seatIds } }, select: { id: true, eventId: true, status: true, admittedAt: true, cancellationKey: true } });
      if (seats.length !== input.seatIds.length) throw new PrimaryDomainError("SEAT_CANCELLATION_CONFLICT");
      if (seats.every((seat) => seat.status === "CANCELLED" && seat.cancellationKey === cancellationKey)) return { eventId: input.eventId, seatIds: input.seatIds, cancellationKey, replayed: true };
      if (seats.some((seat) => seat.status !== "SOLD" || seat.admittedAt !== null)) {
        if (seats.some((seat) => seat.status === "SOLD" && seat.admittedAt === null)) throw new PrimaryDomainError("SEAT_CANCELLATION_CONFLICT");
        throw new PrimaryDomainError("SEAT_CANCELLATION_NOT_ALLOWED");
      }
      const cancelled = await tx.primaryEventSeatInventory.updateMany({
        where: { organizerId: input.organizerId, eventId: input.eventId, id: { in: input.seatIds }, status: "SOLD", admittedAt: null },
        data: { status: "CANCELLED", cancellationKey, cancelledAt, version: { increment: 1 } },
      });
      if (cancelled.count !== input.seatIds.length) throw new PrimaryDomainError("SEAT_CANCELLATION_CONFLICT");
      await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
        organizerId: input.organizerId,
        eventId: input.eventId,
        actorUserId: input.actor.id,
        actorType: "USER",
        action: "EVENT_SEATS_CANCELLED",
        targetType: "PrimaryEventSeatInventory",
        targetId: `${input.eventId}:${cancellationKey}`,
        after: { organizerId: input.organizerId, eventId: input.eventId, status: "CANCELLED", quantity: input.seatIds.length },
        requestId,
        topic: "primary.event-seat.cancelled",
        payload: { organizerId: input.organizerId, eventId: input.eventId, seatIds: input.seatIds, cancellationKey, refundId: input.refundId ?? null },
        idempotencyKey: `${requestId}:event-seats-cancelled`,
      });
      return { eventId: input.eventId, seatIds: input.seatIds, cancellationKey, cancelledAt, replayed: false };
    }, { isolationLevel: "Serializable" });
  }
}
