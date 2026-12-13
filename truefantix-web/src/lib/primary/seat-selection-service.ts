import { PrimaryDomainError } from "./organizer-service";

export type ReservableEventSeat = {
  id: string;
  eventId: string;
  layoutSnapshotId: string;
  sectionCode: string;
  rowCode: string;
  seatCode: string;
  status: "AVAILABLE" | "HELD" | "SOLD" | "BLOCKED" | "PRODUCTION_KILLED";
  updatedAt: Date;
  version: number;
};

export type SeatHoldPlan = {
  eventId: string;
  seatIds: string[];
  expectedAvailableIds: string[];
  expectedUpdatedAt: Record<string, Date>;
};

const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

function uniqueSeatIds(seatIds: readonly string[]) {
  if (seatIds.length === 0) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
}

function availableInEvent(seats: readonly ReservableEventSeat[], eventId: string, layoutSnapshotId?: string) {
  return seats.filter((seat) => seat.eventId === eventId
    && (layoutSnapshotId === undefined || seat.layoutSnapshotId === layoutSnapshotId)
    && seat.status === "AVAILABLE");
}

/** Resolves exact requested seats without silently substituting unavailable seats. */
export function selectExactSeats(seats: readonly ReservableEventSeat[], eventId: string, seatIds: readonly string[], layoutSnapshotId?: string) {
  uniqueSeatIds(seatIds);
  const byId = new Map(availableInEvent(seats, eventId, layoutSnapshotId).map((seat) => [seat.id, seat]));
  const selected = seatIds.map((seatId) => byId.get(seatId));
  if (selected.some((seat) => !seat)) throw new PrimaryDomainError("EXACT_SEAT_UNAVAILABLE");
  return selected as ReservableEventSeat[];
}

/** Selects the stable physical ordering, which keeps retries deterministic. */
export function selectBestAvailableSeats(seats: readonly ReservableEventSeat[], eventId: string, quantity: number, layoutSnapshotId?: string) {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new PrimaryDomainError("INVALID_SEAT_QUANTITY");
  const selected = availableInEvent(seats, eventId, layoutSnapshotId)
    .sort((left, right) => compare(left.sectionCode, right.sectionCode)
      || compare(left.rowCode, right.rowCode)
      || compare(left.seatCode, right.seatCode)
      || compare(left.id, right.id))
    .slice(0, quantity);
  if (selected.length !== quantity) throw new PrimaryDomainError("INSUFFICIENT_AVAILABLE_SEATS");
  return selected;
}

/**
 * Captures the compare-and-set contract for a database writer: update only these
 * AVAILABLE rows at their observed versions, and fail the whole transaction if
 * every selected row was not changed. This prevents a concurrent winner from
 * being overwritten by a later hold.
 */
export function buildSeatHoldPlan(eventId: string, selected: readonly ReservableEventSeat[]): SeatHoldPlan {
  uniqueSeatIds(selected.map((seat) => seat.id));
  if (selected.some((seat) => seat.eventId !== eventId || seat.status !== "AVAILABLE")) throw new PrimaryDomainError("SEAT_HOLD_CONFLICT");
  const seatIds = selected.map((seat) => seat.id);
  return {
    eventId,
    seatIds,
    expectedAvailableIds: [...seatIds],
    expectedUpdatedAt: Object.fromEntries(selected.map((seat) => [seat.id, seat.updatedAt])),
  };
}
