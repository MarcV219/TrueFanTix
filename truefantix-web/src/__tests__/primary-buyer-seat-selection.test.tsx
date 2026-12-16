import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BuyerSeatSelectionProvider, useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";

function SelectionControls() {
  const selection = useBuyerSeatSelection();
  return <>
    <button type="button" onClick={() => selection?.setSeatIds(["seat-1"])}>Select seat</button>
    <output data-testid="selection">{JSON.stringify(selection?.selection)}</output>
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
});
