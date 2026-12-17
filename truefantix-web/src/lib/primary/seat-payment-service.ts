import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type SeatPaymentTx = {
  primaryOrder: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryPaymentAttempt: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryOutboxMessage: { findUnique(args: object): Promise<{ payloadJson: unknown } | null> };
  primaryEventSeatInventory: { updateMany(args: object): Promise<{ count: number }> };
};
type SeatPaymentDb = {
  $transaction<T>(fn: (tx: SeatPaymentTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};

function required(value: string, code: string) {
  const normalized = value.trim();
  if (!normalized) throw new PrimaryDomainError(code);
  return normalized;
}

function uniqueSeatIds(seatIds: string[]) {
  if (seatIds.length === 0 || seatIds.some((seatId) => !seatId.trim() || seatId !== seatId.trim())) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
}

function isRetryableFinalizationError(error: unknown) {
  return String(error).includes("40001") || (typeof error === "object" && error !== null && "code" in error && (error.code === "P2034" || error.code === "P2002"));
}

/**
 * Converts one exact, unexpired seat hold to SOLD only after the caller's
 * existing order/payment flow reaches its terminal payment step. The
 * conditional update and audit/outbox write share a serializable transaction.
 */
export class PrimaryEventSeatPaymentService {
  constructor(private readonly db: SeatPaymentDb, private readonly capability: PrimaryPreflightCapability, private readonly clock: () => Date = () => new Date()) {}

  finalizeHeldSeats(input: { actorUserId: string; organizerId: string; eventId: string; layoutSnapshotId: string; orderId: string; paymentAttemptId: string; seatIds: string[]; holdToken: string; requestId: string }) {
    uniqueSeatIds(input.seatIds);
    const holdToken = required(input.holdToken, "SEAT_HOLD_TOKEN_REQUIRED");
    const orderId = required(input.orderId, "SEAT_ORDER_REQUIRED");
    const paymentAttemptId = required(input.paymentAttemptId, "SEAT_PAYMENT_ATTEMPT_REQUIRED");
    const requestId = required(input.requestId, "SEAT_FINALIZATION_REQUEST_REQUIRED");
    const now = this.clock();
    const idempotencyKey = `${requestId}:event-seats-sold`;

    return (async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          return await this.db.$transaction(async (tx) => {
            const replay = await tx.primaryOutboxMessage.findUnique({ where: { idempotencyKey }, select: { payloadJson: true } });
            if (replay) {
              const payload = replay.payloadJson as Partial<{ organizerId: string; eventId: string; layoutSnapshotId: string; orderId: string; paymentAttemptId: string; seatIds: string[]; holdToken: string }>;
              if (payload.organizerId !== input.organizerId || payload.eventId !== input.eventId || payload.layoutSnapshotId !== input.layoutSnapshotId || payload.orderId !== orderId || payload.paymentAttemptId !== paymentAttemptId || payload.holdToken !== holdToken || JSON.stringify(payload.seatIds) !== JSON.stringify(input.seatIds)) throw new PrimaryDomainError("SEAT_FINALIZATION_IDEMPOTENCY_CONFLICT");
              return { eventId: input.eventId, orderId, seatIds: input.seatIds, soldCount: input.seatIds.length, replayed: true };
            }
            const order = await tx.primaryOrder.findFirst({ where: { id: orderId, organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.actorUserId, status: "PAID" }, select: { id: true } });
            if (!order) throw new PrimaryDomainError("SEAT_ORDER_NOT_PAYABLE");
            const payment = await tx.primaryPaymentAttempt.findFirst({ where: { id: paymentAttemptId, orderId, organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.actorUserId, status: "SUCCEEDED" }, select: { id: true } });
            if (!payment) throw new PrimaryDomainError("SEAT_PAYMENT_NOT_PAYABLE");
            const sold = await tx.primaryEventSeatInventory.updateMany({
              where: { organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, id: { in: input.seatIds }, status: "HELD", holdToken, holdExpiresAt: { gt: now } },
              data: { status: "SOLD", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
            });
            if (sold.count !== input.seatIds.length) throw new PrimaryDomainError("SEAT_HOLD_NOT_PAYABLE");
            await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
              organizerId: input.organizerId,
              eventId: input.eventId,
              actorUserId: input.actorUserId,
              actorType: "SYSTEM",
              action: "EVENT_SEATS_SOLD",
              targetType: "PrimaryEventSeatInventory",
              targetId: `${input.eventId}:${holdToken}`,
              after: { eventId: input.eventId, organizerId: input.organizerId, status: "SOLD", quantity: input.seatIds.length },
              requestId,
              topic: "primary.event-seat.sold",
              payload: { organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, orderId, paymentAttemptId, seatIds: input.seatIds, holdToken },
              idempotencyKey,
            });
            return { eventId: input.eventId, orderId, seatIds: input.seatIds, soldCount: sold.count, replayed: false };
          }, { isolationLevel: "Serializable" });
        } catch (error) {
          if (isRetryableFinalizationError(error)) {
            if (attempt < 4) continue;
            throw new PrimaryDomainError("SEAT_FINALIZATION_RETRY_EXHAUSTED");
          }
          throw error;
        }
      }
      throw new PrimaryDomainError("SEAT_FINALIZATION_RETRY_EXHAUSTED");
    })();
  }
}
