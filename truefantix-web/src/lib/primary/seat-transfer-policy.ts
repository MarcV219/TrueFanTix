import { PrimaryDomainError } from "./organizer-service";

export function requireTransferableSeat(input: { status: "SOLD" | "CANCELLED" | "HELD"; admittedAt: Date | null; refundLocked: boolean; currentHolderUserId: string; senderUserId: string; recipientUserId: string }) {
  if (!input.currentHolderUserId || input.senderUserId !== input.currentHolderUserId || !input.recipientUserId || input.recipientUserId === input.senderUserId) throw new PrimaryDomainError("SEAT_TRANSFER_NOT_AUTHORIZED");
  if (input.status !== "SOLD" || input.admittedAt || input.refundLocked) throw new PrimaryDomainError("SEAT_TRANSFER_NOT_ALLOWED");
  return { fromUserId: input.senderUserId, toUserId: input.recipientUserId };
}
