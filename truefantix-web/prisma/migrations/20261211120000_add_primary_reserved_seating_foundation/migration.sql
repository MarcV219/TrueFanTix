-- Additive, forward-only reserved-seating foundation. The existing GA
-- reservation/order/admission lifecycle remains untouched by this migration.

CREATE TYPE "PrimaryVenueLayoutStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "PrimaryVenueSectionKind" AS ENUM ('RESERVED_SEATING', 'GENERAL_ADMISSION');
CREATE TYPE "PrimaryVenueInventoryStatus" AS ENUM ('ACTIVE', 'BLOCKED', 'PRODUCTION_KILLED');
CREATE TYPE "PrimaryEventLayoutSnapshotStatus" AS ENUM ('BOUND');
CREATE TYPE "PrimaryEventSeatStatus" AS ENUM ('AVAILABLE', 'HELD', 'SOLD', 'BLOCKED', 'PRODUCTION_KILLED');
CREATE TYPE "PrimaryEventPriceTierStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'RETIRED');

CREATE TABLE "PrimaryVenueLayout" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PrimaryVenueLayoutStatus" NOT NULL DEFAULT 'DRAFT',
  "configurationJson" JSONB NOT NULL,
  "configurationHash" TEXT NOT NULL,
  "publishedAt" TIMESTAMP(3),
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryVenueLayout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryVenueLayout_version_check" CHECK ("version" > 0),
  CONSTRAINT "PrimaryVenueLayout_lifecycle_check" CHECK (
    ("status" = 'DRAFT' AND "publishedAt" IS NULL AND "archivedAt" IS NULL)
    OR ("status" = 'PUBLISHED' AND "publishedAt" IS NOT NULL AND "archivedAt" IS NULL)
    OR ("status" = 'ARCHIVED' AND "publishedAt" IS NOT NULL AND "archivedAt" IS NOT NULL)
  )
);

CREATE TABLE "PrimaryVenueSection" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "layoutId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" "PrimaryVenueSectionKind" NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryVenueSection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryVenueSection_sortOrder_check" CHECK ("sortOrder" >= 0)
);

CREATE TABLE "PrimaryVenueRow" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "layoutId" TEXT NOT NULL,
  "sectionId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryVenueRow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryVenueRow_sortOrder_check" CHECK ("sortOrder" >= 0)
);

CREATE TABLE "PrimaryVenueSeat" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "layoutId" TEXT NOT NULL,
  "sectionId" TEXT NOT NULL,
  "rowId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL,
  "accessibility" BOOLEAN NOT NULL DEFAULT false,
  "companionAllowed" BOOLEAN NOT NULL DEFAULT false,
  "isAisle" BOOLEAN NOT NULL DEFAULT false,
  "obstructedView" BOOLEAN NOT NULL DEFAULT false,
  "status" "PrimaryVenueInventoryStatus" NOT NULL DEFAULT 'ACTIVE',
  "blockedReason" TEXT,
  "killedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryVenueSeat_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryVenueSeat_sortOrder_check" CHECK ("sortOrder" >= 0),
  CONSTRAINT "PrimaryVenueSeat_state_metadata_check" CHECK (
    ("status" = 'ACTIVE' AND "blockedReason" IS NULL AND "killedAt" IS NULL)
    OR ("status" = 'BLOCKED' AND "blockedReason" IS NOT NULL AND "killedAt" IS NULL)
    OR ("status" = 'PRODUCTION_KILLED' AND "killedAt" IS NOT NULL)
  )
);

CREATE TABLE "PrimaryVenueGaZone" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "layoutId" TEXT NOT NULL,
  "sectionId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL,
  "accessibility" BOOLEAN NOT NULL DEFAULT false,
  "status" "PrimaryVenueInventoryStatus" NOT NULL DEFAULT 'ACTIVE',
  "blockedReason" TEXT,
  "killedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryVenueGaZone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryVenueGaZone_capacity_check" CHECK ("capacity" > 0),
  CONSTRAINT "PrimaryVenueGaZone_state_metadata_check" CHECK (
    ("status" = 'ACTIVE' AND "blockedReason" IS NULL AND "killedAt" IS NULL)
    OR ("status" = 'BLOCKED' AND "blockedReason" IS NOT NULL AND "killedAt" IS NULL)
    OR ("status" = 'PRODUCTION_KILLED' AND "killedAt" IS NOT NULL)
  )
);

