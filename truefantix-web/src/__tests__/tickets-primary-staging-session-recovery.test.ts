import { shouldRestorePrimaryStagingMode } from "@/app/tickets/page";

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
