import { createHash } from "node:crypto";
import { PrimaryDomainError } from "./organizer-service";

export type LayoutCoordinates = { x: number; y: number };
type SeatInput = { code: string; label?: string; accessibility?: boolean; companionAllowed?: boolean; isAisle?: boolean; obstructedView?: boolean; coordinates?: LayoutCoordinates };
type SectionInput = { code: string; name: string; kind: "RESERVED_SEATING" | "GENERAL_ADMISSION"; coordinates?: LayoutCoordinates; rows?: { code: string; label?: string; seats: SeatInput[]; coordinates?: LayoutCoordinates }[]; gaZone?: { code: string; name: string; capacity: number; accessibility?: boolean; coordinates?: LayoutCoordinates } };
export type VenueLayoutImport = { name: string; sections: SectionInput[] };
export type NormalizedSeat = { sourceId: string; code: string; label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean; coordinates: LayoutCoordinates };
export type NormalizedRow = { sourceId: string; code: string; label: string; coordinates: LayoutCoordinates; seats: NormalizedSeat[] };
export type NormalizedGaZone = { sourceId: string; code: string; name: string; capacity: number; accessibility: boolean; coordinates: LayoutCoordinates };
export type NormalizedSection = { sourceId: string; code: string; name: string; kind: "RESERVED_SEATING" | "GENERAL_ADMISSION"; coordinates: LayoutCoordinates; rows?: NormalizedRow[]; gaZone?: NormalizedGaZone };
export type NormalizedVenueLayout = { name: string; sections: NormalizedSection[]; configurationHash: string };

const record = (value: unknown, field: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PrimaryDomainError(`INVALID_${field}`);
  return value as Record<string, unknown>;
};
const only = (value: Record<string, unknown>, field: string, keys: string[]) => {
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new PrimaryDomainError(`INVALID_${field}_FIELD`);
  return value;
};
const code = (value: unknown, field: string) => {
  if (typeof value !== "string") throw new PrimaryDomainError(`INVALID_${field}`);
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(normalized)) throw new PrimaryDomainError(`INVALID_${field}`);
  return normalized;
};
const label = (value: unknown, fallback: string, field: string) => {
  if (value !== undefined && typeof value !== "string") throw new PrimaryDomainError(`INVALID_${field}`);
  const normalized = (value ?? fallback).trim();
  if (!normalized || normalized.length > 100) throw new PrimaryDomainError(`INVALID_${field}`);
  return normalized;
};
const optionalBoolean = (value: unknown, field: string) => {
  if (value !== undefined && typeof value !== "boolean") throw new PrimaryDomainError(`INVALID_${field}`);
  return value === true;
};
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}` : JSON.stringify(value);
const orderRawByCode = (items: unknown[], field: string) => [...items].sort((left, right) => code(record(left, field).code, `${field}_CODE`).localeCompare(code(record(right, field).code, `${field}_CODE`), "en", { numeric: true, sensitivity: "base" }));

function coordinates(value: unknown, fallback: LayoutCoordinates, field: string): LayoutCoordinates {
  if (value === undefined) return fallback;
  const coordinate = only(record(value, `${field}_COORDINATES`), `${field}_COORDINATES`, ["x", "y"]);
  const x = coordinate.x;
  const y = coordinate.y;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0 || x > 10000 || y > 10000) throw new PrimaryDomainError(`INVALID_${field}_COORDINATES`);
  return { x, y };
}

function requireUniqueCoordinates(items: Array<{ coordinates: LayoutCoordinates }>, field: string) {
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.coordinates.x}:${item.coordinates.y}`;
    if (seen.has(key)) throw new PrimaryDomainError(`DUPLICATE_${field}_COORDINATES`);
    seen.add(key);
  }
}

function requireContiguousExplicitSeatLabels(seats: Array<{ label: string; explicitLabel: boolean }>) {
  if (!seats.length || !seats.every((seat) => seat.explicitLabel)) return;
  const matches = seats.map((seat) => /^(.*?)(\d+)$/.exec(seat.label));
  if (matches.some((match) => !match) || new Set(matches.map((match) => match?.[1])).size !== 1) return;
  const numbers = matches.map((match) => Number(match?.[2])).sort((left, right) => left - right);
  if (numbers.some((number, index) => index > 0 && number !== numbers[index - 1] + 1)) throw new PrimaryDomainError("NON_CONTIGUOUS_SEAT_LABELS");
}

/**
 * Normalizes a draft import into a canonical, deterministic versioned layout document.
 * sourceId is derived only from the normalized structural path so the same import can
 * be previewed or retried without relying on database-generated identifiers.
 */
