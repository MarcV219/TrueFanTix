import "@testing-library/jest-dom";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import PrimaryCheckoutPanel from "@/app/primary/events/[id]/primary-checkout-panel";
import { BuyerSeatSelectionProvider, useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";
import { apiFetch } from "@/lib/api-fetch";

jest.mock("@/lib/api-fetch", () => ({ apiFetch: jest.fn() }));
jest.mock("@stripe/stripe-js", () => ({ loadStripe: jest.fn(() => null) }));
jest.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: () => null,
  useElements: () => null,
  useStripe: () => null,
}));

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

function SelectSeats() {
  const selection = useBuyerSeatSelection();
  useEffect(() => selection?.setSeatIds(["seat-a1", "seat-a2"]), []);
  return null;
}

describe("buyer selected-seat checkout", () => {
  it("posts selected seat IDs to the hold boundary before starting checkout", async () => {
    const user = userEvent.setup();
    mockedApiFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"], holdToken: "hold-1" } }) } as Response)
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold selected seats and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(2));
    expect(mockedApiFetch.mock.calls[0]).toEqual(["/api/primary/events/event-1/seats/hold", expect.objectContaining({ body: JSON.stringify({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"] }) })]);
    expect(JSON.parse(String(mockedApiFetch.mock.calls[1][1]?.body))).toMatchObject({ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-a1", "seat-a2"], quantity: 2 });
  });
});
