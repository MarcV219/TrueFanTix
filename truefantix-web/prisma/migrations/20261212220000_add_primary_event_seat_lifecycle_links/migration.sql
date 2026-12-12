-- Reserved seats were introduced after the established GA lifecycle. This
-- bridge is additive and makes a reserved seat's order-line, admission ticket,
-- and optional refund claim relationship durable and scope-safe.
ALTER TABLE "PrimaryAdmissionTicket"
  ADD CONSTRAINT "PrimaryAdmissionTicket_id_orderLineId_key" UNIQUE ("id", "orderLineId");

CREATE TABLE "PrimaryEventSeatLifecycleLink" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "layoutSnapshotId" TEXT NOT NULL,
  "eventSeatId" TEXT NOT NULL,
  "orderLineId" TEXT NOT NULL,
  "admissionTicketId" TEXT NOT NULL,
  "refundId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryEventSeatLifecycleLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PrimaryEventSeatLifecycleLink_eventSeatId_key"
  ON "PrimaryEventSeatLifecycleLink"("eventSeatId");
CREATE UNIQUE INDEX "PrimaryEventSeatLifecycleLink_admissionTicketId_key"
  ON "PrimaryEventSeatLifecycleLink"("admissionTicketId");
CREATE UNIQUE INDEX "PrimaryEventSeatLifecycleLink_admissionTicketId_orderLineId_key"
  ON "PrimaryEventSeatLifecycleLink"("admissionTicketId", "orderLineId");
CREATE UNIQUE INDEX "PrimaryEventSeatLifecycleLink_admissionTicketId_refundId_key"
  ON "PrimaryEventSeatLifecycleLink"("admissionTicketId", "refundId");
CREATE UNIQUE INDEX "PrimaryEventSeatLifecycleLink_eventSeatId_organizerId_eventId_layoutSnapshotId_key"
  ON "PrimaryEventSeatLifecycleLink"("eventSeatId", "organizerId", "eventId", "layoutSnapshotId");
CREATE INDEX "PrimaryEventSeatLifecycleLink_organizerId_eventId_orderLineId_idx"
  ON "PrimaryEventSeatLifecycleLink"("organizerId", "eventId", "orderLineId");
CREATE INDEX "PrimaryEventSeatLifecycleLink_refundId_idx"
  ON "PrimaryEventSeatLifecycleLink"("refundId");

ALTER TABLE "PrimaryEventSeatLifecycleLink"
  ADD CONSTRAINT "PrimaryEventSeatLifecycleLink_eventSeat_scope_fkey"
  FOREIGN KEY ("eventSeatId", "organizerId", "eventId", "layoutSnapshotId")
  REFERENCES "PrimaryEventSeatInventory"("id", "organizerId", "eventId", "layoutSnapshotId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatLifecycleLink"
  ADD CONSTRAINT "PrimaryEventSeatLifecycleLink_admissionTicket_orderLine_fkey"
  FOREIGN KEY ("admissionTicketId", "orderLineId")
  REFERENCES "PrimaryAdmissionTicket"("id", "orderLineId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatLifecycleLink"
  ADD CONSTRAINT "PrimaryEventSeatLifecycleLink_refundClaim_fkey"
  FOREIGN KEY ("admissionTicketId", "refundId")
  REFERENCES "PrimaryRefundTicketClaim"("admissionTicketId", "refundId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
