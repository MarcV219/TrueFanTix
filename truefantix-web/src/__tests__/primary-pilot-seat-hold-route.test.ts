/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { requirePrimaryPilotBuyer } from "@/lib/primary/pilot-auth";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";
import { POST } from "@/app/api/primary/events/[id]/seats/hold/route";

jest.mock("@/lib/prisma", () => ({ prisma: { primaryEventLayoutSnapshot: { findFirst: jest.fn() } } }));
jest.mock("@/lib/primary/pilot-auth", () => ({ requirePrimaryPilotBuyer: jest.fn() }));
jest.mock("@/lib/primary/seat-hold-service", () => ({ PrimaryEventSeatHoldService: jest.fn() }));

const mockedGate = requirePrimaryPilotBuyer as jest.MockedFunction<typeof requirePrimaryPilotBuyer>;
const mockedHolds = PrimaryEventSeatHoldService as jest.MockedClass<typeof PrimaryEventSeatHoldService>;
const findSnapshot = prisma.primaryEventLayoutSnapshot.findFirst as jest.Mock;

const context = { params: Promise.resolve({ id: "event-1" }) };
const request = (body: unknown) => new Request("http://localhost/api/primary/events/event-1/seats/hold", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("pilot best-available seat hold route", () => {
  const createExactHold = jest.fn();
  const createBestAvailableHold = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockedGate.mockResolvedValue({ ok: true, capability: {}, user: {} } as never);
    findSnapshot.mockResolvedValue({ id: "snapshot-1" });
    createExactHold.mockResolvedValue({ holdToken: "exact-token", eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], expiresAt: new Date("2030-01-01T00:00:00.000Z") });
    createBestAvailableHold.mockResolvedValue({ holdToken: "best-token", eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-2"], expiresAt: new Date("2030-01-01T00:00:00.000Z") });
    mockedHolds.mockImplementation(() => ({ createExactHold, createBestAvailableHold }) as never);
  });

  it("preserves the pilot gate before parsing or selecting a hold mode", async () => {
    mockedGate.mockResolvedValueOnce({ ok: false, res: new Response(JSON.stringify({ ok: false, error: "NOT_AUTHENTICATED" }), { status: 401 }) } as never);

    const response = await POST(request({ selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity: 2 }), context);

    expect(response.status).toBe(401);
    expect(findSnapshot).not.toHaveBeenCalled();
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });

  it("holds the requested deterministic best-available quantity behind the pilot gate", async () => {
    const response = await POST(request({ selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity: 2 }), context);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ ok: true, hold: expect.objectContaining({ holdToken: "best-token", seatIds: ["seat-1", "seat-2"] }) }));
    expect(findSnapshot).toHaveBeenCalledWith({ where: { id: "snapshot-1", eventId: "event-1", event: { status: "APPROVED", organizer: { status: "APPROVED" } } }, select: { id: true } });
    expect(createBestAvailableHold).toHaveBeenCalledWith(expect.objectContaining({ eventId: "event-1", layoutSnapshotId: "snapshot-1", quantity: 2, holdToken: expect.any(String), expiresAt: expect.any(Date) }));
    expect(createExactHold).not.toHaveBeenCalled();
  });

  it("returns a conflict without exposing a partial best-available selection", async () => {
    createBestAvailableHold.mockRejectedValue(new PrimaryDomainError("INSUFFICIENT_AVAILABLE_SEATS"));

    const response = await POST(request({ selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity: 2 }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INSUFFICIENT_AVAILABLE_SEATS" });
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "2", true, null, undefined])("rejects invalid best-available quantity %p before snapshot lookup", async (quantity) => {
    const response = await POST(request({ selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_SEAT_QUANTITY" });
    expect(findSnapshot).not.toHaveBeenCalled();
    expect(createExactHold).not.toHaveBeenCalled();
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });

  it.each([
    { selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity: 2, seatIds: ["seat-1"] },
    { selection: "EXACT", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"] },
    { layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"], quantity: 1 },
  ])("rejects an ambiguous or unknown hold mode before snapshot lookup", async (body) => {
    const response = await POST(request(body), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_REQUEST" });
    expect(findSnapshot).not.toHaveBeenCalled();
    expect(createExactHold).not.toHaveBeenCalled();
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });

  it("preserves the existing exact-seat request contract", async () => {
    const response = await POST(request({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(200);
    expect(createExactHold).toHaveBeenCalledWith(expect.objectContaining({ eventId: "event-1", layoutSnapshotId: "snapshot-1", seatIds: ["seat-1"] }));
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });

  it("rejects a duplicate buyer-map seat selection before snapshot lookup or hold mutation", async () => {
    const response = await POST(request({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-1", "seat-1"] }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "INVALID_RESERVED_SEAT_CHECKOUT" });
    expect(findSnapshot).not.toHaveBeenCalled();
    expect(createExactHold).not.toHaveBeenCalled();
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });

  it("rejects a stale or foreign buyer-map snapshot before either hold mutation", async () => {
    findSnapshot.mockResolvedValueOnce(null);

    const response = await POST(request({ layoutSnapshotId: "snapshot-foreign", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: false, error: "EVENT_LAYOUT_NOT_FOUND" });
    expect(findSnapshot).toHaveBeenCalledWith({ where: { id: "snapshot-foreign", eventId: "event-1", event: { status: "APPROVED", organizer: { status: "APPROVED" } } }, select: { id: true } });
    expect(createExactHold).not.toHaveBeenCalled();
    expect(createBestAvailableHold).not.toHaveBeenCalled();
  });
});
