import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
const foundation = readFileSync(join(root, "prisma/migrations/20261211120000_add_primary_reserved_seating_foundation/migration.sql"), "utf8");
const migration = readFileSync(join(root, "prisma/migrations/20261212230000_freeze_published_primary_venue_layouts/migration.sql"), "utf8");
const inventoryMigration = readFileSync(join(root, "prisma/migrations/20261214103000_freeze_primary_event_inventory_projection/migration.sql"), "utf8");

describe("versioned venue-layout persistence guardrails", () => {
  it("keeps the versioned layout and detached snapshot schema while freezing published source configuration", () => {
    expect(schema).toContain("model PrimaryVenueLayout");
    expect(schema).toContain("@@unique([organizerId, name, version])");
    expect(schema).toContain("model PrimaryVenueSection");
    expect(schema).toContain("model PrimaryVenueRow");
    expect(schema).toContain("model PrimaryVenueSeat");
    expect(schema).toContain("model PrimaryVenueGaZone");
    expect(schema).toContain("model PrimaryEventLayoutSnapshot");
    expect(foundation).toContain("PrimaryEventLayoutSnapshot_immutable");
    expect(migration).toContain("PrimaryVenueLayout_published_immutable");
    expect(migration).toContain('NEW."configurationJson" IS DISTINCT FROM OLD."configurationJson"');
    expect(migration).toContain('NEW."configurationHash" IS DISTINCT FROM OLD."configurationHash"');
    expect(migration).toContain("create a new versioned draft");
  });

  it("freezes generated EventSeat and EventGA projection identity while retaining lifecycle updates", () => {
    expect(inventoryMigration).toContain("PrimaryEventSeatInventory_projection_immutable");
    expect(inventoryMigration).toContain("PrimaryEventGaZoneInventory_projection_immutable");
    expect(inventoryMigration).toContain('NEW."layoutSnapshotId"');
    expect(inventoryMigration).toContain('NEW."venueSeatId"');
    expect(inventoryMigration).toContain('NEW."seatCode"');
    expect(inventoryMigration).toContain('NEW."venueGaZoneId"');
    expect(inventoryMigration).toContain('NEW.capacity');
    expect(inventoryMigration).not.toContain('NEW."holdToken"');
    expect(inventoryMigration).not.toContain('NEW."admittedAt"');
    expect(inventoryMigration).not.toContain('NEW."cancelledAt"');
  });
});
