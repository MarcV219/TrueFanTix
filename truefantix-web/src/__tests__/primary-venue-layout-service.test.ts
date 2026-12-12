import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { normalizeVenueLayoutImport } from "@/lib/primary/venue-layout-service";

describe("primary venue layout import normalization", () => {
  const layout = () => ({ name: "  Small Hall  ", sections: [
    { code: " orch ", name: " Orchestra ", kind: "RESERVED_SEATING" as const, rows: [{ code: " a ", seats: [{ code: " 1 ", accessibility: true, companionAllowed: true, isAisle: true }] }] },
    { code: " lawn ", name: " Lawn ", kind: "GENERAL_ADMISSION" as const, gaZone: { code: " ga ", name: " General admission ", capacity: 50 } },
  ] });
  it("normalizes codes, labels, flags, and produces a stable hash", () => {
    const first = normalizeVenueLayoutImport(layout()); const second = normalizeVenueLayoutImport(layout());
    expect(first).toMatchObject({ name: "Small Hall", configurationHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(first.configurationHash).toBe(second.configurationHash);
    expect(first.sections[0].code).toBe("ORCH"); expect(first.sections[0].rows?.[0].seats[0]).toMatchObject({ code: "A-1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true });
  });
  it("fails closed on duplicate or malformed small-venue inputs", () => {
    const duplicate = layout(); duplicate.sections.push({ code: "ORCH", name: "Duplicate", kind: "GENERAL_ADMISSION", gaZone: { code: "GA2", name: "GA", capacity: 2 } });
    expect(() => normalizeVenueLayoutImport(duplicate)).toThrow(PrimaryDomainError);
    expect(() => normalizeVenueLayoutImport({ name: "Bad", sections: [{ code: "GA", name: "GA", kind: "GENERAL_ADMISSION", rows: [], gaZone: { code: "GA", name: "GA", capacity: 0 } }] })).toThrow("INVALID_GA_CAPACITY");
  });

  it("rejects missing reserved rows or seats and GA sections without a zone", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Missing rows", sections: [{ code: "A", name: "A", kind: "RESERVED_SEATING", rows: [] }] })).toThrow("INVALID_RESERVED_SECTION");
    expect(() => normalizeVenueLayoutImport({ name: "Missing seats", sections: [{ code: "A", name: "A", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [] }] }] })).toThrow("INVALID_ROW_SEATS");
    expect(() => normalizeVenueLayoutImport({ name: "Missing GA", sections: [{ code: "GA", name: "GA", kind: "GENERAL_ADMISSION" }] })).toThrow("INVALID_GA_SECTION");
  });

  it("rejects duplicate row or seat references and creates layout-unique seat codes", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Duplicate row", sections: [{ code: "A", name: "A", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }, { code: "A", seats: [{ code: "2" }] }] }] })).toThrow("DUPLICATE_ROW_CODE");
    expect(() => normalizeVenueLayoutImport({ name: "Duplicate seat", sections: [{ code: "A", name: "A", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }, { code: "1" }] }] }] })).toThrow("DUPLICATE_SEAT_CODE");
    const normalized = normalizeVenueLayoutImport({ name: "Two rows", sections: [{ code: "A", name: "A", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }, { code: "B", seats: [{ code: "1" }] }] }] });
    expect(normalized.sections[0].rows?.flatMap((row) => row.seats.map((seat) => seat.code))).toEqual(["A-1", "B-1"]);
  });

  it("normalizes a general-admission zone without reserved-row references", () => {
    const normalized = normalizeVenueLayoutImport({ name: " Lawn layout ", sections: [{ code: " lawn ", name: " Festival lawn ", kind: "GENERAL_ADMISSION", gaZone: { code: " ga-lawn ", name: " Lawn access ", capacity: 250, accessibility: true } }] });
    expect(normalized).toMatchObject({ name: "Lawn layout", sections: [{ code: "LAWN", name: "Festival lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA-LAWN", name: "Lawn access", capacity: 250, accessibility: true } }] });
  });
});
