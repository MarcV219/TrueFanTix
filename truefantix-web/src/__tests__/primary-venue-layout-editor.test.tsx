import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import VenueLayoutEditor from "@/components/primary/venue-layout-editor";

describe("venue layout editor", () => {
  it("moves a selected seat from a removed row to the nearest surviving row", async () => {
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.click(screen.getByLabelText("Edit seat B8"));
    expect(screen.getByText("Seat B8 settings")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove last row" }));

    expect(screen.getByText("Seat A8 settings")).toBeInTheDocument();
    expect(screen.queryByLabelText("Edit seat B8")).not.toBeInTheDocument();
  });

  it("adds a visible reserved row and submits the matching draft layout", async () => {
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    expect(screen.getByText("2 row(s) · 16 seats · purple indicates accessible; amber indicates obstructed view.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add row" }));
    const chartSummary = screen.getByText("3 row(s) · 24 seats · purple indicates accessible; amber indicates obstructed view.");
    expect(chartSummary).toHaveAttribute("aria-live", "polite");
    expect(chartSummary).toHaveAttribute("aria-atomic", "true");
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

  it("edits a row seat count and persists the revised chart in the draft payload", async () => {
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    await user.click(screen.getByRole("button", { name: "Add seat to row A" }));
    expect(screen.getByLabelText("Row A seat count")).toHaveTextContent("9");
    expect(screen.getByLabelText("Row A seats")).toHaveTextContent("9");
    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Create layout draft" }));

    expect(onCreate.mock.calls[0][0].layout.sections[0].rows[0].seats).toHaveLength(9);
    expect(onCreate.mock.calls[0][0].layout.sections[0].rows[0].seats.at(-1)).toMatchObject({ code: "9", label: "A9" });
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

  it("publishes a loaded layout and binds the published layout to an event", async () => {
    document.cookie = "tft_csrf=layout-test-csrf";
    const fetchMock = jest.spyOn(global, "fetch")
      .mockResolvedValueOnce({ ok: true, json: async () => ({ layouts: [{ id: "layout-1", organizerId: "org-1", name: "Hall", version: 1, status: "DRAFT" }] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) } as Response);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} events={[{ id: "event-1", title: "Synthetic Event", organizerId: "org-1" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));
    await user.selectOptions(screen.getByLabelText("Layout draft"), "layout-1");
    await user.click(screen.getByRole("button", { name: "Publish layout" }));
    await user.selectOptions(screen.getByLabelText("Event to bind"), "event-1");
    await user.click(screen.getByRole("button", { name: "Bind layout to event" }));

    expect(fetchMock.mock.calls[1]).toEqual(["/api/staging/primary/layouts", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ action: "publish", organizerId: "org-1", layoutId: "layout-1" }) })]);
    expect(fetchMock.mock.calls[2]).toEqual(["/api/staging/primary/layouts", expect.objectContaining({ method: "PATCH", headers: expect.objectContaining({ "x-csrf-token": "layout-test-csrf" }), body: JSON.stringify({ action: "bind", organizerId: "org-1", layoutId: "layout-1", eventId: "event-1" }) })]);
    fetchMock.mockRestore();
  });

  it("shows only the selected organizer's loaded drafts", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ layouts: [
      { id: "layout-org-1", organizerId: "org-1", name: "Organizer one hall", version: 1, status: "DRAFT" },
      { id: "layout-org-2", organizerId: "org-2", name: "Organizer two hall", version: 1, status: "DRAFT" },
    ] }) } as Response);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[
      { id: "org-1", displayName: "Synthetic Events", status: "APPROVED" },
      { id: "org-2", displayName: "Other Events", status: "APPROVED" },
    ]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));

    expect(screen.getByRole("status")).toHaveTextContent("1 layout(s) loaded.");
    expect(screen.getByRole("option", { name: /Organizer one hall/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Organizer one hall capacity summary")).toHaveTextContent("Chart details unavailable");
    expect(screen.queryByRole("option", { name: /Organizer two hall/ })).not.toBeInTheDocument();
    fetchMock.mockRestore();
  });

  it("clears a prior organizer's loaded layout snapshot before publish or bind can cross scopes", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ layouts: [
      { id: "layout-org-1", organizerId: "org-1", name: "Organizer one hall", version: 2, status: "DRAFT", sections: [] },
    ] }) } as Response);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[
      { id: "org-1", displayName: "Synthetic Events", status: "APPROVED" },
      { id: "org-2", displayName: "Other Events", status: "APPROVED" },
    ]} events={[{ id: "event-1", title: "Synthetic Event", organizerId: "org-1" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));
    await user.selectOptions(screen.getByLabelText("Layout draft"), "layout-org-1");
    await user.selectOptions(screen.getByLabelText("Event to bind"), "event-1");

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-2");

    expect(screen.queryByLabelText("Loaded venue layout charts")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Organizer one hall/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish layout" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Bind layout to event" })).toBeDisabled();
    fetchMock.mockRestore();
  });

  it("only offers events owned by the selected organizer for layout binding", async () => {
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[
      { id: "org-1", displayName: "Synthetic Events", status: "APPROVED" },
      { id: "org-2", displayName: "Other Events", status: "APPROVED" },
    ]} events={[
      { id: "event-1", title: "Synthetic Event", organizerId: "org-1" },
      { id: "event-2", title: "Other Organizer Event", organizerId: "org-2" },
    ]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    expect(screen.getByRole("option", { name: "Synthetic Event" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Other Organizer Event" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-2");
    expect(screen.getByRole("option", { name: "Other Organizer Event" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Synthetic Event" })).not.toBeInTheDocument();
  });

  it("ignores an in-flight prior organizer response after the organizer changes", async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    const fetchMock = jest.spyOn(global, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[
      { id: "org-1", displayName: "Synthetic Events", status: "APPROVED" },
      { id: "org-2", displayName: "Other Events", status: "APPROVED" },
    ]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));
    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-2");
    resolveFetch?.({ ok: true, json: async () => ({ layouts: [{ id: "layout-org-1", organizerId: "org-1", name: "Organizer one hall", version: 1, status: "DRAFT", sections: [] }] }) } as Response);

    await Promise.resolve();
    expect(screen.queryByLabelText("Loaded venue layout charts")).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Organizer one hall/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish layout" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Bind layout to event" })).toBeDisabled();
    fetchMock.mockRestore();
  });

  it("renders the isolated layouts API error as an alert", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: false, json: async () => ({ error: "STAGING_LAYOUTS_UNAVAILABLE" }) } as Response);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));

    expect(screen.getByRole("alert")).toHaveTextContent("STAGING_LAYOUTS_UNAVAILABLE");
    fetchMock.mockRestore();
  });

  it("renders the selected organizer's versioned reserved and GA chart after loading", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ layouts: [{
      id: "layout-1", organizerId: "org-1", name: "Versioned Hall", version: 3, status: "PUBLISHED",
      sections: [
        { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", label: "Row A", seats: [{ code: "1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false }, { code: "2", label: "A2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: true }] }], gaZones: [] },
        { code: "LAWN", name: "Festival lawn", kind: "GENERAL_ADMISSION", rows: [], gaZones: [{ code: "LAWN", name: "Festival lawn", capacity: 250, accessibility: true }] },
      ],
    }] }) } as Response);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));

    expect(screen.getByLabelText("Loaded venue layout charts")).toBeInTheDocument();
    expect(screen.getByLabelText("Versioned Hall version 3 layout")).toHaveTextContent("PUBLISHED");
    expect(screen.getByLabelText("Versioned Hall capacity summary")).toHaveTextContent("2 reserved seats · 250 GA capacity");
    expect(screen.getByLabelText("Orchestra section")).toHaveTextContent("Row Row A: A1, A2");
    expect(screen.getByLabelText("Seat A1, accessible, companion allowed, aisle")).toBeInTheDocument();
    expect(screen.getByLabelText("Seat A2, obstructed view")).toBeInTheDocument();
    expect(screen.getByLabelText("Festival lawn section")).toHaveTextContent("Festival lawn: 250 capacity · accessible");
    await user.click(screen.getByRole("button", { name: "Seat A2, obstructed view" }));
    expect(screen.getByText("Selected Seat A2, obstructed view in Orchestra, Row A.")).toHaveAttribute("role", "status");
    fetchMock.mockRestore();
  });

  it("keeps a saved small-venue chart rendered when invalid draft input is blocked without mutating editor state", async () => {
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ layouts: [{
      id: "layout-saved", organizerId: "org-1", name: "Saved Small Hall", version: 2, status: "PUBLISHED",
      sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", label: "Row A", seats: [{ code: "1", label: "A1", accessibility: false, companionAllowed: false, isAisle: true, obstructedView: false }] }], gaZones: [] }],
    }] }) } as Response);
    const onCreate = jest.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={onCreate} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));
    expect(screen.getByLabelText("Saved Small Hall version 2 layout")).toHaveTextContent("Row Row A: A1");

    await user.click(screen.getByLabelText("Include a general-admission zone in this draft"));
    await user.clear(screen.getByLabelText("Capacity"));
    await user.click(screen.getByRole("button", { name: "Create layout draft" }));

    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Saved Small Hall version 2 layout")).toHaveTextContent("Row Row A: A1");
    expect(screen.getByLabelText("Row A seats")).toHaveTextContent("12345678");
    fetchMock.mockRestore();
  });

  it("renders loading and empty states for an organizer with no versioned layouts", async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    const fetchMock = jest.spyOn(global, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const user = userEvent.setup();
    render(<VenueLayoutEditor organizers={[{ id: "org-1", displayName: "Synthetic Events", status: "APPROVED" }]} onCreate={jest.fn().mockResolvedValue(true)} />);

    await user.selectOptions(screen.getByLabelText("Approved organizer"), "org-1");
    await user.click(screen.getByRole("button", { name: "Load layout drafts" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading organizer layouts…");
    resolveFetch?.({ ok: true, json: async () => ({ layouts: [] }) } as Response);
    const emptyState = await screen.findByText("No versioned layouts found for Synthetic Events. Create a draft to get started.");
    expect(emptyState).toHaveAttribute("role", "status");
    expect(emptyState).toHaveAttribute("aria-live", "polite");
    expect(emptyState).toHaveAttribute("aria-atomic", "true");
    fetchMock.mockRestore();
  });
});
