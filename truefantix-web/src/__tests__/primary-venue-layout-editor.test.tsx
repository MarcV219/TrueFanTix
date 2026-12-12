import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import VenueLayoutEditor from "@/components/primary/venue-layout-editor";

describe("venue layout editor", () => {
  it("adds a visible reserved row and submits the matching draft layout", async () => {
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    expect(screen.getByText("2 row(s) · 16 seats · purple indicates accessible; amber indicates obstructed view.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add row" }));
    expect(screen.getByText("3 row(s) · 24 seats · purple indicates accessible; amber indicates obstructed view.")).toBeInTheDocument();
    expect(screen.getByLabelText("Row C seats")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Create layout draft" }));

    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      organizerId: "org-1",
      layout: expect.objectContaining({
        name: "Synthetic Hall reserved floor",
        sections: [expect.objectContaining({ code: "FLOOR", rows: expect.arrayContaining([
          expect.objectContaining({ code: "A" }),
          expect.objectContaining({ code: "C" }),
        ]) })],
      }),
    }));
    const submitted = onCreate.mock.calls[0][0].layout.sections[0].rows;
    expect(submitted).toHaveLength(3);
    expect(submitted.find((row: { code: string }) => row.code === "A")?.seats).toHaveLength(8);
    expect(submitted.find((row: { code: string }) => row.code === "C")?.seats).toHaveLength(8);
  });

  it("persists edited seat flags and prevents companion seating without accessibility", async () => {
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    await user.click(screen.getByRole("button", { name: "Edit seat A1" }));
    await user.click(screen.getByLabelText("Accessible"));
    expect(screen.getByLabelText("Companion allowed")).toBeDisabled();
    expect(screen.getByText("Companion seating requires an accessible seat.")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Obstructed view"));
    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Create layout draft" }));

    const editedSeat = onCreate.mock.calls[0][0].layout.sections[0].rows[0].seats[0];
    expect(editedSeat).toMatchObject({ code: "1", accessibility: false, companionAllowed: false, obstructedView: true });
  });

  it("includes typed general-admission zone input in the submitted draft", async () => {
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    await user.click(screen.getByLabelText("Include a general-admission zone in this draft"));
    await user.clear(screen.getByLabelText("Zone code"));
    await user.type(screen.getByLabelText("Zone code"), "LAWN");
    await user.clear(screen.getByLabelText("Zone name"));
    await user.type(screen.getByLabelText("Zone name"), "Festival lawn");
    await user.clear(screen.getByLabelText("Capacity"));
    await user.type(screen.getByLabelText("Capacity"), "250");
    await user.click(screen.getByLabelText("Accessible zone"));
    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Create layout draft" }));

    expect(onCreate.mock.calls[0][0].layout.sections).toContainEqual({
      code: "GA",
      name: "General admission",
      kind: "GENERAL_ADMISSION",
      gaZone: { code: "LAWN", name: "Festival lawn", capacity: 250, accessibility: false },
    });
  });
});
