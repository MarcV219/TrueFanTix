import {
  buildSeatHoldPlan,
  selectBestAvailableSeats,
  selectExactSeats,
  type ReservableEventSeat,
} from "@/lib/primary/seat-selection-service";

const at = new Date("2026-12-12T00:00:00.000Z");
const seat = (id: string, seatCode: string, status: ReservableEventSeat["status"] = "AVAILABLE", eventId = "event-1"): ReservableEventSeat => ({
  id, eventId, layoutSnapshotId: "snapshot-1", sectionCode: "ORCH", rowCode: "A", seatCode, status, updatedAt: at, version: 0,
});

describe("primary reserved-seat selection", () => {
  it("selects exact seats only when every requested seat is uniquely available", () => {
    const inventory = [seat("seat-1", "1"), seat("seat-2", "2", "HELD"), seat("seat-3", "3", "AVAILABLE", "other-event")];

    expect(selectExactSeats(inventory, "event-1", ["seat-1"])).toEqual([inventory[0]]);
    expect(() => selectExactSeats(inventory, "event-1", ["seat-1", "seat-2"])).toThrow("EXACT_SEAT_UNAVAILABLE");
    expect(() => selectExactSeats(inventory, "event-1", ["seat-1", "seat-1"])).toThrow("DUPLICATE_SEAT_SELECTION");
  });

  it("uses stable best-available ordering and excludes held, blocked, sold, and foreign inventory", () => {
    const inventory = [
      seat("seat-3", "3"), seat("seat-1", "1"), seat("seat-2", "2", "HELD"),
      seat("seat-4", "4", "BLOCKED"), seat("seat-5", "5", "SOLD"), seat("seat-foreign", "0", "AVAILABLE", "other-event"),
    ];

    expect(selectBestAvailableSeats(inventory, "event-1", 2).map(({ id }) => id)).toEqual(["seat-1", "seat-3"]);
    expect(() => selectBestAvailableSeats(inventory, "event-1", 3)).toThrow("INSUFFICIENT_AVAILABLE_SEATS");
  });

  it("breaks identical physical-seat ties by immutable inventory ID", () => {
    const inventory = [seat("seat-z", "1"), seat("seat-a", "1")];
    expect(selectBestAvailableSeats(inventory, "event-1", 1).map(({ id }) => id)).toEqual(["seat-a"]);
  });

  it("builds an all-or-nothing compare-and-set hold contract from available seats", () => {
    const selected = [seat("seat-1", "1"), seat("seat-3", "3")];

    expect(buildSeatHoldPlan("event-1", selected)).toEqual({
      eventId: "event-1",
      seatIds: ["seat-1", "seat-3"],
      expectedAvailableIds: ["seat-1", "seat-3"],
      expectedUpdatedAt: { "seat-1": at, "seat-3": at },
    });
    expect(() => buildSeatHoldPlan("event-1", [seat("seat-2", "2", "HELD")])).toThrow("SEAT_HOLD_CONFLICT");
  });
});
