import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BuyerSeatSelectionProvider, useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";

function SelectionControls() {
  const selection = useBuyerSeatSelection();
  return <>
    <button type="button" onClick={() => selection?.setSeatIds(["seat-1"])}>Select seat</button>
    <button type="button" onClick={() => selection?.setSeatIds([" seat-1 ", "seat-1", "", "seat-2"])}>Select duplicate seats</button>
    <button type="button" onClick={() => selection?.setBestAvailableQuantity(2)}>Use best available</button>
    <button type="button" onClick={() => selection?.setBestAvailableQuantity(0)}>Use zero quantity</button>
    <button type="button" onClick={() => selection?.setBestAvailableQuantity(1.5)}>Use fractional quantity</button>
    <button type="button" onClick={() => selection?.setBestAvailableQuantity(Number.MAX_SAFE_INTEGER + 1)}>Use unsafe quantity</button>
    <output data-testid="selection">{JSON.stringify(selection?.selection)}</output>
    <output data-testid="best-available">{JSON.stringify(selection?.bestAvailableSelection)}</output>
  </>;
}

describe("buyer seat selection", () => {
  it("clears an exact selection when the venue layout snapshot changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectionControls /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: "Select seat" }));
    expect(screen.getByTestId("selection")).toHaveTextContent('{"layoutSnapshotId":"snapshot-1","seatIds":["seat-1"]}');

    rerender(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-2"><SelectionControls /></BuyerSeatSelectionProvider>);
    expect(screen.getByTestId("selection")).toHaveTextContent("null");
  });

  it("normalizes exact seat IDs before preserving them with the active layout snapshot", async () => {
    const user = userEvent.setup();
    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectionControls /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: "Select duplicate seats" }));

    expect(screen.getByTestId("selection")).toHaveTextContent('{"layoutSnapshotId":"snapshot-1","seatIds":["seat-1","seat-2"]}');
  });

  it("accepts only safe positive integer best-available quantities without dropping a valid exact selection", async () => {
    const user = userEvent.setup();
    render(<BuyerSeatSelectionProvider layoutSnapshotId="snapshot-1"><SelectionControls /></BuyerSeatSelectionProvider>);

    await user.click(screen.getByRole("button", { name: "Select seat" }));
    for (const invalidQuantity of ["Use zero quantity", "Use fractional quantity", "Use unsafe quantity"]) {
      await user.click(screen.getByRole("button", { name: invalidQuantity }));
      expect(screen.getByTestId("selection")).toHaveTextContent('{"layoutSnapshotId":"snapshot-1","seatIds":["seat-1"]}');
      expect(screen.getByTestId("best-available")).toHaveTextContent("null");
    }

    await user.click(screen.getByRole("button", { name: "Use best available" }));
    expect(screen.getByTestId("selection")).toHaveTextContent("null");
    expect(screen.getByTestId("best-available")).toHaveTextContent('{"layoutSnapshotId":"snapshot-1","quantity":2}');
  });
});
