jest.mock("@/lib/primary/authorization", () => ({
  authorizePrimaryEvent: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/lib/primary/audit-outbox", () => ({
  recordPrimaryAuditAndOutbox: jest.fn(),
}));

import { PrimaryEventLayoutService, materializeEventLayoutInventory } from "@/lib/primary/event-layout-service";
import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";

describe("primary event layout inventory materialization", () => {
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

  it("replays a matching snapshot without mutating inventory or emitting new audit evidence", async () => {
    const snapshot = Object.freeze({ id: "snapshot-1", eventId: "event-1", venueLayoutId: "layout-1" });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ status: "DRAFT" }) },
      primaryEventLayoutSnapshot: {
        findUnique: jest.fn().mockResolvedValue(snapshot),
        create: jest.fn(),
      },
      primaryVenueLayout: { findFirst: jest.fn() },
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
    expect(tx.primaryVenueLayout.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
    expect(recordPrimaryAuditAndOutbox).not.toHaveBeenCalled();
  });
});
