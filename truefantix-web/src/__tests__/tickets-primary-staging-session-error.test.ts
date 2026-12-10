import { isPrimaryBuyerSessionError } from "@/app/tickets/page";

describe("primary staging buyer-session recovery", () => {
  it("recognizes the catalog's missing-buyer-session response", () => {
    expect(isPrimaryBuyerSessionError("BUYER_SESSION_REQUIRED")).toBe(true);
  });

  it("leaves unrelated catalog failures on the ordinary retry path", () => {
    expect(isPrimaryBuyerSessionError("Unable to load primary staging tickets.")).toBe(false);
    expect(isPrimaryBuyerSessionError(null)).toBe(false);
  });
});
