import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BuyerVenueMap from "@/components/primary/buyer-venue-map";
import { BuyerSeatSelectionProvider, useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";

const seats = [
  { id: "a1", sectionCode: "ORCH", rowCode: "A", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "AVAILABLE" as const },
  { id: "a2", sectionCode: "ORCH", rowCode: "A", label: "A2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "AVAILABLE" as const },
  { id: "b1", sectionCode: "ORCH", rowCode: "B", label: "B1", accessibility: false, companionAllowed: false, isAisle: true, obstructedView: true, status: "SOLD" as const },
];

describe("buyer venue map", () => {
  it("filters accessible seats, marks unavailable seats, and locally selects an available seat", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={seats} />);

    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("2 seat(s) shown");
    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("3 seat(s) shown");
    const unavailable = screen.getByRole("button", { name: /B1 · sold · aisle, obstructed view/ });
    expect(unavailable).toBeDisabled();
    expect(unavailable).toHaveAccessibleDescription("Unavailable seats cannot be selected.");
    await user.click(screen.getByRole("checkbox", { name: "Accessible seats" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("1 seat(s) shown");
    expect(screen.queryByRole("button", { name: /A2/ })).not.toBeInTheDocument();
    const accessibleSeat = screen.getByRole("button", { name: /A1 · available · accessible, companion allowed, aisle/ });
    await user.click(accessibleSeat);
    expect(accessibleSeat).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");
  });

  it("keeps keyboard focus on a filter while atomically announcing the visible-seat result", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={seats} />);
    const showUnavailable = screen.getByRole("checkbox", { name: "Show unavailable" });

    showUnavailable.focus();
    await user.keyboard(" ");

    expect(showUnavailable).toHaveFocus();
    expect(showUnavailable).toBeChecked();
    const visibleSeats = screen.getByRole("status", { name: "Visible seats" });
    expect(visibleSeats).toHaveAttribute("aria-atomic", "true");
    expect(visibleSeats).toHaveTextContent("3 seat(s) shown");
  });

  it("preserves a keyboard-selected seat while an accessibility filter hides it and restores its pressed state", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={seats} />);
    const selectedSeat = screen.getByRole("button", { name: /A2 · available/ });
    const accessibleOnly = screen.getByRole("checkbox", { name: "Accessible seats" });

    selectedSeat.focus();
    await user.keyboard(" ");
    expect(selectedSeat).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");

    accessibleOnly.focus();
    await user.keyboard(" ");
    expect(accessibleOnly).toHaveFocus();
    expect(screen.queryByRole("button", { name: /A2 · available/ })).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("1 seat(s) shown");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");

    await user.keyboard(" ");
    expect(accessibleOnly).toHaveFocus();
    expect(screen.getByRole("button", { name: /A2 · available/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("2 seat(s) shown");
  });

  it("passes the selected snapshot-scoped seat IDs to the checkout selection boundary", async () => {
    function SelectionBoundary() {
      const selection = useBuyerSeatSelection();
      return <output data-testid="selection">{JSON.stringify({ exact: selection?.selection, best: selection?.bestAvailableSelection })}</output>;
    }

    const user = userEvent.setup();
    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={seats} /><SelectionBoundary /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: /A1 · available/ }));
    expect(screen.getByTestId("selection")).toHaveTextContent('{"exact":{"layoutSnapshotId":"snapshot-1","seatIds":["a1"]},"best":null}');
  });

  it("clears snapshot-bound pressed seat controls and checkout selection when the layout snapshot changes", async () => {
    function SelectionBoundary() {
      const selection = useBuyerSeatSelection();
      return <output data-testid="selection">{JSON.stringify({ exact: selection?.selection, best: selection?.bestAvailableSelection })}</output>;
    }

    const user = userEvent.setup();
    const { rerender } = render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={seats} /><SelectionBoundary /></BuyerSeatSelectionProvider>);
    const selectedSeat = screen.getByRole("button", { name: /A1 · available/ });
    await user.click(selectedSeat);
    expect(selectedSeat).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");
    expect(screen.getByTestId("selection")).toHaveTextContent('{"exact":{"layoutSnapshotId":"snapshot-1","seatIds":["a1"]},"best":null}');

    rerender(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-2"><BuyerVenueMap seats={seats} /><SelectionBoundary /></BuyerSeatSelectionProvider>);

    await waitFor(() => expect(selectedSeat).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("0 selected");
    expect(screen.getByTestId("selection")).toHaveTextContent('{"exact":null,"best":null}');
  });

  it("keeps keyboard focus while announcing that a snapshot change cleared an exact-seat selection", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={seats} /></BuyerSeatSelectionProvider>);
    const selectedSeat = screen.getByRole("button", { name: /A1 · available/ });

    selectedSeat.focus();
    await user.keyboard(" ");
    expect(selectedSeat).toHaveFocus();
    expect(selectedSeat).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");

    rerender(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-2"><BuyerVenueMap seats={seats} /></BuyerSeatSelectionProvider>);

    await waitFor(() => expect(selectedSeat).toHaveAttribute("aria-pressed", "false"));
    expect(selectedSeat).toHaveFocus();
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("0 selected");
  });

  it("clears a selected seat from the map and checkout boundary when a refresh marks it held", async () => {
    function SelectionBoundary() {
      const selection = useBuyerSeatSelection();
      return <output data-testid="selection">{JSON.stringify({ exact: selection?.selection, best: selection?.bestAvailableSelection })}</output>;
    }

    const user = userEvent.setup();
    const { rerender } = render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={seats} /><SelectionBoundary /></BuyerSeatSelectionProvider>);
    await user.click(screen.getByRole("button", { name: /A1 · available/ }));
    rerender(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={[{ ...seats[0], status: "HELD" }, ...seats.slice(1)]} /><SelectionBoundary /></BuyerSeatSelectionProvider>);

    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent('{"exact":null,"best":null}'));
    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    const heldSeat = screen.getByRole("button", { name: /A1 · held/ });
    expect(heldSeat).toBeDisabled();
    expect(heldSeat).toHaveAttribute("aria-pressed", "false");
  });

  it("sets an explicit best-available quantity and clears the exact map selection", async () => {
    function SelectionBoundary() {
      const selection = useBuyerSeatSelection();
      return <output data-testid="selection">{JSON.stringify({ exact: selection?.selection, best: selection?.bestAvailableSelection })}</output>;
    }

    const user = userEvent.setup();
    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><BuyerVenueMap seats={seats} /><SelectionBoundary /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: /A1 · available/ }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Best available quantity" }), { target: { value: "2" } });
    await user.click(screen.getByRole("button", { name: "Use best available" }));

    expect(screen.getByText("Best available: 2 seat(s) will be held at checkout.")).toBeInTheDocument();
    expect(screen.getByTestId("selection")).toHaveTextContent('{"exact":null,"best":{"layoutSnapshotId":"snapshot-1","quantity":2}}');
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("0 selected");
  });

  it("keeps an available selection while accessible and aisle filters reach no match, and never selects an unavailable seat", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={[
      { ...seats[0], isAisle: false },
      { ...seats[1], id: "a3", label: "A3", isAisle: true },
      { ...seats[2], accessibility: false, isAisle: true },
    ]} />);

    const selected = screen.getByRole("button", { name: /A1 · available · accessible, companion allowed/ });
    await user.click(selected);
    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    const unavailable = screen.getByRole("button", { name: /B1 · sold · aisle, obstructed view/ });
    expect(unavailable).toBeDisabled();
    await user.click(unavailable);
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");
    expect(selected).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("checkbox", { name: "Accessible seats" }));
    await user.click(screen.getByRole("checkbox", { name: "Aisle seats" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("0 seat(s) shown");
    expect(screen.getByText("No seats match these filters.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");
  });

  it("clears active filters from a keyboard-reachable recovery control without clearing the current selection", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={[
      { ...seats[0], isAisle: false },
      { ...seats[1], id: "a3", label: "A3", isAisle: true },
    ]} />);

    const selected = screen.getByRole("button", { name: /A1 · available · accessible, companion allowed/ });
    await user.click(selected);
    await user.click(screen.getByRole("checkbox", { name: "Accessible seats" }));
    await user.click(screen.getByRole("checkbox", { name: "Aisle seats" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("0 seat(s) shown");

    const clearFilters = screen.getByRole("button", { name: "Clear seat filters" });
    clearFilters.focus();
    await user.keyboard(" ");

    expect(clearFilters).toHaveFocus();
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("2 seat(s) shown");
    expect(screen.getByRole("status", { name: "Selected seats" })).toHaveTextContent("1 selected");
    expect(screen.getByRole("button", { name: /A1 · available · accessible, companion allowed/ })).toHaveAttribute("aria-pressed", "true");
    expect(clearFilters).toHaveAttribute("aria-disabled", "true");
  });

  it("filters to companion-eligible seats without exposing unavailable or non-companion inventory", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={seats} />);

    await user.click(screen.getByRole("checkbox", { name: "Companion seating" }));

    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("1 seat(s) shown");
    expect(screen.getByRole("button", { name: /A1 · available · accessible, companion allowed, aisle/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /A2/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /B1/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Accessible seats" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("1 seat(s) shown");
  });

  it("lets buyers hide obstructed-view inventory without changing unavailable-seat safeguards", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={[
      ...seats,
      { id: "c1", sectionCode: "ORCH", rowCode: "C", label: "C1", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: true, status: "AVAILABLE" as const },
      { id: "c2", sectionCode: "ORCH", rowCode: "C", label: "C2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "HELD" as const },
    ]} />);

    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("3 seat(s) shown");
    await user.click(screen.getByRole("checkbox", { name: "Hide obstructed-view seats" }));
    expect(screen.getByRole("status", { name: "Visible seats" })).toHaveTextContent("2 seat(s) shown");
    expect(screen.queryByRole("button", { name: /C1 · available · obstructed view/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    expect(screen.getByRole("button", { name: /C2 · held/ })).toBeDisabled();
  });
});
