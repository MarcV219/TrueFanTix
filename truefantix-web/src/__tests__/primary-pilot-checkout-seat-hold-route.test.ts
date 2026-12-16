/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { requirePrimaryPilotBuyer } from "@/lib/primary/pilot-auth";
import { PrimaryReservationService } from "@/lib/primary/reservation-service";
import { PrimaryOrderService } from "@/lib/primary/order-service";
import { PrimaryPaymentService } from "@/lib/primary/payment-service";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { assertActivePaymentSeatHold } from "@/lib/primary/payment-seat-hold-binding-service";
import { POST } from "@/app/api/primary/events/[id]/checkout/route";

jest.mock("@/lib/prisma", () => ({ prisma: { primaryTicketType: { findFirst: jest.fn() }, primaryEventSeatInventory: { findMany: jest.fn() } } }));
jest.mock("@/lib/primary/pilot-auth", () => ({ requirePrimaryPilotBuyer: jest.fn() }));
jest.mock("@/lib/primary/reservation-service", () => ({ PrimaryReservationService: jest.fn() }));
jest.mock("@/lib/primary/order-service", () => ({ createPrimaryOrderInternalCapability: jest.fn(), PrimaryOrderService: jest.fn() }));
jest.mock("@/lib/primary/payment-service", () => ({
  PrimaryPaymentService: jest.fn(),
  requirePrimaryStripePublishableTestKey: jest.fn(() => "pk_test_local"),
  requirePrimaryStripeTestConfig: jest.fn(() => ({})),
  StripeTestModeAdapter: jest.fn(),
}));
jest.mock("@/lib/primary/payment-seat-hold-binding-service", () => {
  const actual = jest.requireActual<typeof import("@/lib/primary/payment-seat-hold-binding-service")>("@/lib/primary/payment-seat-hold-binding-service");
  return { assertActivePaymentSeatHold: jest.fn(actual.assertActivePaymentSeatHold) };
});

const mockedGate = requirePrimaryPilotBuyer as jest.MockedFunction<typeof requirePrimaryPilotBuyer>;
const findTicketType = prisma.primaryTicketType.findFirst as jest.Mock;
const findHeldSeats = prisma.primaryEventSeatInventory.findMany as jest.Mock;
const mockedAssertActiveHold = assertActivePaymentSeatHold as jest.MockedFunction<typeof assertActivePaymentSeatHold>;
const mockedReservations = PrimaryReservationService as jest.MockedClass<typeof PrimaryReservationService>;
const mockedOrders = PrimaryOrderService as jest.MockedClass<typeof PrimaryOrderService>;
const mockedPayments = PrimaryPaymentService as jest.MockedClass<typeof PrimaryPaymentService>;
const createReservationHold = jest.fn();
const createOrder = jest.fn();
const createPaymentAttempt = jest.fn();

