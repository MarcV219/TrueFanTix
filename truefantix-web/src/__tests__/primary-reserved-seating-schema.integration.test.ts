/** @jest-environment node */
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const databaseUrl = process.env.PRIMARY_INTEGRATION_DATABASE_URL;

if (!databaseUrl) {
  describe.skip("primary reserved seating PostgreSQL integration", () => {
    it("requires an isolated database", () => undefined);
  });
} else {
  describe("primary reserved seating PostgreSQL integration", () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const db = new PrismaClient({ adapter: new PrismaPg(pool) });
    const now = new Date("2039-01-02T12:00:00.000Z");
    const runId = `${process.pid}-${Date.now()}`;
    let sequence = 0;

    async function seed(prefix: string) {
      const n = ++sequence;
      const user = await db.user.create({ data: {
        email: `${prefix}-${runId}-${n}@example.test`, passwordHash: "synthetic", emailVerifiedAt: now,
        firstName: "Reserved", lastName: `${n}`, phone: `+5${String(Date.now() + n).slice(-10)}`,
        phoneVerifiedAt: now, streetAddress1: "1 Test", city: "Toronto", region: "ON", postalCode: "A1A1A1", country: "CA",
      } });
      const organizer = await db.primaryOrganizer.create({ data: {
        legalName: `Reserved ${n}`, displayName: `Reserved ${n}`, addressLine1: "1 Test", city: "Toronto", region: "ON",
        postalCode: "A1A1A1", country: "CA", supportEmail: `${prefix}-org-${runId}-${n}@example.test`, status: "APPROVED", createdByUserId: user.id,
      } });
      const event = await db.primaryEvent.create({ data: {
        organizerId: organizer.id, title: "Reserved Event", description: "Synthetic", category: "CONCERT", venueName: "Hall",
        venueAddressLine1: "1 Test", venueCity: "Toronto", venueRegion: "ON", venuePostalCode: "A1A1A1", venueCountry: "CA",
        startsAtLocal: new Date("2040-01-01T19:00:00Z"), endsAtLocal: new Date("2040-01-01T22:00:00Z"), timezone: "America/Toronto",
        contactEmail: "events@example.test", draftPolicyText: "Synthetic", totalCapacity: 10, status: "APPROVED",
      } });
      const ticketType = await db.primaryTicketType.create({ data: {
        organizerId: organizer.id, eventId: event.id, name: "Existing GA", allocatedQuantity: 10, currency: "CAD", basePriceMinor: 2500,
      } });
      return { organizer, event, ticketType };
    }

    async function bindLayout(scope: Awaited<ReturnType<typeof seed>>) {
      const configurationJson = { version: 1, sections: ["ORCH"] };
      const layout = await db.primaryVenueLayout.create({ data: {
        organizerId: scope.organizer.id, name: "Test Hall", version: 1, status: "PUBLISHED", configurationJson,
        configurationHash: "a".repeat(64), publishedAt: now,
      } });
      const section = await db.primaryVenueSection.create({ data: {
        organizerId: scope.organizer.id, layoutId: layout.id, code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", sortOrder: 0,
      } });
      const row = await db.primaryVenueRow.create({ data: {
        organizerId: scope.organizer.id, layoutId: layout.id, sectionId: section.id, code: "A", label: "Row A", sortOrder: 0,
      } });
      const seat = await db.primaryVenueSeat.create({ data: {
        organizerId: scope.organizer.id, layoutId: layout.id, sectionId: section.id, rowId: row.id, code: "1", label: "A1", sortOrder: 0,
        accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false,
      } });
      const gaZone = await db.primaryVenueGaZone.create({ data: {
        organizerId: scope.organizer.id, layoutId: layout.id, sectionId: section.id, code: "LAWN", name: "Lawn", capacity: 100,
      } });
      const snapshot = await db.primaryEventLayoutSnapshot.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, venueLayoutId: layout.id, sourceLayoutName: layout.name,
        sourceLayoutVersion: layout.version, sourceConfigurationHash: layout.configurationHash, configurationJson,
      } });
      const tier = await db.primaryEventPriceTier.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: snapshot.id, ticketTypeId: scope.ticketType.id,
        code: "ORCH-REG", name: "Orchestra Regular", currency: "CAD", faceValueMinor: 7500,
      } });
      return { layout, section, row, seat, gaZone, snapshot, tier };
    }

    afterAll(async () => {
      await db.$disconnect();
      await pool.end();
    });

    it("binds a versioned layout snapshot with auditable seat, GA-zone, and price-tier inventory without changing GA ticket types", async () => {
      const scope = await seed("reserved-foundation");
      const bound = await bindLayout(scope);
      const seatInventory = await db.primaryEventSeatInventory.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: bound.snapshot.id, venueSeatId: bound.seat.id,
        priceTierId: bound.tier.id, sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1",
        accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false,
      } });
      const gaInventory = await db.primaryEventGaZoneInventory.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: bound.snapshot.id, venueGaZoneId: bound.gaZone.id,
        priceTierId: bound.tier.id, sectionCode: "ORCH", zoneCode: "LAWN", capacity: 100,
      } });

      expect(seatInventory.status).toBe("AVAILABLE");
      expect(gaInventory.status).toBe("AVAILABLE");
      expect((await db.primaryTicketType.findUniqueOrThrow({ where: { id: scope.ticketType.id } })).allocatedQuantity).toBe(10);
      expect((await db.primaryInventoryReservation.count({ where: { eventId: scope.event.id } }))).toBe(0);
    });

    it("rejects cross-tenant inventory, malformed blocked state, and duplicate source-seat inventory", async () => {
      const owner = await seed("reserved-owner");
      const bound = await bindLayout(owner);
      const foreign = await seed("reserved-foreign");
      const foreignBound = await bindLayout(foreign);

      await expect(db.primaryEventSeatInventory.create({ data: {
        organizerId: foreign.organizer.id, eventId: foreign.event.id, layoutSnapshotId: foreignBound.snapshot.id, venueSeatId: bound.seat.id,
        sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1",
      } })).rejects.toBeTruthy();
      await expect(db.primaryVenueSeat.create({ data: {
        organizerId: owner.organizer.id, layoutId: bound.layout.id, sectionId: bound.section.id, rowId: bound.row.id,
        code: "2", label: "A2", sortOrder: 1, status: "BLOCKED",
      } })).rejects.toBeTruthy();
      await db.primaryEventSeatInventory.create({ data: {
        organizerId: owner.organizer.id, eventId: owner.event.id, layoutSnapshotId: bound.snapshot.id, venueSeatId: bound.seat.id,
        sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1",
      } });
      await expect(db.primaryEventSeatInventory.create({ data: {
        organizerId: owner.organizer.id, eventId: owner.event.id, layoutSnapshotId: bound.snapshot.id, venueSeatId: bound.seat.id,
        sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1 duplicate",
      } })).rejects.toBeTruthy();
    });

    it("makes event-layout bindings immutable after they are created", async () => {
      const scope = await seed("reserved-immutable");
      const bound = await bindLayout(scope);
      await expect(db.primaryEventLayoutSnapshot.update({ where: { id: bound.snapshot.id }, data: { sourceLayoutName: "Changed" } })).rejects.toThrow(/immutable/i);
      await expect(db.primaryEventLayoutSnapshot.delete({ where: { id: bound.snapshot.id } })).rejects.toThrow(/immutable/i);
    });
  });
}
