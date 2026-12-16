import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { normalizeVenueLayoutImport, PrimaryVenueLayoutService } from "@/lib/primary/venue-layout-service";

describe("primary venue layout import normalization", () => {
  const layout = () => ({ name: "  Small Hall  ", sections: [
    { code: " orch ", name: " Orchestra ", kind: "RESERVED_SEATING" as const, rows: [{ code: " a ", seats: [{ code: " 1 ", accessibility: true, companionAllowed: true, isAisle: true }] }] },
    { code: " lawn ", name: " Lawn ", kind: "GENERAL_ADMISSION" as const, gaZone: { code: " ga ", name: " General admission ", capacity: 50 } },
  ] });
  it("normalizes codes, labels, flags, and produces a stable hash", () => {
    const first = normalizeVenueLayoutImport(layout()); const second = normalizeVenueLayoutImport(layout());
    expect(first).toMatchObject({ name: "Small Hall", configurationHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(first.configurationHash).toBe(second.configurationHash);
    const orchestra = first.sections.find((section) => section.code === "ORCH");
    expect(orchestra?.rows?.[0].seats[0]).toMatchObject({ code: "A-1", label: "A1", accessibility: true, companionAllowed: true, isAisle: true });
  });
  it("fails closed on duplicate or malformed small-venue inputs", () => {
    const duplicate = layout(); duplicate.sections.push({ code: "ORCH", name: "Duplicate", kind: "GENERAL_ADMISSION", gaZone: { code: "GA2", name: "GA", capacity: 2 } });
    expect(() => normalizeVenueLayoutImport(duplicate)).toThrow(PrimaryDomainError);
    expect(() => normalizeVenueLayoutImport({ name: "Bad", sections: [{ code: "GA", name: "GA", kind: "GENERAL_ADMISSION", rows: [], gaZone: { code: "GA", name: "GA", capacity: 0 } }] })).toThrow("INVALID_GA_CAPACITY");
  });

  it("rejects malformed JSON objects and flag values with domain errors instead of coercing them", () => {
    expect(() => normalizeVenueLayoutImport(null)).toThrow("INVALID_LAYOUT_IMPORT");
    expect(() => normalizeVenueLayoutImport({ name: "Bad section", sections: [null] })).toThrow("INVALID_SECTION");
    expect(() => normalizeVenueLayoutImport({ name: "Bad row", sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [null] }] })).toThrow("INVALID_ROW");
    expect(() => normalizeVenueLayoutImport({ name: "Bad seat", sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [null] }] }] })).toThrow("INVALID_SEAT");
    expect(() => normalizeVenueLayoutImport({ name: "Bad flag", sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", accessibility: "true" }] }] }] })).toThrow("INVALID_SEAT_ACCESSIBILITY");
  });

  it("rejects unrecognized import fields instead of hashing a lossy editor payload", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Extra root", sections: [], previewOnly: true })).toThrow("INVALID_LAYOUT_IMPORT_FIELD");
    expect(() => normalizeVenueLayoutImport({ name: "Extra section", sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", editorColor: "blue" }] }], mapScale: 2 }] })).toThrow("INVALID_SECTION_FIELD");
    expect(() => normalizeVenueLayoutImport({ name: "Extra GA", sections: [{ code: "GA", name: "General admission", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "General admission", capacity: 1, available: true } }] })).toThrow("INVALID_GA_SECTION_FIELD");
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

  it("rejects seat geometry that would generate a duplicate layout-wide seat identity", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Ambiguous sections", sections: [
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }] },
      { code: "BALC", name: "Balcony", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }] },
    ] })).toThrow("DUPLICATE_LAYOUT_SEAT_CODE");
  });

  it("rejects companion seating that is not attached to an accessible seat", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Invalid companion", sections: [{
      code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", companionAllowed: true }] }],
    }] })).toThrow("INVALID_COMPANION_SEAT");
  });

  it("normalizes a general-admission zone without reserved-row references", () => {
    const normalized = normalizeVenueLayoutImport({ name: " Lawn layout ", sections: [{ code: " lawn ", name: " Festival lawn ", kind: "GENERAL_ADMISSION", gaZone: { code: " ga-lawn ", name: " Lawn access ", capacity: 250, accessibility: true } }] });
    expect(normalized).toMatchObject({ name: "Lawn layout", sections: [{ code: "LAWN", name: "Festival lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA-LAWN", name: "Lawn access", capacity: 250, accessibility: true } }] });
  });

  it("rejects layout-wide duplicate GA-zone codes before persistence", () => {
    expect(() => normalizeVenueLayoutImport({ name: "Duplicate GA zones", sections: [
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "Lawn GA", capacity: 100 } },
      { code: "FLOOR", name: "Floor", kind: "GENERAL_ADMISSION", gaZone: { code: " ga ", name: "Floor GA", capacity: 100 } },
    ] })).toThrow("DUPLICATE_GA_ZONE_CODE");
  });

  it("rejects canonicalized duplicate GA zones before opening a draft persistence transaction", () => {
    const db = { $transaction: jest.fn() };
    const service = new PrimaryVenueLayoutService(db as never, {} as never);

    expect(() => service.createDraft({
      actor: { id: "organizer-user", role: "USER" }, organizerId: "organizer-1", requestId: "duplicate-ga-zones",
      layout: { name: "Duplicate GA zones", sections: [
        { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "Lawn GA", capacity: 100 } },
        { code: "FLOOR", name: "Floor", kind: "GENERAL_ADMISSION", gaZone: { code: " ga ", name: "Floor GA", capacity: 100 } },
      ] },
    })).toThrow("DUPLICATE_GA_ZONE_CODE");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("canonicalizes out-of-order sections, rows, and seat codes into one stable import", () => {
    const ordered = normalizeVenueLayoutImport({ name: "Small hall", sections: [
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }, { code: "2" }, { code: "10" }] }] },
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "General admission", capacity: 50 } },
    ] });
    const unordered = normalizeVenueLayoutImport({ name: "Small hall", sections: [
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "General admission", capacity: 50 } },
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "B", seats: [{ code: "2" }] }, { code: "A", seats: [{ code: "10" }, { code: "2" }, { code: "1" }] }] },
    ] });

    expect(unordered.sections.map((section) => section.code)).toEqual(["LAWN", "ORCH"]);
    expect(unordered.sections[1].rows?.map((row) => row.code)).toEqual(["A", "B"]);
    expect(unordered.sections[1].rows?.[0].seats.map((seat) => seat.code)).toEqual(["A-1", "A-2", "A-10"]);
    expect(unordered.configurationHash).not.toBe(ordered.configurationHash);
    expect(normalizeVenueLayoutImport({ name: "Small hall", sections: [
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "10" }, { code: "2" }, { code: "1" }] }] },
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "General admission", capacity: 50 } },
    ] }).configurationHash).toBe(ordered.configurationHash);
  });
});
