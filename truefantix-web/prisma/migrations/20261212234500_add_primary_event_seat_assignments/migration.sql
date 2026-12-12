CREATE TABLE "PrimaryEventSeatAssignment" (
  "eventSeatId" TEXT NOT NULL, "organizerId" TEXT NOT NULL, "eventId" TEXT NOT NULL, "layoutSnapshotId" TEXT NOT NULL,
  "currentHolderUserId" TEXT NOT NULL, "activeTicketId" TEXT NOT NULL, "lockedAt" TIMESTAMP(3), "lockReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryEventSeatAssignment_pkey" PRIMARY KEY ("eventSeatId"),
  CONSTRAINT "PrimaryEventSeatAssignment_eventSeatId_organizerId_eventId_layoutSnapshotId_fkey" FOREIGN KEY ("eventSeatId", "organizerId", "eventId", "layoutSnapshotId") REFERENCES "PrimaryEventSeatInventory"("id", "organizerId", "eventId", "layoutSnapshotId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PrimaryEventSeatAssignment_activeTicketId_key" ON "PrimaryEventSeatAssignment"("activeTicketId");
CREATE INDEX "PrimaryEventSeatAssignment_organizerId_eventId_currentHolderUserId_idx" ON "PrimaryEventSeatAssignment"("organizerId", "eventId", "currentHolderUserId");
CREATE TABLE "PrimaryEventSeatTransferHistory" (
  "id" TEXT NOT NULL, "eventSeatId" TEXT NOT NULL, "fromUserId" TEXT NOT NULL, "toUserId" TEXT NOT NULL, "priorTicketId" TEXT NOT NULL, "newTicketId" TEXT NOT NULL, "requestKey" TEXT NOT NULL, "transferredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrimaryEventSeatTransferHistory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryEventSeatTransferHistory_eventSeatId_fkey" FOREIGN KEY ("eventSeatId") REFERENCES "PrimaryEventSeatAssignment"("eventSeatId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PrimaryEventSeatTransferHistory_requestKey_key" ON "PrimaryEventSeatTransferHistory"("requestKey");
CREATE INDEX "PrimaryEventSeatTransferHistory_eventSeatId_transferredAt_idx" ON "PrimaryEventSeatTransferHistory"("eventSeatId", "transferredAt");
