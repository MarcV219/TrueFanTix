import { PrimarySeatPurchaseFinalizationService } from "@/lib/primary/seat-purchase-finalization-service";

const input = {
  internalCapability: {} as never,
  actorUserId: "buyer-1",
  organizerId: "organizer-1",
  eventId: "event-1",
  layoutSnapshotId: "snapshot-1",
  orderId: "order-1",
  paymentAttemptId: "payment-1",
  seatIds: ["seat-1", "seat-2"],
  holdToken: "hold-1",
  requestId: "purchase-1",
};

function fixture() {
  const holds = { finalizeHeldSeats: jest.fn().mockResolvedValue({ eventId: "event-1", orderId: "order-1", seatIds: ["seat-1", "seat-2"], soldCount: 2, replayed: false }) };
  const admissions = { issue: jest.fn().mockResolvedValue([{ ticket: { id: "ticket-1", orderLineId: "line-1" } }, { ticket: { id: "ticket-2", orderLineId: "line-1" } }]) };
  const lifecycleLinks = { link: jest.fn().mockImplementation(async (value) => ({ id: `link-${value.eventSeatId}`, ...value, replayed: false })) };
  return { holds, admissions, lifecycleLinks, service: new PrimarySeatPurchaseFinalizationService(holds, admissions, lifecycleLinks) };
}

describe("seat purchase finalization workflow", () => {
  it("invokes payment finalization, admission issuance, and one durable link per sold seat", async () => {
    const { holds, admissions, lifecycleLinks, service } = fixture();

    await expect(service.finalize(input)).resolves.toMatchObject({ payment: { soldCount: 2 }, links: [{ eventSeatId: "seat-1", admissionTicketId: "ticket-1" }, { eventSeatId: "seat-2", admissionTicketId: "ticket-2" }] });

    expect(holds.finalizeHeldSeats).toHaveBeenCalledWith(expect.objectContaining({ requestId: "purchase-1:seat-finalization" }));
    expect(holds.finalizeHeldSeats).toHaveBeenCalledWith(expect.objectContaining({ layoutSnapshotId: "snapshot-1" }));
    expect(admissions.issue).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "purchase-1:admission-issuance", orderId: "order-1" }));
    expect(lifecycleLinks.link).toHaveBeenNthCalledWith(1, expect.objectContaining({ eventSeatId: "seat-1", admissionTicketId: "ticket-1", layoutSnapshotId: "snapshot-1", requestId: "purchase-1:seat-admission-link:seat-1" }));
    expect(lifecycleLinks.link).toHaveBeenNthCalledWith(2, expect.objectContaining({ eventSeatId: "seat-2", admissionTicketId: "ticket-2", layoutSnapshotId: "snapshot-1", requestId: "purchase-1:seat-admission-link:seat-2" }));
  });

  it("reuses deterministic operation keys so an underlying replay is safely propagated", async () => {
    const { holds, admissions, lifecycleLinks, service } = fixture();
    holds.finalizeHeldSeats.mockResolvedValue({ eventId: "event-1", orderId: "order-1", seatIds: ["seat-1", "seat-2"], soldCount: 2, replayed: true });

    await expect(service.finalize(input)).resolves.toMatchObject({ payment: { replayed: true } });

    expect(admissions.issue).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "purchase-1:admission-issuance" }));
    expect(lifecycleLinks.link).toHaveBeenCalledTimes(2);
  });

  it("rejects a ticket-count mismatch before creating any lifecycle link", async () => {
    const { admissions, lifecycleLinks, service } = fixture();
    admissions.issue.mockResolvedValue([{ ticket: { id: "ticket-1", orderLineId: "line-1" } }]);

    await expect(service.finalize(input)).rejects.toThrow("SEAT_ADMISSION_TICKET_COUNT_MISMATCH");

    expect(lifecycleLinks.link).not.toHaveBeenCalled();
  });

  it("propagates lifecycle-link rejection and does not link later seats", async () => {
    const { lifecycleLinks, service } = fixture();
    lifecycleLinks.link.mockRejectedValueOnce(new Error("SEAT_LIFECYCLE_TICKET_MISMATCH"));

    await expect(service.finalize(input)).rejects.toThrow("SEAT_LIFECYCLE_TICKET_MISMATCH");

    expect(lifecycleLinks.link).toHaveBeenCalledTimes(1);
  });

  it("rejects a blank parent request ID before payment, admission, or lifecycle work", async () => {
    const { holds, admissions, lifecycleLinks, service } = fixture();

    await expect(service.finalize({ ...input, requestId: "   " })).rejects.toThrow("SEAT_FINALIZATION_REQUEST_REQUIRED");

    expect(holds.finalizeHeldSeats).not.toHaveBeenCalled();
    expect(admissions.issue).not.toHaveBeenCalled();
    expect(lifecycleLinks.link).not.toHaveBeenCalled();
  });
});