CREATE TABLE "PrimaryEventLayoutSnapshot" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "venueLayoutId" TEXT NOT NULL,
  "sourceLayoutName" TEXT NOT NULL,
  "sourceLayoutVersion" INTEGER NOT NULL,
  "sourceConfigurationHash" TEXT NOT NULL,
  "configurationJson" JSONB NOT NULL,
  "status" "PrimaryEventLayoutSnapshotStatus" NOT NULL DEFAULT 'BOUND',
  "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrimaryEventLayoutSnapshot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryEventLayoutSnapshot_version_check" CHECK ("sourceLayoutVersion" > 0)
);

CREATE TABLE "PrimaryEventPriceTier" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "layoutSnapshotId" TEXT NOT NULL,
  "ticketTypeId" TEXT,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "faceValueMinor" INTEGER NOT NULL,
  "status" "PrimaryEventPriceTierStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryEventPriceTier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryEventPriceTier_faceValueMinor_check" CHECK ("faceValueMinor" >= 0)
);

CREATE TABLE "PrimaryEventSeatInventory" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "layoutSnapshotId" TEXT NOT NULL,
  "venueSeatId" TEXT NOT NULL,
  "priceTierId" TEXT,
  "sectionCode" TEXT NOT NULL,
  "rowCode" TEXT NOT NULL,
  "seatCode" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "accessibility" BOOLEAN NOT NULL DEFAULT false,
  "companionAllowed" BOOLEAN NOT NULL DEFAULT false,
  "isAisle" BOOLEAN NOT NULL DEFAULT false,
  "obstructedView" BOOLEAN NOT NULL DEFAULT false,
  "status" "PrimaryEventSeatStatus" NOT NULL DEFAULT 'AVAILABLE',
  "blockedReason" TEXT,
  "killedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryEventSeatInventory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryEventSeatInventory_state_metadata_check" CHECK (
    ("status" IN ('AVAILABLE', 'HELD', 'SOLD') AND "blockedReason" IS NULL AND "killedAt" IS NULL)
    OR ("status" = 'BLOCKED' AND "blockedReason" IS NOT NULL AND "killedAt" IS NULL)
    OR ("status" = 'PRODUCTION_KILLED' AND "killedAt" IS NOT NULL)
  )
);

