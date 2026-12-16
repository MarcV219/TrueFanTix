import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import PrimaryCheckoutPanel from "@/app/primary/events/[id]/primary-checkout-panel";
import { BuyerSeatSelectionProvider, useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";
import BuyerVenueMap from "@/components/primary/buyer-venue-map";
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

function SelectBestAvailable() {
  const selection = useBuyerSeatSelection();
  useEffect(() => selection?.setBestAvailableQuantity(2), []);
  return null;
}

function SelectionBoundary() {
  const selection = useBuyerSeatSelection();
  return <output data-testid="selection-state">{JSON.stringify({ exact: selection?.selection, best: selection?.bestAvailableSelection })}</output>;
}

describe("buyer selected-seat checkout", () => {
  beforeEach(() => mockedApiFetch.mockReset());

  it("posts selected seat IDs to the hold boundary before starting checkout", async () => {
    const user = userEvent.setup();
    mockedApiFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"], holdToken: "hold-1", expiresAt: "2099-01-01T00:00:00.000Z" } }) } as Response)
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold selected seats and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/Seat hold expires in/)).toBeInTheDocument();
    expect(mockedApiFetch.mock.calls[0]).toEqual(["/api/primary/events/event-1/seats/hold", expect.objectContaining({ body: JSON.stringify({ layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"] }) })]);
    expect(JSON.parse(String(mockedApiFetch.mock.calls[1][1]?.body))).toMatchObject({ layoutSnapshotId: "snapshot-1", holdToken: "hold-1", seatIds: ["seat-a1", "seat-a2"], quantity: 2 });
  });

  it("does not submit checkout after an expired seat hold response", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"], holdToken: "hold-1", expiresAt: "2000-01-01T00:00:00.000Z" } }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold selected seats and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Selected seats could not be held.");
  });

  it("posts the explicit best-available hold request and submits its returned seat IDs", async () => {
    const user = userEvent.setup();
    mockedApiFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"], holdToken: "best-hold", expiresAt: "2099-01-01T00:00:00.000Z" } }) } as Response)
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectBestAvailable /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold best available seats and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/Seat hold expires in/)).toBeInTheDocument();
    expect(mockedApiFetch.mock.calls[0]).toEqual(["/api/primary/events/event-1/seats/hold", expect.objectContaining({ body: JSON.stringify({ selection: "BEST_AVAILABLE", layoutSnapshotId: "snapshot-1", quantity: 2 }) })]);
    expect(JSON.parse(String(mockedApiFetch.mock.calls[1][1]?.body))).toMatchObject({ layoutSnapshotId: "snapshot-1", holdToken: "best-hold", seatIds: ["seat-a1", "seat-a2"], quantity: 2 });
  });

  it("shows the best-available hold error without starting checkout", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "INSUFFICIENT_AVAILABLE_SEATS" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectBestAvailable /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold best available seats and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent("INSUFFICIENT_AVAILABLE_SEATS");
  });

  it("counts down a returned exact-seat hold and clears the selection at expiry", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
    mockedApiFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-a1", "seat-a2"], holdToken: "hold-expiring", expiresAt: "2030-01-01T00:01:01.000Z" } }) } as Response)
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><SelectionBoundary /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Hold selected seats and continue" })); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    expect(screen.getByText("Seat hold expires in 1:01")).toBeInTheDocument();
    expect(screen.getByTestId("selection-state")).toHaveTextContent('"exact":{"layoutSnapshotId":"snapshot-1"');
    act(() => { jest.advanceTimersByTime(61_000); });
    expect(screen.getByRole("alert")).toHaveTextContent("Your seat hold expired. Choose seats again to continue.");
    expect(screen.getByTestId("selection-state")).toHaveTextContent('{"exact":null,"best":null}');
    expect(screen.getByRole("button", { name: "Reserve and continue" })).toBeInTheDocument();
    jest.useRealTimers();
  });

  it("keeps GA checkout unchanged when no reserved seats are selected", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "GA", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} />);

    await user.click(screen.getByRole("button", { name: "Reserve and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(mockedApiFetch.mock.calls[0][0]).toBe("/api/primary/events/event-1/checkout");
    expect(JSON.parse(String(mockedApiFetch.mock.calls[0][1]?.body))).not.toEqual(expect.objectContaining({ layoutSnapshotId: expect.anything(), holdToken: expect.anything(), seatIds: expect.anything() }));
  });

  it("does not send an unavailable map seat to the hold boundary", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={[{ id: "seat-sold", sectionCode: "ORCH", rowCode: "A", label: "A1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "SOLD" }]} /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    const unavailableSeat = screen.getByRole("button", { name: /A1 · sold/ });
    expect(unavailableSeat).toBeDisabled();
    await user.click(unavailableSeat);
    await user.click(screen.getByRole("button", { name: "Reserve and continue" }));

    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(mockedApiFetch).toHaveBeenCalledWith("/api/primary/events/event-1/checkout", expect.any(Object));
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/primary/events/event-1/seats/hold", expect.any(Object));
  });

  it("does not send a selected seat to the hold boundary after a refresh marks it held", async () => {
    const user = userEvent.setup();
    const seat = { id: "seat-a1", sectionCode: "ORCH", rowCode: "A", label: "A1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "AVAILABLE" as const };
    mockedApiFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "CHECKOUT_STOPPED" }) } as Response);
    const ticketTypes = [{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }];
    const { rerender } = render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={[seat]} /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={ticketTypes} /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: /A1 · available/ }));
    expect(screen.getByRole("button", { name: "Hold selected seats and continue" })).toBeInTheDocument();
    rerender(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={[{ ...seat, status: "HELD" }]} /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={ticketTypes} /></BuyerSeatSelectionProvider>);

    await waitFor(() => expect(screen.getByRole("button", { name: "Reserve and continue" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reserve and continue" }));
    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(mockedApiFetch).toHaveBeenCalledWith("/api/primary/events/event-1/checkout", expect.any(Object));
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/primary/events/event-1/seats/hold", expect.any(Object));
  });

  it("rejects a forged hold response that substitutes a foreign selected seat before checkout", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-1", seatIds: ["seat-foreign"], holdToken: "forged-hold", expiresAt: "2099-01-01T00:00:00.000Z" } }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold selected seats and continue" }));

    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Selected seats could not be held.");
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/primary/events/event-1/checkout", expect.any(Object));
  });

  it("rejects a forged hold response bound to a different buyer-map snapshot before checkout", async () => {
    const user = userEvent.setup();
    mockedApiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ hold: { layoutSnapshotId: "snapshot-foreign", seatIds: ["seat-a1", "seat-a2"], holdToken: "forged-hold", expiresAt: "2099-01-01T00:00:00.000Z" } }) } as Response);

    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectSeats /><PrimaryCheckoutPanel eventId="event-1" ticketTypes={[{ id: "ticket-1", name: "Reserved", description: null, currency: "cad", basePriceMinor: 2500, minimumPerOrder: 1, maximumPerOrder: 4, available: 4 }]} /></BuyerSeatSelectionProvider>);

    await user.click(await screen.findByRole("button", { name: "Hold selected seats and continue" }));

    await waitFor(() => expect(mockedApiFetch).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Selected seats could not be held.");
    expect(mockedApiFetch).not.toHaveBeenCalledWith("/api/primary/events/event-1/checkout", expect.any(Object));
  });
});
