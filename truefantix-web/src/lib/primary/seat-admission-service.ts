import type { UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryEvent } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type SeatAdmissionTx = {
  primaryOutboxMessage: { findUnique(args: object): Promise<{ payloadJson: unknown } | null> };
  primaryEventSeatInventory: { updateMany(args: object): Promise<{ count: number }> };
};
type SeatAdmissionDb = {
  $transaction<T>(fn: (tx: SeatAdmissionTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};
type Actor = { id: string; role: UserRole };

function uniqueSeatIds(seatIds: string[]) {
  if (seatIds.length === 0 || seatIds.some((seatId) => !seatId.trim() || seatId !== seatId.trim())) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
}

function requestId(value: string) {
  const normalized = value.trim();
  if (!normalized) throw new PrimaryDomainError("SEAT_ADMISSION_REQUEST_REQUIRED");
  return normalized;
}

/** Records a scanner-authorized, exact-seat admission receipt without exposing credentials. */
export class PrimaryEventSeatAdmissionService {
  constructor(private readonly db: SeatAdmissionDb, private readonly capability: PrimaryPreflightCapability, private readonly clock: () => Date = () => new Date()) {}

  admitSoldSeats(input: { actor: Actor; organizerId: string; eventId: string; seatIds: string[]; requestId: string }) {
    uniqueSeatIds(input.seatIds);
    const scanRequestId = requestId(input.requestId);
    const admittedAt = this.clock();
    const idempotencyKey = `${scanRequestId}:event-seats-admitted`;
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx as never, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "EVENT_MANAGER", "SCANNER"], capability: this.capability, allowPlatformAdmin: false });
      const replay = await tx.primaryOutboxMessage.findUnique({ where: { idempotencyKey }, select: { payloadJson: true } });
      if (replay) {
        const payload = replay.payloadJson as Partial<{ organizerId: string; eventId: string; actorUserId: string; seatIds: string[]; admittedAt: string }>;
        const replayedAt = typeof payload.admittedAt === "string" ? new Date(payload.admittedAt) : undefined;
        if (payload.organizerId !== input.organizerId || payload.eventId !== input.eventId || payload.actorUserId !== input.actor.id || JSON.stringify(payload.seatIds) !== JSON.stringify(input.seatIds) || !replayedAt || Number.isNaN(replayedAt.getTime())) {
          throw new PrimaryDomainError("SEAT_ADMISSION_IDEMPOTENCY_CONFLICT");
        }
        return { eventId: input.eventId, seatIds: input.seatIds, admittedAt: replayedAt, replayed: true };
      }
      const admitted = await tx.primaryEventSeatInventory.updateMany({
        where: { eventId: input.eventId, id: { in: input.seatIds }, status: "SOLD", admittedAt: null },
        data: { admittedAt, version: { increment: 1 } },
      });
      if (admitted.count !== input.seatIds.length) throw new PrimaryDomainError("SEAT_NOT_ADMISSIBLE");
      await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
        organizerId: input.organizerId,
        eventId: input.eventId,
        actorUserId: input.actor.id,
        actorType: "USER",
        action: "EVENT_SEATS_ADMITTED",
        targetType: "PrimaryEventSeatInventory",
        targetId: `${input.eventId}:${scanRequestId}`,
        after: { organizerId: input.organizerId, eventId: input.eventId, status: "SOLD", quantity: input.seatIds.length },
        requestId: scanRequestId,
        topic: "primary.event-seat.admitted",
        payload: { organizerId: input.organizerId, eventId: input.eventId, actorUserId: input.actor.id, seatIds: input.seatIds, admittedAt: admittedAt.toISOString() },
        idempotencyKey,
      });
      return { eventId: input.eventId, seatIds: input.seatIds, admittedAt, replayed: false };
    }, { isolationLevel: "Serializable" });
  }
}
