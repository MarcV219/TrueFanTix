import type { UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryEvent } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type SeatAdmissionTx = {
  primaryEventSeatInventory: { updateMany(args: object): Promise<{ count: number }> };
};
type SeatAdmissionDb = {
  $transaction<T>(fn: (tx: SeatAdmissionTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};
type Actor = { id: string; role: UserRole };

function uniqueSeatIds(seatIds: string[]) {
  if (seatIds.length === 0) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
}

/** Records a scanner-authorized, exact-seat admission receipt without exposing credentials. */
export class PrimaryEventSeatAdmissionService {
  constructor(private readonly db: SeatAdmissionDb, private readonly capability: PrimaryPreflightCapability, private readonly clock: () => Date = () => new Date()) {}

  admitSoldSeats(input: { actor: Actor; organizerId: string; eventId: string; seatIds: string[]; requestId: string }) {
    uniqueSeatIds(input.seatIds);
    const admittedAt = this.clock();
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx as never, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "EVENT_MANAGER", "SCANNER"], capability: this.capability, allowPlatformAdmin: false });
      const admitted = await tx.primaryEventSeatInventory.updateMany({
        where: { eventId: input.eventId, id: { in: input.seatIds }, status: "SOLD", admittedAt: null },
        data: { admittedAt },
      });
      if (admitted.count !== input.seatIds.length) throw new PrimaryDomainError("SEAT_NOT_ADMISSIBLE");
      await recordPrimaryAuditAndOutbox(this.capability, tx as never, {
        organizerId: input.organizerId,
        eventId: input.eventId,
        actorUserId: input.actor.id,
        actorType: "USER",
        action: "EVENT_SEATS_ADMITTED",
        targetType: "PrimaryEventSeatInventory",
        targetId: `${input.eventId}:${input.requestId}`,
        after: { organizerId: input.organizerId, eventId: input.eventId, status: "SOLD", quantity: input.seatIds.length },
        requestId: input.requestId,
        topic: "primary.event-seat.admitted",
        payload: { organizerId: input.organizerId, eventId: input.eventId, seatIds: input.seatIds, admittedAt: admittedAt.toISOString() },
        idempotencyKey: `${input.requestId}:event-seats-admitted`,
      });
      return { eventId: input.eventId, seatIds: input.seatIds, admittedAt };
    }, { isolationLevel: "Serializable" });
  }
}
