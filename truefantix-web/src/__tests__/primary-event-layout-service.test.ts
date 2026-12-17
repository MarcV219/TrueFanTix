jest.mock("@/lib/primary/authorization", () => ({
  ...jest.requireActual("@/lib/primary/authorization"),
  authorizePrimaryEvent: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/lib/primary/audit-outbox", () => ({
  recordPrimaryAuditAndOutbox: jest.fn(),
}));

import { PrimaryEventLayoutService, materializeEventLayoutInventory } from "@/lib/primary/event-layout-service";
import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { authorizePrimaryEvent, PrimaryAccessError } from "@/lib/primary/authorization";

const mockedAuthorizePrimaryEvent = authorizePrimaryEvent as jest.MockedFunction<typeof authorizePrimaryEvent>;

describe("primary event layout inventory materialization", () => {
  beforeEach(() => jest.clearAllMocks());

  it("copies source attributes and preserves blocked or production-killed inventory deterministically", () => {
    const result = materializeEventLayoutInventory({
      sections: [{
        code: "ORCH",
        rows: [{
          code: "A",
          seats: [
            { id: "seat-active", code: "1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "ACTIVE", blockedReason: null, killedAt: null },
            { id: "seat-blocked", code: "2", label: "A2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: true, status: "BLOCKED", blockedReason: "OBSTRUCTED", killedAt: null },
            { id: "seat-killed", code: "3", label: "A3", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "PRODUCTION_KILLED", blockedReason: "REMOVED", killedAt: new Date("2026-01-01T00:00:00.000Z") },
          ],
        }],
        gaZones: [
          { id: "ga-active", code: "GA", capacity: 50, status: "ACTIVE", blockedReason: null, killedAt: null },
          { id: "ga-blocked", code: "GA-HOLD", capacity: 10, status: "BLOCKED", blockedReason: "HOLD", killedAt: null },
        ],
      }],
    }, { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1" });

    expect(result.seats).toEqual([
      expect.objectContaining({ venueSeatId: "seat-active", sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "AVAILABLE" }),
      expect.objectContaining({ venueSeatId: "seat-blocked", status: "BLOCKED", blockedReason: "OBSTRUCTED", obstructedView: true }),
      expect.objectContaining({ venueSeatId: "seat-killed", status: "PRODUCTION_KILLED", blockedReason: "REMOVED", killedAt: new Date("2026-01-01T00:00:00.000Z") }),
    ]);
    expect(result.zones).toEqual([
      expect.objectContaining({ venueGaZoneId: "ga-active", sectionCode: "ORCH", zoneCode: "GA", capacity: 50, status: "AVAILABLE" }),
      expect.objectContaining({ venueGaZoneId: "ga-blocked", zoneCode: "GA-HOLD", capacity: 10, status: "BLOCKED", blockedReason: "HOLD" }),
    ]);
    expect(result.seats.every((seat) => seat.organizerId === "org-1" && seat.eventId === "event-1" && seat.layoutSnapshotId === "snapshot-1")).toBe(true);
  });

  it("detaches generated seat and GA inventory timestamps from later venue-layout edits", () => {
    const seatKilledAt = new Date("2026-01-01T00:00:00.000Z");
    const zoneKilledAt = new Date("2026-01-02T00:00:00.000Z");
    const source = {
      sections: [{
        code: "ORCH", rows: [{ code: "A", seats: [{ id: "seat-1", code: "1", label: "A1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "PRODUCTION_KILLED" as const, blockedReason: null, killedAt: seatKilledAt }] }],
        gaZones: [{ id: "zone-1", code: "GA", capacity: 50, status: "PRODUCTION_KILLED" as const, blockedReason: null as string | null, killedAt: zoneKilledAt }],
      }],
    };
    const inventory = materializeEventLayoutInventory(source, { organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1" });

    seatKilledAt.setUTCFullYear(2030);
    zoneKilledAt.setUTCFullYear(2030);
    source.sections[0].rows[0].seats[0].label = "Edited A1";
    source.sections[0].rows[0].seats[0].accessibility = true;
    source.sections[0].gaZones[0].capacity = 999;
    source.sections[0].gaZones[0].blockedReason = "Edited zone";

    expect(inventory.seats[0].killedAt).toEqual(new Date("2026-01-01T00:00:00.000Z"));
    expect(inventory.zones[0].killedAt).toEqual(new Date("2026-01-02T00:00:00.000Z"));
    expect(inventory.seats[0].killedAt).not.toBe(seatKilledAt);
    expect(inventory.zones[0].killedAt).not.toBe(zoneKilledAt);
    expect(inventory.seats[0]).toMatchObject({ label: "A1", accessibility: false });
    expect(inventory.zones[0]).toMatchObject({ capacity: 50, blockedReason: null });
  });

  it("rejects a foreign organizer binding before it can materialize a layout snapshot or inventory", async () => {
    mockedAuthorizePrimaryEvent.mockRejectedValueOnce(new PrimaryAccessError("NOT_FOUND", 404));
    const tx = {
      $queryRaw: jest.fn(),
      primaryEvent: { findFirst: jest.fn() },
      primaryEventLayoutSnapshot: { findUnique: jest.fn(), create: jest.fn() },
      primaryVenueLayout: { findFirst: jest.fn() },
      primaryTicketType: { findFirst: jest.fn() },
      primaryEventPriceTier: { create: jest.fn() },
      primaryEventSeatInventory: { createMany: jest.fn() },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({
      actor: { id: "foreign-organizer-user", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "foreign-bind",
    })).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    expect(mockedAuthorizePrimaryEvent).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "foreign-organizer-user", role: "USER" }, organizerId: "org-1", eventId: "event-1", allowedRoles: ["OWNER", "EVENT_MANAGER"], allowPlatformAdmin: false,
    }));
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.primaryEvent.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryVenueLayout.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays a matching snapshot without mutating inventory or emitting new audit evidence", async () => {
    const snapshot = Object.freeze({ id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1", sourceLayoutVersion: 3, sourceConfigurationHash: "a".repeat(64) });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: {
        findUnique: jest.fn().mockResolvedValue(snapshot),
        create: jest.fn(),
      },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue({ version: 3, configurationHash: "a".repeat(64) }) },
      primaryTicketType: { findFirst: jest.fn() },
      primaryEventPriceTier: { create: jest.fn() },
      primaryEventSeatInventory: { createMany: jest.fn() },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({
      actor: { id: "user-1", role: "USER" },
      organizerId: "org-1",
      eventId: "event-1",
      venueLayoutId: "layout-1",
      requestId: "replay-request",
    })).resolves.toEqual({ snapshot, replayed: true });

    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryVenueLayout.findFirst).toHaveBeenCalledWith({ where: { id: "layout-1", organizerId: "org-1" }, select: { version: true, configurationHash: true } });
    expect(tx.primaryTicketType.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("creates a versioned, detached snapshot and materializes reserved seats and GA inventory", async () => {
    const sourceConfiguration = { name: "Small Hall", sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ code: "A-1" }] }] }] };
    const snapshot = { id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1" };
    const layout = {
      id: "layout-1", name: "Small Hall", version: 3, configurationHash: "a".repeat(64), configurationJson: sourceConfiguration,
      sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ id: "seat-1", code: "A-1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "ACTIVE", blockedReason: null, killedAt: null }] }], gaZones: [{ id: "zone-1", code: "GA", capacity: 75, status: "ACTIVE", blockedReason: null, killedAt: null }] }],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(snapshot) },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue(layout) },
      primaryTicketType: { findFirst: jest.fn().mockResolvedValue({ id: "ticket-type-1", name: "Reserved regular", currency: "CAD", basePriceMinor: 7500 }) },
      primaryEventPriceTier: { create: jest.fn().mockResolvedValue({ id: "tier-1" }) },
      primaryEventSeatInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      primaryEventGaZoneInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({ actor: { id: "user-1", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "bind-request" })).resolves.toMatchObject({ snapshot, replayed: false, seatCount: 1, gaZoneCount: 1, priceTierId: "tier-1" });

    const snapshotData = tx.primaryEventLayoutSnapshot.create.mock.calls[0][0].data;
    expect(snapshotData).toMatchObject({ sourceLayoutName: "Small Hall", sourceLayoutVersion: 3, sourceConfigurationHash: "a".repeat(64), configurationJson: sourceConfiguration });
    expect(snapshotData.configurationJson).not.toBe(sourceConfiguration);
    sourceConfiguration.name = "Mutated after bind";
    sourceConfiguration.sections[0].rows[0].seats[0].code = "MUTATED-A-1";
    expect(snapshotData.configurationJson).toMatchObject({ name: "Small Hall", sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ code: "A-1" }] }] }] });
    expect(tx.primaryEventPriceTier.create).toHaveBeenCalledWith({ data: expect.objectContaining({ layoutSnapshotId: "snapshot-1", ticketTypeId: "ticket-type-1", code: "DEFAULT", faceValueMinor: 7500 }) });
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ venueSeatId: "seat-1", seatCode: "A-1", label: "A1", accessibility: true, companionAllowed: true, status: "AVAILABLE", layoutSnapshotId: "snapshot-1", priceTierId: "tier-1" })] });
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ venueGaZoneId: "zone-1", zoneCode: "GA", capacity: 75, status: "AVAILABLE", layoutSnapshotId: "snapshot-1", priceTierId: "tier-1" })] });
  });

  it("retries one serializable bind conflict and materializes the immutable snapshot inventory once", async () => {
    const layout = {
      id: "layout-1", name: "Retry Hall", version: 1, configurationHash: "a".repeat(64), configurationJson: { name: "Retry Hall" },
      sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ id: "seat-1", code: "1", label: "A1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "ACTIVE" as const, blockedReason: null, killedAt: null }] }], gaZones: [] }],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1" }) },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue(layout) },
      primaryTicketType: { findFirst: jest.fn().mockResolvedValue({ id: "ticket-1", name: "Regular", currency: "CAD", basePriceMinor: 5000 }) },
      primaryEventPriceTier: { create: jest.fn().mockResolvedValue({ id: "tier-1" }) },
      primaryEventSeatInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn().mockRejectedValueOnce({ code: "P2034" }).mockImplementationOnce((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({ actor: { id: "user-1", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "retry-bind" }))
      .resolves.toMatchObject({ replayed: false, snapshot: { id: "snapshot-1" }, seatCount: 1, priceTierId: "tier-1" });
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.primaryEventLayoutSnapshot.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventPriceTier.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ layoutSnapshotId: "snapshot-1", priceTierId: "tier-1", venueSeatId: "seat-1" })] });
    expect(recordPrimaryAuditAndOutbox).toHaveBeenCalledTimes(1);
  });

  it("requires an active ticket type before creating a snapshot or unpriced inventory", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue({ id: "layout-1", name: "Hall", version: 1, configurationHash: "a".repeat(64), configurationJson: {}, sections: [] }) },
      primaryTicketType: { findFirst: jest.fn().mockResolvedValue(null) },
      primaryEventPriceTier: { create: jest.fn() },
      primaryEventSeatInventory: { createMany: jest.fn() },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({ actor: { id: "user-1", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "missing-ticket-type" }))
      .rejects.toThrow("EVENT_LAYOUT_PRICE_TIER_REQUIRED");
    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });

  it("replays one committed seat and GA snapshot for a new request without regenerating inventory after source edits", async () => {
    const sourceConfiguration = { name: "Replay Hall", sections: [{ code: "ORCH" }] };
    const layout = {
      id: "layout-1", name: "Replay Hall", version: 1, configurationHash: "c".repeat(64), configurationJson: sourceConfiguration,
      sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ id: "seat-1", code: "1", label: "A1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "ACTIVE" as const, blockedReason: null, killedAt: null }] }], gaZones: [{ id: "zone-1", code: "GA", capacity: 20, status: "ACTIVE" as const, blockedReason: null, killedAt: null }] }],
    };
    let snapshot: Record<string, unknown> | null = null;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: {
        findUnique: jest.fn(() => snapshot),
        create: jest.fn(({ data }) => {
          snapshot = { id: "snapshot-1", ...data };
          return snapshot;
        }),
      },
      primaryVenueLayout: { findFirst: jest.fn((args) => args.select ? { version: 1, configurationHash: "c".repeat(64) } : layout) },
      primaryTicketType: { findFirst: jest.fn().mockResolvedValue({ id: "ticket-1", name: "Regular", currency: "CAD", basePriceMinor: 5000 }) },
      primaryEventPriceTier: { create: jest.fn().mockResolvedValue({ id: "tier-1" }) },
      primaryEventSeatInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      primaryEventGaZoneInventory: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);
    const input = { actor: { id: "user-1", role: "USER" as const }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "snapshot-replay" };

    await expect(service.bindAndMaterialize(input)).resolves.toMatchObject({ replayed: false, seatCount: 1, gaZoneCount: 1, priceTierId: "tier-1" });
    sourceConfiguration.name = "Mutated Hall";
    layout.sections[0].rows[0].seats[0].label = "Changed";
    layout.sections[0].gaZones[0].capacity = 999;
    await expect(service.bindAndMaterialize({ ...input, requestId: "snapshot-replay-after-source-edit" })).resolves.toMatchObject({ replayed: true, snapshot: { id: "snapshot-1", sourceLayoutName: "Replay Hall", configurationJson: { name: "Replay Hall" } } });

    expect(tx.primaryEventLayoutSnapshot.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventPriceTier.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ label: "A1", priceTierId: "tier-1" })] });
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ capacity: 20, priceTierId: "tier-1" })] });
  });

  it("rejects rebinding an immutable event snapshot to another layout", async () => {
    const existing = { id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1" };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(existing), create: jest.fn() },
      primaryVenueLayout: { findFirst: jest.fn() },
      primaryTicketType: { findFirst: jest.fn() },
      primaryEventPriceTier: { create: jest.fn() },
      primaryEventSeatInventory: { createMany: jest.fn() },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({ actor: { id: "user-1", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-2", requestId: "rebind-request" }))
      .rejects.toThrow("EVENT_LAYOUT_ALREADY_BOUND");
    expect(tx.primaryVenueLayout.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
  });

  it("rejects a changed layout fingerprint without mutating the existing snapshot inventory", async () => {
    const existing = { id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1", sourceLayoutVersion: 3, sourceConfigurationHash: "a".repeat(64) };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: { findUnique: jest.fn().mockResolvedValue(existing), create: jest.fn() },
      primaryVenueLayout: { findFirst: jest.fn().mockResolvedValue({ version: 4, configurationHash: "b".repeat(64) }) },
      primaryTicketType: { findFirst: jest.fn() },
      primaryEventPriceTier: { create: jest.fn() },
      primaryEventSeatInventory: { createMany: jest.fn() },
      primaryEventGaZoneInventory: { createMany: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    const service = new PrimaryEventLayoutService(db as never, {} as never);

    await expect(service.bindAndMaterialize({ actor: { id: "user-1", role: "USER" }, organizerId: "org-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: "mutated-source-request" }))
      .rejects.toThrow("EVENT_LAYOUT_SNAPSHOT_SOURCE_CHANGED");
    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventPriceTier.create).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });
});
