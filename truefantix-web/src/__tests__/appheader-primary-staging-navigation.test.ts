import { ticketsHrefForNavigation } from "@/app/_components/appheader";

describe("primary staging header navigation", () => {
  it("preserves primary staging mode from primary event and order routes", () => {
    expect(ticketsHrefForNavigation("/primary/events/event-1", null)).toBe(
      "/tickets?primary=staging"
    );
    expect(ticketsHrefForNavigation("/primary/orders/order-1", null)).toBe(
      "/tickets?primary=staging"
    );
  });

  it("preserves primary staging mode while the staging actor session is active", () => {
    expect(
      ticketsHrefForNavigation("/tickets", {
        email: "buyer@example.test",
        firstName: "Synthetic",
        lastName: "Buyer",
      })
    ).toBe("/tickets?primary=staging");
  });

  it("keeps ordinary ticket navigation unchanged outside primary staging", () => {
    expect(ticketsHrefForNavigation("/forum", null)).toBe("/tickets");
  });
});
