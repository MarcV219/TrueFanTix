import { readFileSync } from "node:fs";
import { join } from "node:path";

const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
const childFreezeMigration = readFileSync(join(process.cwd(), "prisma/migrations/20261217060000_freeze_published_primary_venue_layout_children/migration.sql"), "utf8");

function model(name: string) {
  const match = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`, "m"));
  if (!match) throw new Error(`Missing Prisma model ${name}`);
  return match[1];
}

describe("reserved-seating persistence schema contract", () => {
  it("keeps versioned venue configuration and its reserved/GA trees organizer-scoped", () => {
    expect(model("PrimaryVenueLayout")).toEqual(expect.stringContaining("configurationJson Json"));
    expect(model("PrimaryVenueLayout")).toEqual(expect.stringContaining("@@unique([organizerId, name, version])"));

    expect(model("PrimaryVenueSection")).toEqual(expect.stringContaining("layout   PrimaryVenueLayout          @relation(fields: [layoutId, organizerId], references: [id, organizerId]"));
    expect(model("PrimaryVenueRow")).toEqual(expect.stringContaining("section PrimaryVenueSection @relation(fields: [sectionId, organizerId, layoutId], references: [id, organizerId, layoutId]"));
    expect(model("PrimaryVenueSeat")).toEqual(expect.stringContaining("row            PrimaryVenueRow"));
    expect(model("PrimaryVenueSeat")).toEqual(expect.stringContaining("@@unique([rowId, code])"));
    expect(model("PrimaryVenueGaZone")).toEqual(expect.stringContaining("@@unique([layoutId, code])"));
  });

  it("binds inventory and price tiers to one immutable event layout snapshot", () => {
    const snapshot = model("PrimaryEventLayoutSnapshot");
    expect(snapshot).toEqual(expect.stringContaining("sourceConfigurationHash String"));
    expect(snapshot).toEqual(expect.stringContaining("configurationJson       Json"));
    expect(snapshot).toEqual(expect.stringContaining("@@unique([eventId])"));
    expect(snapshot).toEqual(expect.stringContaining("@@unique([id, organizerId, eventId])"));

    const tier = model("PrimaryEventPriceTier");
    expect(tier).toEqual(expect.stringContaining("layoutSnapshotId String"));
    expect(tier).toEqual(expect.stringContaining("snapshot       PrimaryEventLayoutSnapshot @relation(fields: [layoutSnapshotId, organizerId, eventId], references: [id, organizerId, eventId]"));
    expect(tier).toEqual(expect.stringContaining("@@unique([id, organizerId, eventId, layoutSnapshotId])"));

    for (const inventoryModel of ["PrimaryEventSeatInventory", "PrimaryEventGaZoneInventory"]) {
      const inventory = model(inventoryModel);
      expect(inventory).toEqual(expect.stringContaining("layoutSnapshotId String"));
      expect(inventory).toMatch(/snapshot\s+PrimaryEventLayoutSnapshot @relation\(fields: \[layoutSnapshotId, organizerId, eventId\], references: \[id, organizerId, eventId\]/);
      expect(inventory).toEqual(expect.stringContaining("priceTier"));
    }
    expect(model("PrimaryEventSeatInventory")).toEqual(expect.stringContaining("version          Int                    @default(0)"));
    expect(model("PrimaryEventSeatInventory")).toEqual(expect.stringContaining("@@unique([eventId, venueSeatId])"));
    expect(model("PrimaryEventGaZoneInventory")).toEqual(expect.stringContaining("@@unique([eventId, venueGaZoneId])"));
  });

  it("keeps payment holds and issued-ticket lifecycle links in the same snapshot scope", () => {
    const holdBinding = model("PrimaryPaymentSeatHoldBinding");
    expect(holdBinding).toEqual(expect.stringContaining("paymentAttemptId String   @id"));
    expect(holdBinding).toEqual(expect.stringContaining("seatIds          Json"));
    expect(holdBinding).toEqual(expect.stringContaining("snapshot       PrimaryEventLayoutSnapshot @relation(fields: [layoutSnapshotId, organizerId, eventId], references: [id, organizerId, eventId]"));

    const lifecycle = model("PrimaryEventSeatLifecycleLink");
    expect(lifecycle).toEqual(expect.stringContaining("eventSeatId       String   @unique"));
    expect(lifecycle).toEqual(expect.stringContaining("admissionTicketId String   @unique"));
    expect(lifecycle).toEqual(expect.stringContaining("eventSeat       PrimaryEventSeatInventory @relation(fields: [eventSeatId, organizerId, eventId, layoutSnapshotId], references: [id, organizerId, eventId, layoutSnapshotId]"));
    expect(lifecycle).toEqual(expect.stringContaining("admissionTicket PrimaryAdmissionTicket     @relation(fields: [admissionTicketId, orderLineId], references: [id, orderLineId]"));
    expect(lifecycle).toEqual(expect.stringContaining("@@unique([eventSeatId, organizerId, eventId, layoutSnapshotId])"));
  });

  it("freezes the complete canonical venue tree when a layout version is published", () => {
    expect(childFreezeMigration).toContain("CREATE FUNCTION prevent_published_primary_venue_layout_child_mutation()");
    expect(childFreezeMigration).toContain("layout_status IS NOT NULL AND layout_status <> 'DRAFT'");
    for (const entity of ["PrimaryVenueSection", "PrimaryVenueRow", "PrimaryVenueSeat", "PrimaryVenueGaZone"]) {
      expect(childFreezeMigration).toContain(`CREATE TRIGGER \"${entity}_published_layout_immutable\"`);
      expect(childFreezeMigration).toContain(`ON \"${entity}\"`);
    }
  });
});
