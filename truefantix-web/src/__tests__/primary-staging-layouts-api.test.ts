/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryAccessError } from "@/lib/primary/authorization";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";
import { PrimaryVenueLayoutService } from "@/lib/primary/venue-layout-service";
import { PrimaryEventLayoutService } from "@/lib/primary/event-layout-service";
import { GET, PATCH, POST } from "@/app/api/staging/primary/layouts/route";

jest.mock("@/lib/primary/authorization", () => ({
  ...jest.requireActual("@/lib/primary/authorization"),
  authorizePrimaryEvent: jest.fn(),
  authorizePrimaryOrganizer: jest.fn(),
}));

jest.mock("@/lib/primary/audit-outbox", () => ({
  ...jest.requireActual("@/lib/primary/audit-outbox"),
  recordPrimaryAuditAndOutbox: jest.fn(),
}));

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

jest.mock("@/lib/security/csrf", () => ({
  enforceOriginAndCsrf: jest.fn(),
}));

jest.mock("@/lib/primary/staging-console", () => ({
  ...jest.requireActual("@/lib/primary/staging-console"),
  requirePrimaryStagingActor: jest.fn(),
  requirePrimaryStagingConsole: jest.fn(),
}));

jest.mock("@/lib/primary/venue-layout-service", () => ({
  ...jest.requireActual("@/lib/primary/venue-layout-service"),
  PrimaryVenueLayoutService: jest.fn(),
}));

jest.mock("@/lib/primary/event-layout-service", () => ({
  PrimaryEventLayoutService: jest.fn(),
}));

const mockedCsrf = enforceOriginAndCsrf as jest.MockedFunction<typeof enforceOriginAndCsrf>;
const mockedActor = requirePrimaryStagingActor as jest.MockedFunction<typeof requirePrimaryStagingActor>;
const mockedConsole = requirePrimaryStagingConsole as jest.MockedFunction<typeof requirePrimaryStagingConsole>;
const mockedVenueLayoutService = PrimaryVenueLayoutService as jest.MockedClass<typeof PrimaryVenueLayoutService>;
const mockedEventLayoutService = PrimaryEventLayoutService as jest.MockedClass<typeof PrimaryEventLayoutService>;
const mockedPrisma = prisma as unknown as { primaryVenueLayout?: { findMany: jest.Mock } };
const mockedAuthorizePrimaryEvent = jest.requireMock("@/lib/primary/authorization").authorizePrimaryEvent as jest.Mock;
const mockedAuthorizePrimaryOrganizer = jest.requireMock("@/lib/primary/authorization").authorizePrimaryOrganizer as jest.Mock;
const ActualPrimaryEventLayoutService = jest.requireActual("@/lib/primary/event-layout-service").PrimaryEventLayoutService as typeof PrimaryEventLayoutService;
const ActualPrimaryVenueLayoutService = jest.requireActual("@/lib/primary/venue-layout-service").PrimaryVenueLayoutService as typeof PrimaryVenueLayoutService;

const organizerActor = {
  id: "organizer-user",
  email: "organizer@primary-staging.example.invalid",
  firstName: "Staging",
  lastName: "Organizer",
  role: "USER" as const,
  emailVerifiedAt: new Date(),
  phoneVerifiedAt: new Date(),
  isBanned: false,
};

const layout = {
  name: "Small Hall",
  sections: [{
    code: "ORCH",
    name: "Orchestra",
    kind: "RESERVED_SEATING",
    rows: [{ code: "A", seats: [{ code: "1" }] }],
  }],
};

function createDraftRequest(csrfToken?: string, layoutInput: unknown = layout, organizerId = "organizer-1") {
  const headers = new Headers({ "content-type": "application/json" });
  if (csrfToken !== undefined) headers.set("x-csrf-token", csrfToken);
  return new Request("http://localhost/api/staging/primary/layouts", {
    method: "POST",
    headers,
    body: JSON.stringify({ organizerId, layout: layoutInput }),
  });
}