export function normalizeVenueLayoutImport(input: unknown, options: { layoutStatus?: "DRAFT" | "PUBLISHED" | "ARCHIVED" } = {}): NormalizedVenueLayout {
  if (options.layoutStatus !== undefined && options.layoutStatus !== "DRAFT") throw new PrimaryDomainError("VENUE_LAYOUT_VERSION_IMMUTABLE");
  const imported = only(record(input, "LAYOUT_IMPORT"), "LAYOUT_IMPORT", ["name", "sections"]);
  const name = label(imported.name, "", "LAYOUT_NAME");
  if (!Array.isArray(imported.sections) || imported.sections.length < 1 || imported.sections.length > 24) throw new PrimaryDomainError("INVALID_LAYOUT_SECTIONS");
  const sectionCodes = new Set<string>();
  const gaZoneCodes = new Set<string>();
  const layoutSeatCodes = new Set<string>();
  const sections = orderRawByCode(imported.sections, "SECTION").map((rawSection, sectionIndex) => {
    const section = only(record(rawSection, "SECTION"), "SECTION", ["code", "name", "kind", "coordinates", "rows", "gaZone"]);
    const sectionCode = code(section.code, "SECTION_CODE");
    if (sectionCodes.has(sectionCode)) throw new PrimaryDomainError("DUPLICATE_SECTION_CODE"); sectionCodes.add(sectionCode);
    const sectionCoordinates = coordinates(section.coordinates, { x: sectionIndex, y: 0 }, "SECTION");
    const sourceId = `section:${sectionCode}`;
    if (section.kind === "GENERAL_ADMISSION") {
      if (section.rows !== undefined && (!Array.isArray(section.rows) || section.rows.length)) throw new PrimaryDomainError("INVALID_GA_SECTION");
      const zone = only(record(section.gaZone, "GA_SECTION"), "GA_SECTION", ["code", "name", "capacity", "accessibility", "coordinates"]);
      const capacity = zone.capacity;
      if (typeof capacity !== "number" || !Number.isSafeInteger(capacity) || capacity <= 0 || capacity > 100000) throw new PrimaryDomainError("INVALID_GA_CAPACITY");
      const gaZoneCode = code(zone.code, "GA_ZONE_CODE");
      if (gaZoneCodes.has(gaZoneCode)) throw new PrimaryDomainError("DUPLICATE_GA_ZONE_CODE");
      gaZoneCodes.add(gaZoneCode);
      return { sourceId, code: sectionCode, name: label(section.name, sectionCode, "SECTION_NAME"), kind: section.kind, coordinates: sectionCoordinates, gaZone: { sourceId: `${sourceId}:ga-zone:${gaZoneCode}`, code: gaZoneCode, name: label(zone.name, gaZoneCode, "GA_ZONE_NAME"), capacity, accessibility: optionalBoolean(zone.accessibility, "GA_ACCESSIBILITY"), coordinates: coordinates(zone.coordinates, sectionCoordinates, "GA_ZONE") } } as NormalizedSection;
    }
    if (section.kind !== "RESERVED_SEATING" || !Array.isArray(section.rows) || !section.rows.length || section.gaZone !== undefined) throw new PrimaryDomainError("INVALID_RESERVED_SECTION");
    if (section.rows.length > 100) throw new PrimaryDomainError("TOO_MANY_ROWS");
    const rowCodes = new Set<string>();
    const rows = orderRawByCode(section.rows, "ROW").map((rawRow, rowIndex) => {
      const row = only(record(rawRow, "ROW"), "ROW", ["code", "label", "coordinates", "seats"]);
      const rowCode = code(row.code, "ROW_CODE"); if (rowCodes.has(rowCode)) throw new PrimaryDomainError("DUPLICATE_ROW_CODE"); rowCodes.add(rowCode);
      if (!Array.isArray(row.seats) || row.seats.length < 1 || row.seats.length > 200) throw new PrimaryDomainError("INVALID_ROW_SEATS");
      const seatCodes = new Set<string>();
      const seatLabels = new Set<string>();
      const rowSourceId = `${sourceId}:row:${rowCode}`;
      const seats = orderRawByCode(row.seats, "SEAT").map((rawSeat, seatIndex) => {
        const seat = only(record(rawSeat, "SEAT"), "SEAT", ["code", "label", "accessibility", "companionAllowed", "isAisle", "obstructedView", "coordinates"]);
        const seatCode = code(seat.code, "SEAT_CODE"); if (seatCodes.has(seatCode)) throw new PrimaryDomainError("DUPLICATE_SEAT_CODE"); seatCodes.add(seatCode);
        const layoutSeatCode = `${rowCode}-${seatCode}`; if (layoutSeatCodes.has(layoutSeatCode)) throw new PrimaryDomainError("DUPLICATE_LAYOUT_SEAT_CODE"); layoutSeatCodes.add(layoutSeatCode);
        const seatLabel = label(seat.label, `${rowCode}${seatCode}`, "SEAT_LABEL");
        if (seatLabels.has(seatLabel)) throw new PrimaryDomainError("DUPLICATE_SEAT_LABEL"); seatLabels.add(seatLabel);
        const accessibility = optionalBoolean(seat.accessibility, "SEAT_ACCESSIBILITY");
        const companionAllowed = optionalBoolean(seat.companionAllowed, "SEAT_COMPANION_ALLOWED");
        if (companionAllowed && !accessibility) throw new PrimaryDomainError("INVALID_COMPANION_SEAT");
        return { sourceId: `${rowSourceId}:seat:${seatCode}`, code: layoutSeatCode, label: seatLabel, explicitLabel: seat.label !== undefined, accessibility, companionAllowed, isAisle: optionalBoolean(seat.isAisle, "SEAT_AISLE"), obstructedView: optionalBoolean(seat.obstructedView, "SEAT_OBSTRUCTED_VIEW"), coordinates: coordinates(seat.coordinates, { x: seatIndex, y: 0 }, "SEAT") };
      });
      requireUniqueCoordinates(seats, "SEAT");
      requireContiguousExplicitSeatLabels(seats);
      return { sourceId: rowSourceId, code: rowCode, label: label(row.label, rowCode, "ROW_LABEL"), coordinates: coordinates(row.coordinates, { x: 0, y: rowIndex }, "ROW"), seats: seats.map(({ explicitLabel: _explicitLabel, ...seat }) => seat) };
    });
    requireUniqueCoordinates(rows, "ROW");
    return { sourceId, code: sectionCode, name: label(section.name, sectionCode, "SECTION_NAME"), kind: section.kind, coordinates: sectionCoordinates, rows } as NormalizedSection;
  });
  requireUniqueCoordinates(sections, "SECTION");
  const configurationHash = createHash("sha256").update(canonical({ name, sections })).digest("hex");
  return { name, sections, configurationHash };
}
