import { PrimaryDomainError } from "./organizer-service";

export function parseReservedSeatCheckoutBinding(body: { layoutSnapshotId?: unknown; holdToken?: unknown; seatIds?: unknown } | null) {
  const requested = body?.layoutSnapshotId !== undefined || body?.holdToken !== undefined || body?.seatIds !== undefined;
  if (!requested) return { requested: false as const };
  const layoutSnapshotId = typeof body?.layoutSnapshotId === "string" ? body.layoutSnapshotId.trim() : "";
  const holdToken = typeof body?.holdToken === "string" ? body.holdToken.trim() : "";
  const seatIds = Array.isArray(body?.seatIds) && body.seatIds.every((seatId) => typeof seatId === "string" && seatId.trim()) ? body.seatIds.map((seatId) => seatId.trim()) : [];
  if (!layoutSnapshotId || !holdToken || !seatIds.length || new Set(seatIds).size !== seatIds.length) throw new PrimaryDomainError("INVALID_RESERVED_SEAT_CHECKOUT");
  return { requested: true as const, layoutSnapshotId, holdToken, seatIds };
}

export function assertReservedSeatCheckoutQuantity(
  binding: ReturnType<typeof parseReservedSeatCheckoutBinding>,
  quantity: number,
) {
  if (binding.requested && binding.seatIds.length !== quantity) {
    throw new PrimaryDomainError("RESERVED_SEAT_QUANTITY_MISMATCH");
  }
}
