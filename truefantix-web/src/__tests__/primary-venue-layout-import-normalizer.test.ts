import { normalizeVenueLayoutImport } from "@/lib/primary/venue-layout-import-normalizer";

const layout = () => ({
  name: "  Main Hall  ",
  sections: [
    {
      code: "orch",
      name: " Orchestra ",
      kind: "RESERVED_SEATING" as const,
      coordinates: { x: 0, y: 0 },
      rows: [{
        code: "a",
        label: "Row A",
        coordinates: { x: 0, y: 0 },
        seats: [
          { code: "2", label: "A2", coordinates: { x: 1, y: 0 }, accessibility: true, companionAllowed: true },
          { code: "1", label: "A1", coordinates: { x: 0, y: 0 }, isAisle: true },
        ],
      }],
    },
    {
      code: "lawn",
      name: " Lawn ",
      kind: "GENERAL_ADMISSION" as const,
      coordinates: { x: 2, y: 0 },
      gaZone: { code: "ga", name: " General admission ", capacity: 240, accessibility: true, coordinates: { x: 2, y: 1 } },
    },
  ],
});

describe("versioned venue-layout import normalizer", () => {
  it("canonically normalizes reserved seating and GA zones with stable source IDs and geometry", () => {
    const normalized = normalizeVenueLayoutImport(layout());

    expect(normalized.name).toBe("Main Hall");
    expect(normalized.sections.map(({ code, sourceId, coordinates }) => ({ code, sourceId, coordinates }))).toEqual([
      { code: "LAWN", sourceId: "section:LAWN", coordinates: { x: 2, y: 0 } },
      { code: "ORCH", sourceId: "section:ORCH", coordinates: { x: 0, y: 0 } },
    ]);
    expect(normalized.sections[0].gaZone).toMatchObject({ sourceId: "section:LAWN:ga-zone:GA", code: "GA", capacity: 240, coordinates: { x: 2, y: 1 } });
    expect(normalized.sections[1].rows?.[0]).toMatchObject({ sourceId: "section:ORCH:row:A", code: "A", coordinates: { x: 0, y: 0 } });
    expect(normalized.sections[1].rows?.[0].seats).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceId: "section:ORCH:row:A:seat:1", code: "A-1", label: "A1", coordinates: { x: 0, y: 0 } }),
      expect.objectContaining({ sourceId: "section:ORCH:row:A:seat:2", code: "A-2", label: "A2", coordinates: { x: 1, y: 0 } }),
    ]));
  });

  it("is deterministic for reordered imports, including generated IDs and default coordinates", () => {
    const first = normalizeVenueLayoutImport({ name: "Hall", sections: [{ code: "ORCH", name: "Orch", kind: "RESERVED_SEATING" as const, rows: [{ code: "B", seats: [{ code: "2" }, { code: "1" }] }, { code: "A", seats: [{ code: "2" }, { code: "1" }] }] }, { code: "GA", name: "GA", kind: "GENERAL_ADMISSION" as const, gaZone: { code: "LAWN", name: "Lawn", capacity: 10 } }] });
    const second = normalizeVenueLayoutImport({ name: "Hall", sections: [{ code: "GA", name: "GA", kind: "GENERAL_ADMISSION" as const, gaZone: { code: "LAWN", name: "Lawn", capacity: 10 } }, { code: "ORCH", name: "Orch", kind: "RESERVED_SEATING" as const, rows: [{ code: "A", seats: [{ code: "1" }, { code: "2" }] }, { code: "B", seats: [{ code: "1" }, { code: "2" }] }] }] });

    expect(second).toEqual(first);
    expect(second.configurationHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects duplicate or non-contiguous labels, invalid capacity, and invalid or colliding coordinates", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Duplicate labels", sections: [{ code: "ORCH", name: "Orch", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", label: "Seat 1" }, { code: "2", label: " Seat 1 " }] }] }] })).toThrow("DUPLICATE_SEAT_LABEL");
    expect(() => normalizeVenueLayoutImport({ name: "Gapped labels", sections: [{ code: "ORCH", name: "Orch", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", label: "A1" }, { code: "3", label: "A3" }] }] }] })).toThrow("NON_CONTIGUOUS_SEAT_LABELS");
    expect(() => normalizeVenueLayoutImport({ name: "No capacity", sections: [{ code: "GA", name: "GA", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "GA", capacity: 0 } }] })).toThrow("INVALID_GA_CAPACITY");
    expect(() => normalizeVenueLayoutImport({ name: "Bad coordinate", sections: [{ code: "ORCH", name: "Orch", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", coordinates: { x: -1, y: 0 } }] }] }] })).toThrow("INVALID_SEAT_COORDINATES");
    expect(() => normalizeVenueLayoutImport({ name: "Colliding coordinate", sections: [{ code: "ORCH", name: "Orch", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", coordinates: { x: 0, y: 0 } }, { code: "2", coordinates: { x: 0, y: 0 } }] }] }] })).toThrow("DUPLICATE_SEAT_COORDINATES");
  });

  it.each(["PUBLISHED", "ARCHIVED"] as const)("will not normalize an immutable %s layout version", (layoutStatus) => {
    expect(() => normalizeVenueLayoutImport(layout(), { layoutStatus })).toThrow("VENUE_LAYOUT_VERSION_IMMUTABLE");
  });
});
