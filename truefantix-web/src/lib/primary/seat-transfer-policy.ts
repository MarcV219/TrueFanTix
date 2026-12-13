import { PrimaryDomainError } from "./organizer-service";

export function requireTransferableSeat(input: { status: "SOLD" | "CANCELLED" | "HELD"; admittedAt: Date | null; refundLocked: boolean; currentHolderUserId: string; senderUserId: string; recipientUserId: string }) {
  const currentHolderUserId = input.currentHolderUserId.trim();
  const senderUserId = input.senderUserId.trim();
  const recipientUserId = input.recipientUserId.trim();
  if (!currentHolderUserId || senderUserId !== currentHolderUserId || !recipientUserId || recipientUserId === senderUserId) throw new PrimaryDomainError("SEAT_TRANSFER_NOT_AUTHORIZED");
  if (input.status !== "SOLD" || input.admittedAt || input.refundLocked) throw new PrimaryDomainError("SEAT_TRANSFER_NOT_ALLOWED");
  return { fromUserId: senderUserId, toUserId: recipientUserId };
}
