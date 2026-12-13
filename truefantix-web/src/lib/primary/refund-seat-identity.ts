import { PrimaryDomainError } from "./organizer-service";

export function refundedEventSeatIds(links: Array<{ eventSeatId: string }>) {
  const seatIds = links.map((link) => link.eventSeatId.trim());
  if (seatIds.some((seatId) => !seatId) || new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("REFUND_SEAT_LIFECYCLE_CONFLICT");
  return seatIds;
}
