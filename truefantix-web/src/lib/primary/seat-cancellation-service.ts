import type { UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryEvent } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type CancelableSeat = { id: string; eventId: string; status: "SOLD" | "CANCELLED" | "HELD" | "AVAILABLE" | "BLOCKED" | "PRODUCTION_KILLED"; admittedAt: Date | null; cancellationKey: string | null };
type SeatCancellationTx = {
  primaryOutboxMessage: { findUnique(args: object): Promise<{ payloadJson: unknown } | null> };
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

function optionalCanonicalRefundId(refundId: string | undefined) {
  if (refundId === undefined) return null;
  if (!refundId.trim() || refundId !== refundId.trim()) throw new PrimaryDomainError("SEAT_CANCELLATION_REFUND_ID_INVALID");
  return refundId;
}

function matchingReplay(payload: unknown, scope: { organizerId: string; eventId: string; actorUserId: string; seatIds: string[]; cancellationKey: string; refundId: string | null }) {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return candidate.organizerId === scope.organizerId
    && candidate.eventId === scope.eventId
    && candidate.actorUserId === scope.actorUserId
    && candidate.cancellationKey === scope.cancellationKey
    && candidate.refundId === scope.refundId
    && JSON.stringify(candidate.seatIds) === JSON.stringify(scope.seatIds);
}

function isRetryableCancellationError(error: unknown) {
  return String(error).includes("40001") || (typeof error === "object" && error !== null && "code" in error && (error.code === "P2034" || error.code === "P2002"));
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
    const refundId = optionalCanonicalRefundId(input.refundId);
    const replayScope = { organizerId: input.organizerId, eventId: input.eventId, actorUserId: input.actor.id, seatIds: input.seatIds, cancellationKey, refundId };
    const idempotencyKey = `${requestId}:event-seats-cancelled`;
    const cancelledAt = this.clock();
    const execute = () => this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx as never, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "FINANCE", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      const replay = await tx.primaryOutboxMessage.findUnique({ where: { idempotencyKey }, select: { payloadJson: true } });
      if (replay) {
        if (!matchingReplay(replay.payloadJson, replayScope)) throw new PrimaryDomainError("SEAT_CANCELLATION_IDEMPOTENCY_CONFLICT");
        return { eventId: input.eventId, seatIds: input.seatIds, cancellationKey, replayed: true };
      }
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
        payload: replayScope,
        idempotencyKey,
      });
      return { eventId: input.eventId, seatIds: input.seatIds, cancellationKey, cancelledAt, replayed: false };
    }, { isolationLevel: "Serializable" });
    return (async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          return await execute();
        } catch (error) {
          if (isRetryableCancellationError(error)) {
            if (attempt < 4) continue;
            throw new PrimaryDomainError("SEAT_CANCELLATION_RETRY_EXHAUSTED");
          }
          throw error;
        }
      }
      throw new PrimaryDomainError("SEAT_CANCELLATION_RETRY_EXHAUSTED");
    })();
  }
}
