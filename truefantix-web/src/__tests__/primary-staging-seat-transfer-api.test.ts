/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryEventSeatTransferService } from "@/lib/primary/seat-transfer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";
import { POST } from "@/app/api/staging/primary/seats/transfer/route";

jest.mock("@/lib/prisma", () => ({ prisma: { primaryEventSeatAssignment: { findFirst: jest.fn() } } }));
jest.mock("@/lib/security/csrf", () => ({ enforceOriginAndCsrf: jest.fn() }));
jest.mock("@/lib/primary/staging-console", () => ({
  requirePrimaryStagingActor: jest.fn(),
  requirePrimaryStagingConsole: jest.fn(),
}));
jest.mock("@/lib/primary/seat-transfer-service", () => ({ PrimaryEventSeatTransferService: jest.fn() }));

const mockedCsrf = enforceOriginAndCsrf as jest.MockedFunction<typeof enforceOriginAndCsrf>;
const mockedActor = requirePrimaryStagingActor as jest.MockedFunction<typeof requirePrimaryStagingActor>;
const mockedConsole = requirePrimaryStagingConsole as jest.MockedFunction<typeof requirePrimaryStagingConsole>;
const mockedService = PrimaryEventSeatTransferService as jest.MockedClass<typeof PrimaryEventSeatTransferService>;
const transfer = jest.fn();
const actor = { id: "buyer-1", email: "pilot-buyer@primary-staging.example.invalid", firstName: "Synthetic", lastName: "Buyer", role: "USER" as const };
const body = { eventSeatId: "seat-1", recipientUserId: "buyer-2", recipientTicketId: "ticket-2", requestId: "transfer-request-1" };

function request(payload: object = body) {
  return new Request("http://localhost/api/staging/primary/seats/transfer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
}

describe("primary staging reserved-seat transfer boundary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCsrf.mockResolvedValue({ ok: true });
    mockedConsole.mockReturnValue({ environmentId: "isolated-preview" } as never);
    mockedActor.mockResolvedValue(actor as never);
    (prisma.primaryEventSeatAssignment.findFirst as jest.Mock).mockResolvedValue({ organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1" });
    transfer.mockResolvedValue({ eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: false });
    mockedService.mockImplementation(() => ({ transfer }) as never);
  });

  it("rejects an unauthenticated caller before looking up or transferring a seat", async () => {
    mockedActor.mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_AUTHENTICATED" });
    expect(prisma.primaryEventSeatAssignment.findFirst).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("rejects a caller that does not hold the exact EventSeat", async () => {
    (prisma.primaryEventSeatAssignment.findFirst as jest.Mock).mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "SEAT_TRANSFER_NOT_AUTHORIZED" });
    expect(transfer).not.toHaveBeenCalled();
  });

  it("delegates a paid pre-issued recipient ticket transfer with the authenticated ownership scope", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: false });
    expect(prisma.primaryEventSeatAssignment.findFirst).toHaveBeenCalledWith({ where: { eventSeatId: "seat-1", currentHolderUserId: "buyer-1" }, select: { organizerId: true, eventId: true, layoutSnapshotId: true } });
    expect(transfer).toHaveBeenCalledWith({ organizerId: "org-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", eventSeatId: "seat-1", actorUserId: "buyer-1", recipientUserId: "buyer-2", recipientTicketId: "ticket-2", requestId: "transfer-request-1" });
  });

  it("preserves a request key for idempotent replay", async () => {
    transfer.mockResolvedValue({ eventSeatId: "seat-1", priorTicketId: "ticket-1", newTicketId: "ticket-2", replayed: true });
    const response = await POST(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ ok: true, replayed: true }));
    expect(transfer).toHaveBeenCalledWith(expect.objectContaining({ requestId: "transfer-request-1" }));
  });

  it.each(["SEAT_TRANSFER_RECIPIENT_TICKET_MISMATCH", "SEAT_TRANSFER_IDEMPOTENCY_CONFLICT"])("returns a fail-closed conflict for %s", async (code) => {
    transfer.mockRejectedValue(new Error(code));
    const response = await POST(request());
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ ok: false, error: code });
  });
});
