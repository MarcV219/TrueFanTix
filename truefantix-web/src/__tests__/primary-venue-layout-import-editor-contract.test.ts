import { normalizeVenueLayoutImport } from "@/lib/primary/venue-layout-service";
describe("small venue import editor contract", () => {
  it("normalizes editor rows deterministically and rejects duplicate seat IDs", () => {
    const valid = { name: "Hall", sections: [{ code: "orch", name: "Orch", kind: "RESERVED_SEATING" as const, rows: [{ code: "b", seats: [{ code: "2" }] }, { code: "a", seats: [{ code: "1" }] }] }] };
    expect(normalizeVenueLayoutImport(valid).sections[0].rows?.map((row) => row.code)).toEqual(["A", "B"]);
    expect(() => normalizeVenueLayoutImport({ ...valid, sections: [{ ...valid.sections[0], rows: [{ code: "A", seats: [{ code: "1" }, { code: "1" }] }] }] })).toThrow("DUPLICATE_SEAT_CODE");
  });
});