CREATE TABLE "PrimaryEventGaZoneInventory" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "layoutSnapshotId" TEXT NOT NULL,
  "venueGaZoneId" TEXT NOT NULL,
  "priceTierId" TEXT,
  "sectionCode" TEXT NOT NULL,
  "zoneCode" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL,
  "status" "PrimaryEventSeatStatus" NOT NULL DEFAULT 'AVAILABLE',
  "blockedReason" TEXT,
  "killedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PrimaryEventGaZoneInventory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PrimaryEventGaZoneInventory_capacity_check" CHECK ("capacity" > 0),
  CONSTRAINT "PrimaryEventGaZoneInventory_state_metadata_check" CHECK (
    ("status" IN ('AVAILABLE', 'HELD', 'SOLD') AND "blockedReason" IS NULL AND "killedAt" IS NULL)
    OR ("status" = 'BLOCKED' AND "blockedReason" IS NOT NULL AND "killedAt" IS NULL)
    OR ("status" = 'PRODUCTION_KILLED' AND "killedAt" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "PrimaryVenueLayout_id_organizerId_key" ON "PrimaryVenueLayout"("id", "organizerId");
CREATE UNIQUE INDEX "PrimaryVenueLayout_organizerId_name_version_key" ON "PrimaryVenueLayout"("organizerId", "name", "version");
CREATE INDEX "PrimaryVenueLayout_organizerId_status_createdAt_idx" ON "PrimaryVenueLayout"("organizerId", "status", "createdAt");
CREATE UNIQUE INDEX "PrimaryVenueSection_id_organizerId_layoutId_key" ON "PrimaryVenueSection"("id", "organizerId", "layoutId");
CREATE UNIQUE INDEX "PrimaryVenueSection_layoutId_code_key" ON "PrimaryVenueSection"("layoutId", "code");
CREATE UNIQUE INDEX "PrimaryVenueSection_layoutId_sortOrder_key" ON "PrimaryVenueSection"("layoutId", "sortOrder");
CREATE INDEX "PrimaryVenueSection_organizerId_layoutId_kind_idx" ON "PrimaryVenueSection"("organizerId", "layoutId", "kind");
CREATE UNIQUE INDEX "PrimaryVenueRow_id_organizerId_layoutId_sectionId_key" ON "PrimaryVenueRow"("id", "organizerId", "layoutId", "sectionId");
CREATE UNIQUE INDEX "PrimaryVenueRow_sectionId_code_key" ON "PrimaryVenueRow"("sectionId", "code");
CREATE UNIQUE INDEX "PrimaryVenueRow_sectionId_sortOrder_key" ON "PrimaryVenueRow"("sectionId", "sortOrder");
CREATE INDEX "PrimaryVenueRow_organizerId_layoutId_sectionId_idx" ON "PrimaryVenueRow"("organizerId", "layoutId", "sectionId");
CREATE UNIQUE INDEX "PrimaryVenueSeat_id_organizerId_layoutId_key" ON "PrimaryVenueSeat"("id", "organizerId", "layoutId");
CREATE UNIQUE INDEX "PrimaryVenueSeat_id_organizerId_key" ON "PrimaryVenueSeat"("id", "organizerId");
CREATE UNIQUE INDEX "PrimaryVenueSeat_layoutId_code_key" ON "PrimaryVenueSeat"("layoutId", "code");
CREATE UNIQUE INDEX "PrimaryVenueSeat_rowId_code_key" ON "PrimaryVenueSeat"("rowId", "code");
CREATE UNIQUE INDEX "PrimaryVenueSeat_rowId_sortOrder_key" ON "PrimaryVenueSeat"("rowId", "sortOrder");
CREATE INDEX "PrimaryVenueSeat_organizerId_layoutId_sectionId_status_idx" ON "PrimaryVenueSeat"("organizerId", "layoutId", "sectionId", "status");
CREATE UNIQUE INDEX "PrimaryVenueGaZone_id_organizerId_layoutId_key" ON "PrimaryVenueGaZone"("id", "organizerId", "layoutId");
CREATE UNIQUE INDEX "PrimaryVenueGaZone_id_organizerId_key" ON "PrimaryVenueGaZone"("id", "organizerId");
CREATE UNIQUE INDEX "PrimaryVenueGaZone_layoutId_code_key" ON "PrimaryVenueGaZone"("layoutId", "code");
CREATE INDEX "PrimaryVenueGaZone_organizerId_layoutId_sectionId_status_idx" ON "PrimaryVenueGaZone"("organizerId", "layoutId", "sectionId", "status");
CREATE UNIQUE INDEX "PrimaryEventLayoutSnapshot_eventId_key" ON "PrimaryEventLayoutSnapshot"("eventId");
CREATE UNIQUE INDEX "PrimaryEventLayoutSnapshot_eventId_organizerId_key" ON "PrimaryEventLayoutSnapshot"("eventId", "organizerId");
CREATE UNIQUE INDEX "PrimaryEventLayoutSnapshot_id_organizerId_eventId_key" ON "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId");
CREATE UNIQUE INDEX "PrimaryEventLayoutSnapshot_id_organizerId_eventId_venueLayoutId_key" ON "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId", "venueLayoutId");
CREATE INDEX "PrimaryEventLayoutSnapshot_organizerId_venueLayoutId_boundAt_idx" ON "PrimaryEventLayoutSnapshot"("organizerId", "venueLayoutId", "boundAt");
CREATE UNIQUE INDEX "PrimaryEventPriceTier_id_organizerId_eventId_layoutSnapshotId_key" ON "PrimaryEventPriceTier"("id", "organizerId", "eventId", "layoutSnapshotId");
CREATE UNIQUE INDEX "PrimaryEventPriceTier_eventId_code_key" ON "PrimaryEventPriceTier"("eventId", "code");
CREATE INDEX "PrimaryEventPriceTier_organizerId_eventId_status_idx" ON "PrimaryEventPriceTier"("organizerId", "eventId", "status");
CREATE INDEX "PrimaryEventPriceTier_ticketTypeId_idx" ON "PrimaryEventPriceTier"("ticketTypeId");
CREATE UNIQUE INDEX "PrimaryEventSeatInventory_id_organizerId_eventId_layoutSnapshotId_key" ON "PrimaryEventSeatInventory"("id", "organizerId", "eventId", "layoutSnapshotId");
CREATE UNIQUE INDEX "PrimaryEventSeatInventory_eventId_venueSeatId_key" ON "PrimaryEventSeatInventory"("eventId", "venueSeatId");
CREATE UNIQUE INDEX "PrimaryEventSeatInventory_eventId_sectionCode_rowCode_seatCode_key" ON "PrimaryEventSeatInventory"("eventId", "sectionCode", "rowCode", "seatCode");
CREATE INDEX "PrimaryEventSeatInventory_organizerId_eventId_status_idx" ON "PrimaryEventSeatInventory"("organizerId", "eventId", "status");
CREATE INDEX "PrimaryEventSeatInventory_priceTierId_status_idx" ON "PrimaryEventSeatInventory"("priceTierId", "status");
CREATE UNIQUE INDEX "PrimaryEventGaZoneInventory_eventId_venueGaZoneId_key" ON "PrimaryEventGaZoneInventory"("eventId", "venueGaZoneId");
CREATE UNIQUE INDEX "PrimaryEventGaZoneInventory_eventId_sectionCode_zoneCode_key" ON "PrimaryEventGaZoneInventory"("eventId", "sectionCode", "zoneCode");
CREATE INDEX "PrimaryEventGaZoneInventory_organizerId_eventId_status_idx" ON "PrimaryEventGaZoneInventory"("organizerId", "eventId", "status");
CREATE INDEX "PrimaryEventGaZoneInventory_priceTierId_status_idx" ON "PrimaryEventGaZoneInventory"("priceTierId", "status");

