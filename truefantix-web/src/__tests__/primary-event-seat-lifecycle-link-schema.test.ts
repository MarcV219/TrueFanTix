import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
const migration = readFileSync(join(root, "prisma/migrations/20261212220000_add_primary_event_seat_lifecycle_links/migration.sql"), "utf8");

describe("primary reserved-seat lifecycle linkage schema", () => {
  it("binds one event seat to one admission ticket and its matching order line", () => {
    expect(schema).toContain("model PrimaryEventSeatLifecycleLink");
    expect(schema).toContain("eventSeatId       String   @unique");
    expect(schema).toContain("admissionTicketId String   @unique");
    expect(schema).toContain("@relation(fields: [admissionTicketId, orderLineId], references: [id, orderLineId]");
    expect(migration).toContain('FOREIGN KEY ("admissionTicketId", "orderLineId")');
    expect(migration).toContain('REFERENCES "PrimaryAdmissionTicket"("id", "orderLineId")');
  });

  it("requires seat scope and routes refunds through the ticket claim", () => {
    expect(schema).toContain("@relation(fields: [eventSeatId, organizerId, eventId, layoutSnapshotId]");
    expect(schema).toContain("@relation(fields: [admissionTicketId, refundId], references: [admissionTicketId, refundId]");
    expect(migration).toContain('REFERENCES "PrimaryEventSeatInventory"("id", "organizerId", "eventId", "layoutSnapshotId")');
    expect(migration).toContain('REFERENCES "PrimaryRefundTicketClaim"("admissionTicketId", "refundId")');
  });
});
