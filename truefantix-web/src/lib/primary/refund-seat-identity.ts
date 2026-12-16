import { PrimaryDomainError } from "./organizer-service";

export function refundedEventSeatIds(links: Array<{ eventSeatId: string }>) {
  const sourceSeatIds = links.map((link) => link.eventSeatId);
  const seatIds = sourceSeatIds.map((seatId) => seatId.trim());
  if (seatIds.some((seatId, index) => !seatId || sourceSeatIds[index] !== seatId) || new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("REFUND_SEAT_LIFECYCLE_CONFLICT");
  return seatIds;
}
