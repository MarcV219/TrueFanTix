import { primaryEventKey, resaleEventKey, shouldRestorePrimaryStagingMode } from "@/app/tickets/page";

describe("primary staging ticket catalog recovery", () => {
  it("restores primary mode for an active staging actor", () => {
    expect(
      shouldRestorePrimaryStagingMode(true, {
        email: "buyer@example.test",
        firstName: "Synthetic",
        lastName: "Buyer",
      })
    ).toBe(true);
  });

  it("fails closed for missing actors and failed session responses", () => {
    expect(shouldRestorePrimaryStagingMode(true, null)).toBe(false);
    expect(shouldRestorePrimaryStagingMode(false, { email: "buyer@example.test" })).toBe(false);
  });
});

describe("unified official and resale event identity", () => {
  it("places matching official and fan-resale inventory on one event card", () => {
    const official = primaryEventKey({
      id: "primary-1",
      title: "Synthetic Toronto Concert",
      category: "Concert",
      organizerName: "Synthetic Organizer",
      startsAt: "2027-02-10T19:30:00.000Z",
      timezone: "America/Toronto",
      venueName: "Synthetic Hall Updated",
      venueCity: "Toronto",
      venueRegion: "ON",
      minimumPriceMinor: 5000,
      currency: "CAD",
      availableQuantity: 99,
    });
    const resale = resaleEventKey({
      id: "resale-1",
      title: "Synthetic Toronto Concert",
      date: "2027-02-10T20:00:00.000Z",
      venue: "Synthetic Hall Updated",
    } as Parameters<typeof resaleEventKey>[0]);

    expect(official).toBe(resale);
  });
});
