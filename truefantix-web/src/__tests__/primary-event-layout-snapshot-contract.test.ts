jest.mock("@/lib/primary/authorization", () => ({
  authorizePrimaryEvent: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/lib/primary/audit-outbox", () => ({
  recordPrimaryAuditAndOutbox: jest.fn(),
}));

import { PrimaryEventLayoutService, materializeEventLayoutInventory } from "@/lib/primary/event-layout-service";
import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";

const hash = "a".repeat(64);
const sourceConfiguration = () => ({
  name: "Small Hall",
  sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ code: "A-1" }] }] }],
});

function sourceLayout(configurationJson = sourceConfiguration()) {
  return {
    id: "layout-1",
    name: "Small Hall",
    version: 3,
    configurationHash: hash,
    configurationJson,
    sections: [{
      code: "ORCH",
      rows: [{
        code: "A",
        seats: [{
          id: "venue-seat-1", code: "A-1", label: "A1", accessibility: true,
          companionAllowed: true, isAisle: true, obstructedView: false,
          status: "ACTIVE" as const, blockedReason: null, killedAt: null,
        }],
      }],
      gaZones: [{
        id: "venue-zone-1", code: "GA", capacity: 75, status: "ACTIVE" as const,
        blockedReason: null, killedAt: null,
      }],
    }],
  };
}

function transaction(overrides: Record<string, unknown> = {}) {
  return {
    $queryRaw: jest.fn().mockResolvedValue([]),
    primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
    primaryEventLayoutSnapshot: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1" }),
    },
    primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue(sourceLayout()) },
    primaryTicketType: {
      findFirst: jest.fn().mockResolvedValue({ id: "ticket-1", name: "General admission", currency: "CAD", basePriceMinor: 4200 }),
    },
    primaryEventPriceTier: { create: jest.fn().mockResolvedValue({ id: "tier-1" }) },
    primaryEventSeatInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    primaryEventGaZoneInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    ...overrides,
  };
}

function bind(service: PrimaryEventLayoutService, requestId = "bind-1") {
  return service.bindAndMaterialize({
    actor: { id: "organizer-user", role: "USER" },
    organizerId: "organizer-1",
    eventId: "event-1",
    venueLayoutId: "layout-1",
    requestId,
  });
}

describe("event layout snapshot and inventory contract", () => {
  beforeEach(() => jest.clearAllMocks());

  it("captures a detached versioned configuration and links reserved and GA inventory to one price tier", async () => {
    const configuration = sourceConfiguration();
    const tx = transaction({ primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue(sourceLayout(configuration)) } });
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(bind(service)).resolves.toMatchObject({
      replayed: false, seatCount: 1, gaZoneCount: 1, priceTierId: "tier-1",
    });

    const snapshot = tx.primaryEventLayoutSnapshot.create.mock.calls[0][0].data;
    expect(snapshot).toMatchObject({
      sourceLayoutVersion: 3,
      sourceConfigurationHash: hash,
      configurationJson: configuration,
    });
    expect(snapshot.configurationJson).not.toBe(configuration);
    configuration.name = "Mutated source";
    expect(snapshot.configurationJson).toMatchObject({ name: "Small Hall" });
    expect(tx.primaryEventPriceTier.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      layoutSnapshotId: "snapshot-1", ticketTypeId: "ticket-1", code: "DEFAULT", faceValueMinor: 4200,
    }) });
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      venueSeatId: "venue-seat-1", layoutSnapshotId: "snapshot-1", priceTierId: "tier-1", status: "AVAILABLE",
    })] });
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      venueGaZoneId: "venue-zone-1", layoutSnapshotId: "snapshot-1", priceTierId: "tier-1", capacity: 75, status: "AVAILABLE",
    })] });
  });

  it("rejects a changed source version or fingerprint without adding inventory", async () => {
    const existing = { id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1", sourceLayoutVersion: 3, sourceConfigurationHash: hash };
    const tx = transaction({
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(existing), create: jest.fn() },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue({ version: 4, configurationHash: "b".repeat(64) }) },
    });
    const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(bind(service, "changed-source")).rejects.toThrow("EVENT_LAYOUT_SNAPSHOT_SOURCE_CHANGED");

    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("projects the same source layout into deterministic reserved and GA inventory", () => {
    const layout = sourceLayout();
    const scope = { organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", priceTierId: "tier-1" };

    const first = materializeEventLayoutInventory(layout, scope);
    const second = materializeEventLayoutInventory(layout, scope);

    expect(second).toEqual(first);
    expect(first.seats).toEqual([expect.objectContaining({ venueSeatId: "venue-seat-1", sectionCode: "ORCH", rowCode: "A", priceTierId: "tier-1" })]);
    expect(first.zones).toEqual([expect.objectContaining({ venueGaZoneId: "venue-zone-1", sectionCode: "ORCH", zoneCode: "GA", priceTierId: "tier-1" })]);
  });
});
