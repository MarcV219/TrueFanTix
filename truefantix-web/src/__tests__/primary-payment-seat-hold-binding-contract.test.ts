import { assertActivePaymentSeatHold, PrimaryPaymentSeatHoldBindingService } from "@/lib/primary/payment-seat-hold-binding-service";

const now = new Date("2026-12-12T12:00:00.000Z");
const input = {
  paymentAttemptId: "attempt-1",
  organizerId: "organizer-1",
  eventId: "event-1",
  buyerUserId: "buyer-1",
  layoutSnapshotId: "snapshot-1",
  holdToken: "hold-1",
  seatIds: ["seat-1", "seat-2"],
  now,
};

function fixture(options: { existing?: object | null; activeSeatIds?: string[]; attempt?: { id: string } | null } = {}) {
  const tx = {
    primaryPaymentSeatHoldBinding: {
      findUnique: jest.fn().mockResolvedValue(options.existing ?? null),
      create: jest.fn().mockResolvedValue({}),
    },
    primaryPaymentAttempt: { findFirst: jest.fn().mockResolvedValue(options.attempt === undefined ? { id: "attempt-1" } : options.attempt) },
    primaryEventSeatInventory: {
      findMany: jest.fn().mockResolvedValue((options.activeSeatIds ?? input.seatIds).map((id) => ({ id }))),
    },
  };
  const db = { $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)) };
  return { tx, db, service: new PrimaryPaymentSeatHoldBindingService(db as never) };
}

describe("primary payment seat-hold binding contract", () => {
  it("persists an active snapshot-scoped reserved-seat hold for the payment attempt", async () => {
    const { tx, db, service } = fixture();

    await expect(service.bind(input)).resolves.toEqual({
      organizerId: "organizer-1", eventId: "event-1", buyerUserId: "buyer-1", layoutSnapshotId: "snapshot-1",
      holdToken: "hold-1", seatIds: ["seat-1", "seat-2"], replayed: false,
    });

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(tx.primaryEventSeatInventory.findMany).toHaveBeenCalledWith({ where: expect.objectContaining({
      id: { in: ["seat-1", "seat-2"] }, layoutSnapshotId: "snapshot-1", holdToken: "hold-1", status: "HELD",
      holdExpiresAt: { gt: now },
    }), select: { id: true } });
    expect(tx.primaryPaymentSeatHoldBinding.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      paymentAttemptId: "attempt-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-2"],
    }) });
  });

  it.each([
    ["payment attempt", { ...input, paymentAttemptId: "" }],
    ["snapshot", { ...input, layoutSnapshotId: "" }],
    ["hold token", { ...input, holdToken: "" }],
    ["seat ids", { ...input, seatIds: [] }],
  ])("rejects missing %s before any persistence", async (_field, invalidInput) => {
    const { tx, db, service } = fixture();

    expect(() => service.bind(invalidInput)).toThrow("PAYMENT_SEAT_HOLD_BINDING_INVALID");

    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.primaryPaymentSeatHoldBinding.create).not.toHaveBeenCalled();
  });

  it("rejects a mismatched, incomplete, or inactive held-seat set without binding it", async () => {
    const { tx, service } = fixture({ activeSeatIds: ["seat-1"] });

    await expect(service.bind(input)).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");

    expect(tx.primaryPaymentSeatHoldBinding.create).not.toHaveBeenCalled();
  });

  it("rejects a missing payment attempt before reading or binding held seats", async () => {
    const { tx, service } = fixture({ attempt: null });

    await expect(service.bind(input)).rejects.toThrow("PAYMENT_SEAT_HOLD_ATTEMPT_NOT_FOUND");

    expect(tx.primaryEventSeatInventory.findMany).not.toHaveBeenCalled();
    expect(tx.primaryPaymentSeatHoldBinding.create).not.toHaveBeenCalled();
  });

  it("rejects a held selection from the wrong snapshot or hold token before reservation binding", async () => {
    const { tx, service } = fixture({ activeSeatIds: [] });
    await expect(service.bind({ ...input, layoutSnapshotId: "snapshot-other" })).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");
    await expect(service.bind({ ...input, holdToken: "hold-other" })).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");
    expect(tx.primaryPaymentSeatHoldBinding.create).not.toHaveBeenCalled();
  });

  it("rejects a held seat when a checkout request changes organizer or event scope", async () => {
    const heldScope = { organizerId: "organizer-1", eventId: "event-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1" };
    const reader = { primaryEventSeatInventory: { findMany: jest.fn().mockImplementation(async ({ where }: { where: typeof heldScope }) => (
      where.organizerId === heldScope.organizerId
      && where.eventId === heldScope.eventId
      && where.layoutSnapshotId === heldScope.layoutSnapshotId
      && where.holdToken === heldScope.holdToken ? [{ id: "seat-1" }] : []
    )) } };

    await expect(assertActivePaymentSeatHold(reader, { ...heldScope, seatIds: ["seat-1"], now })).resolves.toEqual([{ id: "seat-1" }]);
    await expect(assertActivePaymentSeatHold(reader, { organizerId: "organizer-other", eventId: "event-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"], now })).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");
    await expect(assertActivePaymentSeatHold(reader, { organizerId: "organizer-1", eventId: "event-other", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1"], now })).rejects.toThrow("PAYMENT_SEAT_HOLD_NOT_ACTIVE");
  });

  it.each([
    ["snapshot", { ...input, layoutSnapshotId: "snapshot-2" }],
    ["hold token", { ...input, holdToken: "hold-2" }],
    ["seat set", { ...input, seatIds: ["seat-1"] }],
    ["buyer", { ...input, buyerUserId: "buyer-2" }],
    ["event", { ...input, eventId: "event-2" }],
    ["organizer", { ...input, organizerId: "organizer-2" }],
  ])("rejects a replay with a changed %s", async (_field, changedInput) => {
    const { tx, service } = fixture({ existing: {
      organizerId: "organizer-1", eventId: "event-1", buyerUserId: "buyer-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-2"],
    } });

    await expect(service.bind(changedInput)).rejects.toThrow("PAYMENT_SEAT_HOLD_BINDING_CONFLICT");

    expect(tx.primaryPaymentSeatHoldBinding.create).not.toHaveBeenCalled();
  });

  it("returns the existing binding for an identical replay", async () => {
    const { service } = fixture({ existing: {
      organizerId: "organizer-1", eventId: "event-1", buyerUserId: "buyer-1", layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-1", "seat-2"],
    } });

    await expect(service.bind(input)).resolves.toEqual(expect.objectContaining({ replayed: true }));
  });

  it("retries one serializable transaction conflict before binding the active hold", async () => {
    const { tx, db, service } = fixture();
    db.$transaction.mockRejectedValueOnce({ code: "P2034" });

    await expect(service.bind(input)).resolves.toEqual(expect.objectContaining({ replayed: false }));

    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.primaryPaymentSeatHoldBinding.create).toHaveBeenCalledTimes(1);
  });
});
