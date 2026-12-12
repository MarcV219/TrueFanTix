-- Cancellation is terminal for reserved inventory; scanned seats stay outside
-- this transition and require an explicit policy/reconciliation workflow.
ALTER TYPE "PrimaryEventSeatStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

ALTER TABLE "PrimaryEventSeatInventory"
  ADD COLUMN IF NOT EXISTS "cancellationKey" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PrimaryEventSeatInventory_eventId_cancellationKey_idx"
  ON "PrimaryEventSeatInventory"("eventId", "cancellationKey");
