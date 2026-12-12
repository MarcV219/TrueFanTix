-- Reserved-seat holds are additive to the existing GA reservation lifecycle.
-- A hold is represented on inventory rows so every conditional transition can
-- occur inside the same serializable transaction as availability validation.
ALTER TABLE "PrimaryEventSeatInventory"
  ADD COLUMN IF NOT EXISTS "holdToken" TEXT,
  ADD COLUMN IF NOT EXISTS "holdExpiresAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PrimaryEventSeatInventory_eventId_status_holdExpiresAt_idx"
  ON "PrimaryEventSeatInventory"("eventId", "status", "holdExpiresAt");
CREATE INDEX IF NOT EXISTS "PrimaryEventSeatInventory_holdToken_idx"
  ON "PrimaryEventSeatInventory"("holdToken");
