import type { PrimaryAdmissionInternalCapability } from "./admission-service";
import { PrimaryDomainError } from "./organizer-service";

type HeldSeatFinalizer = {
  finalizeHeldSeats(input: {
    actorUserId: string; organizerId: string; eventId: string; layoutSnapshotId: string; orderId: string; paymentAttemptId: string;
    seatIds: string[]; holdToken: string; requestId: string;
  }): Promise<{ eventId: string; orderId: string; seatIds: string[]; soldCount: number; replayed: boolean }>;
};

type AdmissionIssuer = {
  issue(input: {
    internalCapability: PrimaryAdmissionInternalCapability; organizerId: string; eventId: string; orderId: string; idempotencyKey: string;
  }): Promise<Array<{ ticket: { id: string; orderLineId: string } }>>;
};

type SeatAdmissionLinker = {
  link(input: {
    organizerId: string; eventId: string; layoutSnapshotId: string; buyerUserId: string; orderId: string; orderLineId: string;
    eventSeatId: string; admissionTicketId: string; requestId: string;
  }): Promise<unknown>;
};

export class PrimarySeatPurchaseFinalizationService {
  constructor(
    private readonly holds: HeldSeatFinalizer,
    private readonly admissions: AdmissionIssuer,
    private readonly lifecycleLinks: SeatAdmissionLinker,
  ) {}

  async finalize(input: {
    internalCapability: PrimaryAdmissionInternalCapability;
    actorUserId: string;
    organizerId: string;
    eventId: string;
    layoutSnapshotId: string;
    orderId: string;
    paymentAttemptId: string;
    seatIds: string[];
    holdToken: string;
    requestId: string;
  }) {
    const requestId = input.requestId.trim();
    if (!requestId) throw new PrimaryDomainError("SEAT_FINALIZATION_REQUEST_REQUIRED");
    const payment = await this.holds.finalizeHeldSeats({
      actorUserId: input.actorUserId,
      organizerId: input.organizerId,
      eventId: input.eventId,
      layoutSnapshotId: input.layoutSnapshotId,
      orderId: input.orderId,
      paymentAttemptId: input.paymentAttemptId,
      seatIds: input.seatIds,
      holdToken: input.holdToken,
      requestId: `${requestId}:seat-finalization`,
    });
    const issued = await this.admissions.issue({
      internalCapability: input.internalCapability,
      organizerId: input.organizerId,
      eventId: input.eventId,
      orderId: input.orderId,
      idempotencyKey: `${requestId}:admission-issuance`,
    });
    if (issued.length !== payment.seatIds.length) throw new PrimaryDomainError("SEAT_ADMISSION_TICKET_COUNT_MISMATCH");

    const links = [];
    for (const [index, eventSeatId] of payment.seatIds.entries()) {
      const admission = issued[index];
      links.push(await this.lifecycleLinks.link({
        organizerId: input.organizerId,
        eventId: input.eventId,
        layoutSnapshotId: input.layoutSnapshotId,
        buyerUserId: input.actorUserId,
        orderId: input.orderId,
        orderLineId: admission.ticket.orderLineId,
        eventSeatId,
        admissionTicketId: admission.ticket.id,
        requestId: `${requestId}:seat-admission-link:${eventSeatId}`,
      }));
    }
    return { payment, issued, links };
  }
}
