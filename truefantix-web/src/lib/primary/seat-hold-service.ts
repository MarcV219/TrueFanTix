import { PrimaryDomainError } from "./organizer-service";
import { buildSeatHoldPlan, selectBestAvailableSeats, selectExactSeats, type ReservableEventSeat } from "./seat-selection-service";

type SeatHoldTx = {
  primaryEventSeatInventory: {
    findMany(args: object): Promise<ReservableEventSeat[]>;
    updateMany(args: object): Promise<{ count: number }>;
  };
};

type SeatHoldDb = {
  $transaction<T>(fn: (tx: SeatHoldTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T>;
};
const SERIALIZABLE_RETRY_COUNT = 1;

const holdToken = (value: string) => {
  const normalized = value.trim();
  if (!normalized) throw new PrimaryDomainError("SEAT_HOLD_TOKEN_REQUIRED");
  return normalized;
};
const holdQuantity = (value: number) => {
  if (!Number.isSafeInteger(value) || value <= 0) throw new PrimaryDomainError("INVALID_SEAT_QUANTITY");
  return value;
};
const holdScope = (eventId: string, layoutSnapshotId: string) => {
  if (!eventId.trim() || !layoutSnapshotId.trim()) throw new PrimaryDomainError("SEAT_HOLD_SCOPE_REQUIRED");
};
const exactSeatIds = (value: readonly string[]) => {
  if (value.length === 0 || value.some((seatId) => !seatId.trim() || seatId !== seatId.trim())) throw new PrimaryDomainError("SEAT_SELECTION_REQUIRED");
  if (new Set(value).size !== value.length) throw new PrimaryDomainError("DUPLICATE_SEAT_SELECTION");
  return value;
};
const versionedAvailable = (selected: readonly ReservableEventSeat[]) => selected.map(({ id, version }) => ({ id, version }));
const isSerializableConflict = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "P2034";

/**
 * Uses one serializable transaction and a conditional AVAILABLE update. A
 * partial update raises, so the transaction rolls back rather than creating a
 * split hold when a concurrent request has taken one of the seats.
 */
export class PrimaryEventSeatHoldService {
  constructor(private readonly db: SeatHoldDb, private readonly clock: () => Date = () => new Date()) {}

  private async withSerializableRetry<T>(operation: () => Promise<T>) {
    for (let attempt = 0; attempt <= SERIALIZABLE_RETRY_COUNT; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        if (!isSerializableConflict(error) || attempt === SERIALIZABLE_RETRY_COUNT) throw error;
      }
    }
    throw new PrimaryDomainError("SEAT_HOLD_RETRY_EXHAUSTED");
  }

  private reclaimExpiredInTransaction(tx: SeatHoldTx, eventId: string, now: Date, layoutSnapshotId?: string) {
    return tx.primaryEventSeatInventory.updateMany({
      where: { eventId, ...(layoutSnapshotId ? { layoutSnapshotId } : {}), status: "HELD", holdExpiresAt: { lte: now } },
      data: { status: "AVAILABLE", holdToken: null, holdExpiresAt: null, version: { increment: 1 } },
    });
  }

  createExactHold(input: { eventId: string; layoutSnapshotId: string; seatIds: string[]; holdToken: string; expiresAt: Date }) {
    const token = holdToken(input.holdToken);
    holdScope(input.eventId, input.layoutSnapshotId);
    const seatIds = exactSeatIds(input.seatIds);
    const now = this.clock();
    if (input.expiresAt <= now) throw new PrimaryDomainError("SEAT_HOLD_EXPIRY_REQUIRED");

    return this.withSerializableRetry(() => this.db.$transaction(async (tx) => {
      await this.reclaimExpiredInTransaction(tx, input.eventId, now, input.layoutSnapshotId);
      const inventory = await tx.primaryEventSeatInventory.findMany({
        where: { eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, id: { in: seatIds } },
        select: { id: true, eventId: true, layoutSnapshotId: true, sectionCode: true, rowCode: true, seatCode: true, status: true, updatedAt: true, version: true },
      });
      const selected = selectExactSeats(inventory, input.eventId, seatIds, input.layoutSnapshotId);
      const plan = buildSeatHoldPlan(input.eventId, selected);
      const changed = await tx.primaryEventSeatInventory.updateMany({
        where: { eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, status: "AVAILABLE", OR: versionedAvailable(selected) },
        data: { status: "HELD", holdToken: token, holdExpiresAt: input.expiresAt, version: { increment: 1 } },
      });
      if (changed.count !== plan.seatIds.length) throw new PrimaryDomainError("SEAT_HOLD_CONFLICT");
      return { holdToken: token, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, seatIds: plan.seatIds, expiresAt: input.expiresAt };
    }, { isolationLevel: "Serializable" }));
  }

  createBestAvailableHold(input: { eventId: string; layoutSnapshotId: string; quantity: number; holdToken: string; expiresAt: Date }) {
    const token = holdToken(input.holdToken);
    holdScope(input.eventId, input.layoutSnapshotId);
    const quantity = holdQuantity(input.quantity);
    const now = this.clock();
    if (input.expiresAt <= now) throw new PrimaryDomainError("SEAT_HOLD_EXPIRY_REQUIRED");

    return this.withSerializableRetry(() => this.db.$transaction(async (tx) => {
      await this.reclaimExpiredInTransaction(tx, input.eventId, now, input.layoutSnapshotId);
      const inventory = await tx.primaryEventSeatInventory.findMany({
        where: { eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, status: "AVAILABLE" },
        select: { id: true, eventId: true, layoutSnapshotId: true, sectionCode: true, rowCode: true, seatCode: true, status: true, updatedAt: true, version: true },
      });
      const selected = selectBestAvailableSeats(inventory, input.eventId, quantity, input.layoutSnapshotId);
      const plan = buildSeatHoldPlan(input.eventId, selected);
      const changed = await tx.primaryEventSeatInventory.updateMany({
        where: { eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, status: "AVAILABLE", OR: versionedAvailable(selected) },
        data: { status: "HELD", holdToken: token, holdExpiresAt: input.expiresAt, version: { increment: 1 } },
      });
      if (changed.count !== plan.seatIds.length) throw new PrimaryDomainError("SEAT_HOLD_CONFLICT");
      return { holdToken: token, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, seatIds: plan.seatIds, expiresAt: input.expiresAt };
    }, { isolationLevel: "Serializable" }));
  }

  releaseExpired(input: { eventId: string; now?: Date }) {
    const now = input.now ?? this.clock();
    return this.db.$transaction(async (tx) => {
      const released = await this.reclaimExpiredInTransaction(tx, input.eventId, now);
      return { releasedCount: released.count };
    }, { isolationLevel: "Serializable" });
  }
}
