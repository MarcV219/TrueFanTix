CREATE TABLE "PrimaryPaymentSeatHoldBinding" (
  "paymentAttemptId" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "buyerUserId" TEXT NOT NULL,
  "layoutSnapshotId" TEXT NOT NULL,
  "holdToken" TEXT NOT NULL,
  "seatIds" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrimaryPaymentSeatHoldBinding_pkey" PRIMARY KEY ("paymentAttemptId"),
  CONSTRAINT "PrimaryPaymentSeatHoldBinding_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PrimaryPaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PrimaryPaymentSeatHoldBinding_layoutSnapshotId_organizerId_eventId_fkey" FOREIGN KEY ("layoutSnapshotId", "organizerId", "eventId") REFERENCES "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PrimaryPaymentSeatHoldBinding_organizerId_eventId_layoutSnapshotId_idx" ON "PrimaryPaymentSeatHoldBinding"("organizerId", "eventId", "layoutSnapshotId");
CREATE INDEX "PrimaryPaymentSeatHoldBinding_holdToken_idx" ON "PrimaryPaymentSeatHoldBinding"("holdToken");