const context = { params: Promise.resolve({ id: "event-1" }) };
const request = (body: unknown) => new Request("http://localhost/api/primary/events/event-1/checkout", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("pilot reserved-seat checkout route", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGate.mockResolvedValue({ ok: true, capability: {}, user: { id: "buyer-1", role: "USER" } } as never);
    findTicketType.mockResolvedValue({ id: "ticket-1", organizerId: "organizer-1" });
    findHeldSeats.mockResolvedValue([]);
    createReservationHold.mockResolvedValue({ id: "reservation-1", expiresAt: new Date("2030-01-01T00:10:00.000Z") });
    createOrder.mockResolvedValue({ id: "order-1", grossTotalMinor: 2500, currency: "cad" });
    createPaymentAttempt.mockResolvedValue({ clientSecret: "secret-1" });
    mockedReservations.mockImplementation(() => ({ createHold: createReservationHold }) as never);
    mockedOrders.mockImplementation(() => ({ create: createOrder }) as never);
    mockedPayments.mockImplementation(() => ({ createAttempt: createPaymentAttempt }) as never);
  });

  it("rejects a foreign hold token before reservation, order, or payment mutation", async () => {
    mockedAssertActiveHold.mockRejectedValueOnce(new PrimaryDomainError("PAYMENT_SEAT_HOLD_NOT_ACTIVE"));

    const response = await POST(request({ ticketTypeId: "ticket-1", quantity: 1, idempotencyKey: "checkout-1", layoutSnapshotId: "snapshot-1", holdToken: "foreign-token", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({ ok: false, error: "PAYMENT_SEAT_HOLD_NOT_ACTIVE", requestId: expect.any(String) });
    expect(mockedAssertActiveHold).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", holdToken: "foreign-token", seatIds: ["seat-1"], now: expect.any(Date) }));
    expect(mockedReservations).not.toHaveBeenCalled();
    expect(mockedOrders).not.toHaveBeenCalled();
    expect(mockedPayments).not.toHaveBeenCalled();
  });

  it("rejects a checkout seat set that mixes a held seat with a foreign seat before mutation", async () => {
    mockedAssertActiveHold.mockRejectedValueOnce(new PrimaryDomainError("PAYMENT_SEAT_HOLD_NOT_ACTIVE"));

    const response = await POST(request({ ticketTypeId: "ticket-1", quantity: 2, idempotencyKey: "checkout-2", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-foreign"] }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "PAYMENT_SEAT_HOLD_NOT_ACTIVE", requestId: expect.any(String) });
    expect(mockedAssertActiveHold).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-foreign"], now: expect.any(Date) }));
    expect(mockedReservations).not.toHaveBeenCalled();
    expect(mockedOrders).not.toHaveBeenCalled();
    expect(mockedPayments).not.toHaveBeenCalled();
  });

  it("rejects a held seat claimed from a foreign layout snapshot before mutation", async () => {
    mockedAssertActiveHold.mockRejectedValueOnce(new PrimaryDomainError("PAYMENT_SEAT_HOLD_NOT_ACTIVE"));

    const response = await POST(request({ ticketTypeId: "ticket-1", quantity: 1, idempotencyKey: "checkout-3", layoutSnapshotId: "snapshot-foreign", holdToken: "hold-1", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "PAYMENT_SEAT_HOLD_NOT_ACTIVE", requestId: expect.any(String) });
    expect(mockedAssertActiveHold).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-foreign", holdToken: "hold-1", seatIds: ["seat-1"], now: expect.any(Date) }));
    expect(mockedReservations).not.toHaveBeenCalled();
    expect(mockedOrders).not.toHaveBeenCalled();
    expect(mockedPayments).not.toHaveBeenCalled();
  });

  it("uses the real hold preflight to reject a stale snapshot before mutation", async () => {
    const response = await POST(request({ ticketTypeId: "ticket-1", quantity: 1, idempotencyKey: "checkout-4", layoutSnapshotId: "snapshot-stale", holdToken: "hold-1", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "PAYMENT_SEAT_HOLD_NOT_ACTIVE", requestId: expect.any(String) });
    expect(findHeldSeats).toHaveBeenCalledWith({ where: expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-stale", holdToken: "hold-1", id: { in: ["seat-1"] }, status: "HELD", holdExpiresAt: { gt: expect.any(Date) } }), select: { id: true } });
    expect(mockedReservations).not.toHaveBeenCalled();
    expect(mockedOrders).not.toHaveBeenCalled();
    expect(mockedPayments).not.toHaveBeenCalled();
  });

  it("carries an accepted hold scope through order creation into its payment binding", async () => {
    findHeldSeats.mockResolvedValueOnce([{ id: "seat-1" }]);

    const response = await POST(request({ ticketTypeId: "ticket-1", quantity: 1, idempotencyKey: "checkout-5", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"] }), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(expect.objectContaining({ ok: true, checkout: expect.objectContaining({ orderId: "order-1", reservationId: "reservation-1", clientSecret: "secret-1" }) }));
    expect(createReservationHold).toHaveBeenCalledWith(expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", ticketTypeId: "ticket-1", quantity: 1 }));
    expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", reservationId: "reservation-1" }));
    expect(createPaymentAttempt).toHaveBeenCalledWith(expect.objectContaining({ organizerId: "organizer-1", eventId: "event-1", orderId: "order-1", seatHoldBinding: expect.objectContaining({ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"] }) }));
    expect(createPaymentAttempt.mock.invocationCallOrder[0]).toBeGreaterThan(createOrder.mock.invocationCallOrder[0]);
  });
});