ALTER TABLE "PrimaryVenueLayout" ADD CONSTRAINT "PrimaryVenueLayout_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "PrimaryOrganizer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryVenueSection" ADD CONSTRAINT "PrimaryVenueSection_layoutId_organizerId_fkey" FOREIGN KEY ("layoutId", "organizerId") REFERENCES "PrimaryVenueLayout"("id", "organizerId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryVenueRow" ADD CONSTRAINT "PrimaryVenueRow_sectionId_organizerId_layoutId_fkey" FOREIGN KEY ("sectionId", "organizerId", "layoutId") REFERENCES "PrimaryVenueSection"("id", "organizerId", "layoutId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryVenueSeat" ADD CONSTRAINT "PrimaryVenueSeat_sectionId_organizerId_layoutId_fkey" FOREIGN KEY ("sectionId", "organizerId", "layoutId") REFERENCES "PrimaryVenueSection"("id", "organizerId", "layoutId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryVenueSeat" ADD CONSTRAINT "PrimaryVenueSeat_rowId_organizerId_layoutId_sectionId_fkey" FOREIGN KEY ("rowId", "organizerId", "layoutId", "sectionId") REFERENCES "PrimaryVenueRow"("id", "organizerId", "layoutId", "sectionId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryVenueGaZone" ADD CONSTRAINT "PrimaryVenueGaZone_sectionId_organizerId_layoutId_fkey" FOREIGN KEY ("sectionId", "organizerId", "layoutId") REFERENCES "PrimaryVenueSection"("id", "organizerId", "layoutId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventLayoutSnapshot" ADD CONSTRAINT "PrimaryEventLayoutSnapshot_eventId_organizerId_fkey" FOREIGN KEY ("eventId", "organizerId") REFERENCES "PrimaryEvent"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventLayoutSnapshot" ADD CONSTRAINT "PrimaryEventLayoutSnapshot_venueLayoutId_organizerId_fkey" FOREIGN KEY ("venueLayoutId", "organizerId") REFERENCES "PrimaryVenueLayout"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventPriceTier" ADD CONSTRAINT "PrimaryEventPriceTier_eventId_organizerId_fkey" FOREIGN KEY ("eventId", "organizerId") REFERENCES "PrimaryEvent"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventPriceTier" ADD CONSTRAINT "PrimaryEventPriceTier_layoutSnapshotId_organizerId_eventId_fkey" FOREIGN KEY ("layoutSnapshotId", "organizerId", "eventId") REFERENCES "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventPriceTier" ADD CONSTRAINT "PrimaryEventPriceTier_ticketTypeId_organizerId_eventId_fkey" FOREIGN KEY ("ticketTypeId", "organizerId", "eventId") REFERENCES "PrimaryTicketType"("id", "organizerId", "eventId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatInventory" ADD CONSTRAINT "PrimaryEventSeatInventory_eventId_organizerId_fkey" FOREIGN KEY ("eventId", "organizerId") REFERENCES "PrimaryEvent"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatInventory" ADD CONSTRAINT "PrimaryEventSeatInventory_layoutSnapshotId_organizerId_eventId_fkey" FOREIGN KEY ("layoutSnapshotId", "organizerId", "eventId") REFERENCES "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatInventory" ADD CONSTRAINT "PrimaryEventSeatInventory_venueSeatId_organizerId_fkey" FOREIGN KEY ("venueSeatId", "organizerId") REFERENCES "PrimaryVenueSeat"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventSeatInventory" ADD CONSTRAINT "PrimaryEventSeatInventory_priceTierId_organizerId_eventId_layoutSnapshotId_fkey" FOREIGN KEY ("priceTierId", "organizerId", "eventId", "layoutSnapshotId") REFERENCES "PrimaryEventPriceTier"("id", "organizerId", "eventId", "layoutSnapshotId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventGaZoneInventory" ADD CONSTRAINT "PrimaryEventGaZoneInventory_eventId_organizerId_fkey" FOREIGN KEY ("eventId", "organizerId") REFERENCES "PrimaryEvent"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventGaZoneInventory" ADD CONSTRAINT "PrimaryEventGaZoneInventory_layoutSnapshotId_organizerId_eventId_fkey" FOREIGN KEY ("layoutSnapshotId", "organizerId", "eventId") REFERENCES "PrimaryEventLayoutSnapshot"("id", "organizerId", "eventId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventGaZoneInventory" ADD CONSTRAINT "PrimaryEventGaZoneInventory_venueGaZoneId_organizerId_fkey" FOREIGN KEY ("venueGaZoneId", "organizerId") REFERENCES "PrimaryVenueGaZone"("id", "organizerId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrimaryEventGaZoneInventory" ADD CONSTRAINT "PrimaryEventGaZoneInventory_priceTierId_organizerId_eventId_layoutSnapshotId_fkey" FOREIGN KEY ("priceTierId", "organizerId", "eventId", "layoutSnapshotId") REFERENCES "PrimaryEventPriceTier"("id", "organizerId", "eventId", "layoutSnapshotId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_primary_event_layout_snapshot_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PrimaryEventLayoutSnapshot rows are immutable once bound';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryEventLayoutSnapshot_immutable"
  BEFORE UPDATE OR DELETE ON "PrimaryEventLayoutSnapshot"
  FOR EACH ROW EXECUTE FUNCTION prevent_primary_event_layout_snapshot_mutation();