function updateLayoutRequest(body: unknown, csrfToken = "valid-token") {
  return new Request("http://localhost/api/staging/primary/layouts", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
    body: JSON.stringify(body),
  });
}

describe("primary staging layouts route guards", () => {
  const mockCreateDraft = jest.fn();
  const mockBindAndMaterialize = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockedConsole.mockReturnValue({ environmentId: "isolated-preview" } as never);
    mockedCsrf.mockResolvedValue({ ok: true });
    mockedActor.mockResolvedValue(organizerActor);
    mockedAuthorizePrimaryEvent.mockResolvedValue({});
    mockedAuthorizePrimaryOrganizer.mockResolvedValue({});
    mockCreateDraft.mockResolvedValue({ id: "layout-1", organizerId: "organizer-1" });
    mockedVenueLayoutService.mockImplementation(() => ({ createDraft: mockCreateDraft }) as never);
    mockBindAndMaterialize.mockResolvedValue({ eventId: "event-1", layoutSnapshotId: "snapshot-1" });
    mockedEventLayoutService.mockImplementation(() => ({ bindAndMaterialize: mockBindAndMaterialize }) as never);
  });

  it.each([
    ["missing", undefined],
    ["invalid", "incorrect-token"],
  ])("refuses a %s CSRF token before resolving an actor", async (_kind, token) => {
    mockedCsrf.mockResolvedValue({
      ok: false,
      res: new Response(JSON.stringify({ ok: false, error: "CSRF_INVALID" }), { status: 403 }) as never,
    });

    const response = await POST(createDraftRequest(token));

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mockedCsrf).toHaveBeenCalledWith(expect.objectContaining({ method: "POST" }));
    expect(mockedActor).not.toHaveBeenCalled();
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated draft request", async () => {
    mockedActor.mockResolvedValue(null);

    const response = await POST(createDraftRequest("valid-token"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_AUTHENTICATED" });
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it("fails closed when a foreign organizer is rejected by the layout service", async () => {
    mockedActor.mockResolvedValue({ ...organizerActor, id: "foreign-organizer-user" });
    mockCreateDraft.mockRejectedValue(new PrimaryAccessError("NOT_FOUND", 404));

    const response = await POST(createDraftRequest("valid-token"));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({
      organizerId: "organizer-1",
      actor: { id: "foreign-organizer-user", role: "USER" },
    }));
  });

  it("creates a draft only for an authenticated organizer after CSRF approval", async () => {
    const response = await POST(createDraftRequest("valid-token"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({
      ok: true,
      result: { id: "layout-1", organizerId: "organizer-1" },
    });
    expect(mockedVenueLayoutService).toHaveBeenCalledWith(prisma, { environmentId: "isolated-preview" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({
      organizerId: "organizer-1",
      actor: { id: "organizer-user", role: "USER" },
      layout,
      requestId: expect.stringMatching(/^staging-layout:/),
    }));
  });

  it("returns the canonical saved layout document so the editor can reload stable IDs and coordinates", async () => {
    const configurationJson = {
      name: "Small Hall",
      sections: [{ sourceId: "section:ORCH", code: "ORCH", coordinates: { x: 0, y: 0 }, rows: [{ sourceId: "section:ORCH:row:A", coordinates: { x: 0, y: 0 }, seats: [{ sourceId: "section:ORCH:row:A:seat:1", coordinates: { x: 0, y: 0 } }] }] }],
    };
    const findMany = jest.fn().mockResolvedValue([{ id: "layout-1", organizerId: "organizer-1", name: "Small Hall", version: 1, status: "DRAFT", configurationHash: "a".repeat(64), configurationJson, createdAt: new Date("2026-12-17T00:00:00.000Z"), sections: [] }]);
    mockedPrisma.primaryVenueLayout = { findMany };

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: true, layouts: [expect.objectContaining({ id: "layout-1", configurationJson })] });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizer: { memberships: { some: { userId: "organizer-user", status: "ACTIVE" } } } },
      select: expect.objectContaining({ configurationJson: true }),
    }));
  });

  it("rejects a whitespace organizer scope before the import service can authorize or persist", async () => {
    const response = await POST(createDraftRequest("valid-token", layout, "   "));

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(mockedVenueLayoutService).not.toHaveBeenCalled();
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it("rejects blank layout-binding identifiers before publish or snapshot services run", async () => {
    const response = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: " ", eventId: "event-1" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(mockedVenueLayoutService).not.toHaveBeenCalled();
    expect(mockedEventLayoutService).not.toHaveBeenCalled();
    expect(mockBindAndMaterialize).not.toHaveBeenCalled();
  });

  it("returns a fail-closed validation response for an invalid small-venue import", async () => {
    mockCreateDraft.mockRejectedValue(new PrimaryDomainError("DUPLICATE_SEAT_CODE"));

    const response = await POST(createDraftRequest("valid-token"));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ ok: false, error: "DUPLICATE_SEAT_CODE" }));
  });

  it("returns the normalizer's duplicate GA-zone error without persisting a draft", async () => {
    const duplicateGaZones = {
      name: "Duplicate zones",
      sections: [
        { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "Lawn GA", capacity: 100 } },
        { code: "FLOOR", name: "Floor", kind: "GENERAL_ADMISSION", gaZone: { code: " ga ", name: "Floor GA", capacity: 100 } },
      ],
    };
    mockCreateDraft.mockRejectedValue(new PrimaryDomainError("DUPLICATE_GA_ZONE_CODE"));

    const response = await POST(createDraftRequest("valid-token", duplicateGaZones));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "DUPLICATE_GA_ZONE_CODE" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({ layout: duplicateGaZones }));
  });

  it("returns the normalizer's layout-wide seat-identity error without persisting a draft", async () => {
    const duplicateLayoutSeats = {
      name: "Ambiguous seats",
      sections: [
        { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }] },
        { code: "BALC", name: "Balcony", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }] },
      ],
    };
    mockCreateDraft.mockRejectedValue(new PrimaryDomainError("DUPLICATE_LAYOUT_SEAT_CODE"));

    const response = await POST(createDraftRequest("valid-token", duplicateLayoutSeats));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "DUPLICATE_LAYOUT_SEAT_CODE" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({ layout: duplicateLayoutSeats }));
  });

  it("rejects malformed editor companion seating through POST before a draft persistence transaction", async () => {
    const db = { $transaction: jest.fn() };
    mockedVenueLayoutService.mockImplementation(() => new ActualPrimaryVenueLayoutService(db as never, {} as never) as never);
    const malformedLayout = {
      name: "Invalid companion seating",
      sections: [{
        code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING",
        rows: [{ code: "A", seats: [{ code: "1", companionAllowed: true }] }],
      }],
    };

    const response = await POST(createDraftRequest("valid-token", malformedLayout));

    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_COMPANION_SEAT" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an editor-only layout field through POST instead of silently persisting a lossy draft", async () => {
    const db = { $transaction: jest.fn() };
    mockedVenueLayoutService.mockImplementation(() => new ActualPrimaryVenueLayoutService(db as never, {} as never) as never);
    const editorOnlyLayout = {
      name: "Preview Hall",
      previewOnly: true,
      sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }] }],
    };

    const response = await POST(createDraftRequest("valid-token", editorOnlyLayout));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_LAYOUT_IMPORT_FIELD" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an editor-only seat field through POST before any venue records are created", async () => {
    const db = { $transaction: jest.fn() };
    mockedVenueLayoutService.mockImplementation(() => new ActualPrimaryVenueLayoutService(db as never, {} as never) as never);
    const editorOnlySeatLayout = {
      name: "Seat metadata preview",
      sections: [{
        code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING",
        rows: [{ code: "A", seats: [{ code: "1", editorColor: "blue" }] }],
      }],
    };

    const response = await POST(createDraftRequest("valid-token", editorOnlySeatLayout));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_SEAT_FIELD" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("binds a published layout to the selected event only through the authenticated staging actor", async () => {
    const response = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: "layout-1", eventId: "event-1" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: true, result: { eventId: "event-1", layoutSnapshotId: "snapshot-1" } });
    expect(mockedEventLayoutService).toHaveBeenCalledWith(prisma, { environmentId: "isolated-preview" });
    expect(mockBindAndMaterialize).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "organizer-user", role: "USER" }, organizerId: "organizer-1", eventId: "event-1", venueLayoutId: "layout-1", requestId: expect.stringMatching(/^staging-layout:/),
    }));
  });

  it("fails closed when the event-layout service rejects a foreign organizer bind", async () => {
    mockBindAndMaterialize.mockRejectedValueOnce(new PrimaryAccessError("NOT_FOUND", 404));

    const response = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: "layout-1", eventId: "foreign-event" }));

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mockBindAndMaterialize).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "organizer-user", role: "USER" }, organizerId: "organizer-1", eventId: "foreign-event", venueLayoutId: "layout-1",
    }));
  });

  it("rejects a foreign organizer through the PATCH-to-service boundary before snapshot or inventory mutation", async () => {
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
    mockedAuthorizePrimaryEvent.mockRejectedValueOnce(new PrimaryAccessError("NOT_FOUND", 404));
    mockedEventLayoutService.mockImplementation(() => new ActualPrimaryEventLayoutService(db as never, {} as never) as never);

    const response = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: "layout-1", eventId: "foreign-event" }));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mockedAuthorizePrimaryEvent).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "organizer-user", role: "USER" }, organizerId: "organizer-1", eventId: "foreign-event", allowedRoles: ["OWNER", "EVENT_MANAGER"], allowPlatformAdmin: false,
    }));
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.primaryEventLayoutSnapshot.create).not.toHaveBeenCalled();
    expect(tx.primaryEventSeatInventory.createMany).not.toHaveBeenCalled();
    expect(tx.primaryEventGaZoneInventory.createMany).not.toHaveBeenCalled();
  });

  it("rejects a foreign organizer through the PATCH-to-service boundary before venue-layout mutation", async () => {
    const tx = {
      $queryRaw: jest.fn(),
      primaryVenueLayout: { findFirst: jest.fn(), update: jest.fn() },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    mockedAuthorizePrimaryOrganizer.mockRejectedValueOnce(new PrimaryAccessError("NOT_FOUND", 404));
    mockedVenueLayoutService.mockImplementation(() => new ActualPrimaryVenueLayoutService(db as never, {} as never) as never);

    const response = await PATCH(updateLayoutRequest({ action: "publish", organizerId: "organizer-1", layoutId: "foreign-layout" }));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mockedAuthorizePrimaryOrganizer).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "organizer-user", role: "USER" }, organizerId: "organizer-1", allowedRoles: ["OWNER", "EVENT_MANAGER"], allowPlatformAdmin: false,
    }));
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.primaryVenueLayout.findFirst).not.toHaveBeenCalled();
    expect(tx.primaryVenueLayout.update).not.toHaveBeenCalled();
  });

  it("binds one immutable event layout snapshot through PATCH and replays it without regenerating inventory", async () => {
    const sourceConfiguration = { name: "Staging Hall", sections: [{ code: "ORCH" }] };
    const layout = {
      id: "layout-1", name: "Staging Hall", version: 1, configurationHash: "a".repeat(64), configurationJson: sourceConfiguration,
      sections: [{ code: "ORCH", rows: [{ code: "A", seats: [{ id: "venue-seat-1", code: "1", label: "A1", accessibility: false, companionAllowed: false, isAisle: true, obstructedView: false, status: "ACTIVE" as const, blockedReason: null, killedAt: null }] }], gaZones: [{ id: "venue-zone-1", code: "GA", capacity: 40, status: "ACTIVE" as const, blockedReason: null, killedAt: null }] }],
    };
    let snapshot: Record<string, unknown> | null = null;
    const priceTiers: Array<Record<string, unknown>> = [];
    const eventSeats: Array<Record<string, unknown>> = [];
    const eventGaZones: Array<Record<string, unknown>> = [];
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
      primaryVenueLayout: { findFirst: jest.fn((args) => args.select ? { version: 1, configurationHash: "a".repeat(64) } : layout) },
      primaryTicketType: { findFirst: jest.fn().mockResolvedValue({ id: "ticket-1", name: "Reserved", currency: "CAD", basePriceMinor: 5000 }) },
      primaryEventPriceTier: { create: jest.fn(({ data }) => { priceTiers.push({ id: "tier-1", ...data }); return { id: "tier-1" }; }) },
      primaryEventSeatInventory: { createMany: jest.fn(({ data }) => { eventSeats.push(...data.map((seat: Record<string, unknown>) => ({ ...seat }))); return { count: data.length }; }) },
      primaryEventGaZoneInventory: { createMany: jest.fn(({ data }) => { eventGaZones.push(...data.map((zone: Record<string, unknown>) => ({ ...zone }))); return { count: data.length }; }) },
    };
    const db = { $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)) };
    mockedEventLayoutService.mockImplementation(() => new ActualPrimaryEventLayoutService(db as never, {} as never) as never);

    const first = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: "layout-1", eventId: "event-1" }));
    sourceConfiguration.name = "Edited source configuration";
    layout.sections[0].rows[0].seats[0].label = "Edited A1";
    layout.sections[0].gaZones[0].capacity = 999;
    const replay = await PATCH(updateLayoutRequest({ action: "bind", organizerId: "organizer-1", layoutId: "layout-1", eventId: "event-1" }));

    expect(first.status).toBe(200);
    const replayBody = await replay.json();
    expect(replayBody).toEqual(expect.objectContaining({
      ok: true,
      result: expect.objectContaining({
        replayed: true,
        snapshot: expect.objectContaining({ id: "snapshot-1", sourceLayoutName: "Staging Hall", configurationJson: { name: "Staging Hall", sections: [{ code: "ORCH" }] } }),
      }),
    }));
    expect(tx.primaryEventLayoutSnapshot.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventPriceTier.create).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledTimes(1);
    expect(tx.primaryEventSeatInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ label: "A1", priceTierId: "tier-1" })] });
    expect(tx.primaryEventGaZoneInventory.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ capacity: 40, priceTierId: "tier-1" })] });
    expect(snapshot).toMatchObject({ sourceLayoutName: "Staging Hall", configurationJson: { name: "Staging Hall", sections: [{ code: "ORCH" }] } });
    expect(priceTiers).toEqual([expect.objectContaining({ id: "tier-1", layoutSnapshotId: "snapshot-1", ticketTypeId: "ticket-1", code: "DEFAULT", name: "Reserved", currency: "CAD", faceValueMinor: 5000 })]);
    expect(eventSeats).toEqual([expect.objectContaining({ layoutSnapshotId: "snapshot-1", venueSeatId: "venue-seat-1", sectionCode: "ORCH", rowCode: "A", seatCode: "1", label: "A1", status: "AVAILABLE", priceTierId: "tier-1" })]);
    expect(eventGaZones).toEqual([expect.objectContaining({ layoutSnapshotId: "snapshot-1", venueGaZoneId: "venue-zone-1", sectionCode: "ORCH", zoneCode: "GA", capacity: 40, status: "AVAILABLE", priceTierId: "tier-1" })]);
  });
});
