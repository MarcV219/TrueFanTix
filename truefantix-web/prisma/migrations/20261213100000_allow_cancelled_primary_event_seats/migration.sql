-- Cancellation is a terminal reserved-seat state. The enum/columns were
-- introduced earlier, but the original inventory metadata check omitted it.
ALTER TABLE "PrimaryEventSeatInventory"
  DROP CONSTRAINT IF EXISTS "PrimaryEventSeatInventory_state_metadata_check";

ALTER TABLE "PrimaryEventSeatInventory"
  ADD CONSTRAINT "PrimaryEventSeatInventory_state_metadata_check" CHECK (
    ("status" IN ('AVAILABLE', 'HELD', 'SOLD') AND "blockedReason" IS NULL AND "killedAt" IS NULL)
    OR ("status" = 'CANCELLED' AND "blockedReason" IS NULL AND "killedAt" IS NULL AND "cancellationKey" IS NOT NULL AND "cancelledAt" IS NOT NULL)
    OR ("status" = 'BLOCKED' AND "blockedReason" IS NOT NULL AND "killedAt" IS NULL)
    OR ("status" = 'PRODUCTION_KILLED' AND "killedAt" IS NOT NULL)
  );
