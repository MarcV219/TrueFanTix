import { PrimarySeatPurchaseCancellationService } from "@/lib/primary/seat-purchase-cancellation-service";

const input = {
  actor: { id: "manager-1", role: "USER" as const }, organizerId: "org-1", eventId: "event-1", orderId: "order-1",
  seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", refundId: "refund-1", requestId: "request-1",
};

describe("paid order seat cancellation workflow", () => {
  it("verifies the paid order then delegates its exact refund-aware scope to EventSeat cancellation", async () => {
    const orders = { requirePaidOrder: jest.fn().mockResolvedValue({ id: "order-1" }) };
    const seats = { cancelSoldSeats: jest.fn().mockResolvedValue({ eventId: "event-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", replayed: false }) };
    const service = new PrimarySeatPurchaseCancellationService(orders, seats);

    await expect(service.cancelPaidOrderSeats(input)).resolves.toEqual({
      orderId: "order-1", cancellation: { eventId: "event-1", seatIds: ["seat-1", "seat-2"], cancellationKey: "cancel-1", replayed: false },
    });
    expect(orders.requirePaidOrder).toHaveBeenCalledWith({ organizerId: "org-1", eventId: "event-1", orderId: "order-1" });
    expect(seats.cancelSoldSeats).toHaveBeenCalledWith({
      actor: input.actor, organizerId: "org-1", eventId: "event-1", seatIds: ["seat-1", "seat-2"],
      cancellationKey: "cancel-1", refundId: "refund-1", requestId: "request-1:event-seats-cancelled",
    });
  });

  it("does not delegate when the order is not verified as paid", async () => {
    const orders = { requirePaidOrder: jest.fn().mockRejectedValue(new Error("ORDER_NOT_PAID")) };
    const seats = { cancelSoldSeats: jest.fn() };
    const service = new PrimarySeatPurchaseCancellationService(orders, seats);

    await expect(service.cancelPaidOrderSeats(input)).rejects.toThrow("ORDER_NOT_PAID");
    expect(seats.cancelSoldSeats).not.toHaveBeenCalled();
  });

  it("does not cancel seats when paid-order verification returns a different order identity", async () => {
    const orders = { requirePaidOrder: jest.fn().mockResolvedValue({ id: "order-foreign" }) };
    const seats = { cancelSoldSeats: jest.fn() };
    const service = new PrimarySeatPurchaseCancellationService(orders, seats);

    await expect(service.cancelPaidOrderSeats(input)).rejects.toThrow("SEAT_CANCELLATION_ORDER_MISMATCH");

    expect(orders.requirePaidOrder).toHaveBeenCalledWith({ organizerId: "org-1", eventId: "event-1", orderId: "order-1" });
    expect(seats.cancelSoldSeats).not.toHaveBeenCalled();
  });

  it("rejects a blank parent request ID before order verification or seat cancellation", async () => {
    const orders = { requirePaidOrder: jest.fn() };
    const seats = { cancelSoldSeats: jest.fn() };
    const service = new PrimarySeatPurchaseCancellationService(orders, seats);

    await expect(service.cancelPaidOrderSeats({ ...input, requestId: "   " })).rejects.toThrow("SEAT_CANCELLATION_REQUEST_REQUIRED");

    expect(orders.requirePaidOrder).not.toHaveBeenCalled();
    expect(seats.cancelSoldSeats).not.toHaveBeenCalled();
  });
});
