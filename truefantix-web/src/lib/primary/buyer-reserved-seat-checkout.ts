import { PrimaryDomainError } from "./organizer-service";

export type BuyerReservedSeatSelection = { layoutSnapshotId: string; seatIds: string[] };
export type BuyerReservedSeatHold = BuyerReservedSeatSelection & { holdToken: string; expiresAt: string };

function normalizeSelection(input: BuyerReservedSeatSelection) {
  const layoutSnapshotId = input.layoutSnapshotId.trim();
  const seatIds = input.seatIds.map((seatId) => seatId.trim());
  if (!layoutSnapshotId || !seatIds.length || seatIds.some((seatId) => !seatId) || new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("INVALID_RESERVED_SEAT_CHECKOUT");
  return { layoutSnapshotId, seatIds };
}

export function buildBuyerSeatHoldRequest(selection: BuyerReservedSeatSelection) {
  return normalizeSelection(selection);
}

export function isBuyerReservedSeatHold(value: unknown): value is BuyerReservedSeatHold {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<BuyerReservedSeatHold>;
  if (typeof candidate.holdToken !== "string" || typeof candidate.expiresAt !== "string" || !Array.isArray(candidate.seatIds) || candidate.seatIds.some((seatId) => typeof seatId !== "string") || typeof candidate.layoutSnapshotId !== "string") return false;
  try {
    return Boolean(candidate.holdToken.trim()) && Number.isFinite(Date.parse(candidate.expiresAt)) && Boolean(normalizeSelection({ layoutSnapshotId: candidate.layoutSnapshotId, seatIds: candidate.seatIds }));
  } catch {
    return false;
  }
}

export function isActiveBuyerReservedSeatHold(hold: BuyerReservedSeatHold, now = Date.now()) {
  return Date.parse(hold.expiresAt) > now;
}

export function buildBuyerCheckoutBody(input: { ticketTypeId: string; quantity: number; idempotencyKey: string; hold?: BuyerReservedSeatHold }) {
  if (!input.hold) return { ticketTypeId: input.ticketTypeId, quantity: input.quantity, idempotencyKey: input.idempotencyKey };
  const selection = normalizeSelection(input.hold);
  const holdToken = input.hold.holdToken.trim();
  if (!holdToken) throw new PrimaryDomainError("INVALID_RESERVED_SEAT_CHECKOUT");
  return { ticketTypeId: input.ticketTypeId, quantity: input.quantity, idempotencyKey: input.idempotencyKey, ...selection, holdToken };
}
