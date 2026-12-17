import { PrimaryDomainError } from "./organizer-service";

export type PaymentSeatHoldBindingInput = { paymentAttemptId: string; organizerId: string; eventId: string; buyerUserId: string; layoutSnapshotId: string; holdToken: string; seatIds: string[]; now: Date };
export type ActivePaymentSeatHoldInput = Omit<PaymentSeatHoldBindingInput, "paymentAttemptId" | "buyerUserId">;
type BindingTx = {
  primaryPaymentAttempt: { findFirst(args: object): Promise<{ id: string } | null> };
  primaryPaymentSeatHoldBinding: { findUnique(args: object): Promise<{ organizerId: string; eventId: string; buyerUserId: string; layoutSnapshotId: string; holdToken: string; seatIds: unknown } | null>; create(args: object): Promise<unknown> };
  primaryEventSeatInventory: { findMany(args: object): Promise<Array<{ id: string }>> };
};
type BindingDb = { $transaction<T>(fn: (tx: BindingTx) => Promise<T>, options: { isolationLevel: "Serializable" }): Promise<T> };
type ActiveSeatReader = Pick<BindingTx, "primaryEventSeatInventory">;
const SERIALIZABLE_RETRY_COUNT = 1;

const isSerializableConflict = (error: unknown) => (
  typeof error === "object" && error !== null && "code" in error && error.code === "P2034"
);

export async function assertActivePaymentSeatHold(reader: ActiveSeatReader, input: ActivePaymentSeatHoldInput) {
  if (!input.layoutSnapshotId || !input.holdToken || !input.seatIds.length || new Set(input.seatIds).size !== input.seatIds.length) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_BINDING_INVALID");
  const seats = await reader.primaryEventSeatInventory.findMany({ where: { id: { in: input.seatIds }, organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: input.layoutSnapshotId, status: "HELD", holdToken: input.holdToken, holdExpiresAt: { gt: input.now } }, select: { id: true } });
  if (seats.length !== input.seatIds.length) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_NOT_ACTIVE");
  return seats;
}

export function bindPaymentSeatHoldInTransaction(tx: BindingTx, input: PaymentSeatHoldBindingInput) {
  if (!input.paymentAttemptId || !input.layoutSnapshotId || !input.holdToken || !input.seatIds.length || new Set(input.seatIds).size !== input.seatIds.length) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_BINDING_INVALID");
  const identity = { organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.buyerUserId, layoutSnapshotId: input.layoutSnapshotId, holdToken: input.holdToken, seatIds: input.seatIds };
  return (async () => {
    const existing = await tx.primaryPaymentSeatHoldBinding.findUnique({ where: { paymentAttemptId: input.paymentAttemptId } });
    if (existing) {
      if (
        existing.organizerId !== identity.organizerId
        || existing.eventId !== identity.eventId
        || existing.buyerUserId !== identity.buyerUserId
        || existing.layoutSnapshotId !== identity.layoutSnapshotId
        || existing.holdToken !== identity.holdToken
        || JSON.stringify(existing.seatIds) !== JSON.stringify(identity.seatIds)
      ) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_BINDING_CONFLICT");
      return { ...identity, replayed: true };
    }
    const attempt = await tx.primaryPaymentAttempt.findFirst({ where: { id: input.paymentAttemptId, organizerId: input.organizerId, eventId: input.eventId, buyerUserId: input.buyerUserId }, select: { id: true } });
    if (!attempt) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_ATTEMPT_NOT_FOUND");
    await assertActivePaymentSeatHold(tx, input);
    await tx.primaryPaymentSeatHoldBinding.create({ data: { paymentAttemptId: input.paymentAttemptId, ...identity } });
    return { ...identity, replayed: false };
  })();
}

export class PrimaryPaymentSeatHoldBindingService {
  constructor(private readonly db: BindingDb) {}
  bind(input: PaymentSeatHoldBindingInput) {
    if (!input.paymentAttemptId || !input.layoutSnapshotId || !input.holdToken || !input.seatIds.length || new Set(input.seatIds).size !== input.seatIds.length) throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_BINDING_INVALID");
    return this.bindWithSerializableRetry(input);
  }

  private async bindWithSerializableRetry(input: PaymentSeatHoldBindingInput) {
    for (let attempt = 0; attempt <= SERIALIZABLE_RETRY_COUNT; attempt += 1) {
      try {
        return await this.db.$transaction((tx) => bindPaymentSeatHoldInTransaction(tx, input), { isolationLevel: "Serializable" });
      } catch (error) {
        if (!isSerializableConflict(error) || attempt === SERIALIZABLE_RETRY_COUNT) throw error;
      }
    }
    throw new PrimaryDomainError("PAYMENT_SEAT_HOLD_BINDING_RETRY_EXHAUSTED");
  }
}
