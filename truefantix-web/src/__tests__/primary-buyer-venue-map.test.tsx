import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BuyerVenueMap from "@/components/primary/buyer-venue-map";

const seats = [
  { id: "a1", sectionCode: "ORCH", rowCode: "A", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "AVAILABLE" as const },
  { id: "a2", sectionCode: "ORCH", rowCode: "A", label: "A2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "AVAILABLE" as const },
  { id: "b1", sectionCode: "ORCH", rowCode: "B", label: "B1", accessibility: false, companionAllowed: false, isAisle: true, obstructedView: true, status: "SOLD" as const },
];

describe("buyer venue map", () => {
  it("filters accessible seats, marks unavailable seats, and locally selects an available seat", async () => {
    const user = userEvent.setup();
    render(<BuyerVenueMap seats={seats} />);

    expect(screen.getByRole("status")).toHaveTextContent("2 seat(s) shown");
    await user.click(screen.getByRole("checkbox", { name: "Show unavailable" }));
    expect(screen.getByRole("status")).toHaveTextContent("3 seat(s) shown");
    expect(screen.getByRole("button", { name: /B1 · sold · aisle, obstructed view/ })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Accessible seats" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 seat(s) shown");
    expect(screen.queryByRole("button", { name: /A2/ })).not.toBeInTheDocument();
    const accessibleSeat = screen.getByRole("button", { name: /A1 · available · accessible, companion allowed, aisle/ });
    await user.click(accessibleSeat);
    expect(accessibleSeat).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });
});
