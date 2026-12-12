-- Keep the physical-seat admission receipt separate from the existing GA
-- ticket scan records while reserved seating remains additive.
ALTER TABLE "PrimaryEventSeatInventory"
  ADD COLUMN IF NOT EXISTS "admittedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PrimaryEventSeatInventory_eventId_admittedAt_idx"
  ON "PrimaryEventSeatInventory"("eventId", "admittedAt");
