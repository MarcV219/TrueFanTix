import type { UserRole } from "@prisma/client";
import { PrimaryDomainError } from "./organizer-service";

type Actor = { id: string; role: UserRole };
type PaidOrderVerifier = {
  requirePaidOrder(input: { organizerId: string; eventId: string; orderId: string }): Promise<{ id: string }>;
};
type EventSeatCanceller = {
  cancelSoldSeats(input: {
    actor: Actor; organizerId: string; eventId: string; seatIds: string[]; cancellationKey: string; refundId?: string; requestId: string;
  }): Promise<{ eventId: string; seatIds: string[]; cancellationKey: string; replayed: boolean }>;
};

/**
 * Bridges a paid-order cancellation decision to the snapshot-bound EventSeat
 * cancellation path. Payment/refund providers stay outside this seam; callers
 * supply a paid-order verifier and the versioned EventSeat canceller.
 */
export class PrimarySeatPurchaseCancellationService {
  constructor(private readonly orders: PaidOrderVerifier, private readonly seats: EventSeatCanceller) {}

  async cancelPaidOrderSeats(input: {
    actor: Actor;
    organizerId: string;
    eventId: string;
    orderId: string;
    seatIds: string[];
    cancellationKey: string;
    refundId?: string;
    requestId: string;
  }) {
    const orderId = input.orderId.trim();
    if (!orderId) throw new PrimaryDomainError("SEAT_CANCELLATION_ORDER_REQUIRED");
    const requestId = input.requestId.trim();
    if (!requestId) throw new PrimaryDomainError("SEAT_CANCELLATION_REQUEST_REQUIRED");
    const order = await this.orders.requirePaidOrder({ organizerId: input.organizerId, eventId: input.eventId, orderId });
    if (order.id !== orderId) throw new PrimaryDomainError("SEAT_CANCELLATION_ORDER_MISMATCH");
    const cancellation = await this.seats.cancelSoldSeats({
      actor: input.actor,
      organizerId: input.organizerId,
      eventId: input.eventId,
      seatIds: input.seatIds,
      cancellationKey: input.cancellationKey,
      refundId: input.refundId,
      requestId: `${requestId}:event-seats-cancelled`,
    });
    return { orderId, cancellation };
  }
}
