import { createHash } from "node:crypto";
import type { Prisma, UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryOrganizer, PrimaryAccessError } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";

type Tx = Prisma.TransactionClient;
type Db = { $transaction<T>(fn: (tx: Tx) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T> };
type Actor = { id: string; role: UserRole };
type Seat = { code: string; label?: string; accessibility?: boolean; companionAllowed?: boolean; isAisle?: boolean; obstructedView?: boolean };
type Section = { code: string; name: string; kind: "RESERVED_SEATING" | "GENERAL_ADMISSION"; rows?: { code: string; label?: string; seats: Seat[] }[]; gaZone?: { code: string; name: string; capacity: number; accessibility?: boolean } };
export type VenueLayoutImport = { name: string; sections: Section[] };
export type NormalizedVenueLayout = { name: string; sections: Section[]; configurationHash: string };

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
const orderByCode = <T extends { code: string }>(items: T[]) => [...items].sort((left, right) => left.code.localeCompare(right.code, "en", { numeric: true, sensitivity: "base" }));

export function normalizeVenueLayoutImport(input: unknown): NormalizedVenueLayout {
  const imported = only(record(input, "LAYOUT_IMPORT"), "LAYOUT_IMPORT", ["name", "sections"]);
  const name = label(imported.name, "", "LAYOUT_NAME");
  if (!Array.isArray(imported.sections) || imported.sections.length < 1 || imported.sections.length > 24) throw new PrimaryDomainError("INVALID_LAYOUT_SECTIONS");
  const sectionCodes = new Set<string>();
  const gaZoneCodes = new Set<string>();
  const layoutSeatCodes = new Set<string>();
  const sections = orderByCode(imported.sections.map((rawSection) => {
    const section = only(record(rawSection, "SECTION"), "SECTION", ["code", "name", "kind", "rows", "gaZone"]);
    const sectionCode = code(section.code, "SECTION_CODE");
    if (sectionCodes.has(sectionCode)) throw new PrimaryDomainError("DUPLICATE_SECTION_CODE"); sectionCodes.add(sectionCode);
    if (section.kind === "GENERAL_ADMISSION") {
      if (section.rows !== undefined && (!Array.isArray(section.rows) || section.rows.length)) throw new PrimaryDomainError("INVALID_GA_SECTION");
      const zone = only(record(section.gaZone, "GA_SECTION"), "GA_SECTION", ["code", "name", "capacity", "accessibility"]);
      const capacity = zone.capacity;
      if (typeof capacity !== "number" || !Number.isSafeInteger(capacity) || capacity <= 0 || capacity > 100000) throw new PrimaryDomainError("INVALID_GA_CAPACITY");
      const gaZoneCode = code(zone.code, "GA_ZONE_CODE");
      if (gaZoneCodes.has(gaZoneCode)) throw new PrimaryDomainError("DUPLICATE_GA_ZONE_CODE");
      gaZoneCodes.add(gaZoneCode);
      return { code: sectionCode, name: label(section.name, sectionCode, "SECTION_NAME"), kind: section.kind, gaZone: { code: gaZoneCode, name: label(zone.name, gaZoneCode, "GA_ZONE_NAME"), capacity, accessibility: optionalBoolean(zone.accessibility, "GA_ACCESSIBILITY") } } as Section;
    }
    if (section.kind !== "RESERVED_SEATING" || !Array.isArray(section.rows) || !section.rows.length || section.gaZone !== undefined) throw new PrimaryDomainError("INVALID_RESERVED_SECTION");
    if (section.rows.length > 100) throw new PrimaryDomainError("TOO_MANY_ROWS");
    const rowCodes = new Set<string>();
    return { code: sectionCode, name: label(section.name, sectionCode, "SECTION_NAME"), kind: section.kind, rows: orderByCode(section.rows.map((rawRow) => {
      const row = only(record(rawRow, "ROW"), "ROW", ["code", "label", "seats"]);
      const rowCode = code(row.code, "ROW_CODE"); if (rowCodes.has(rowCode)) throw new PrimaryDomainError("DUPLICATE_ROW_CODE"); rowCodes.add(rowCode);
      if (!Array.isArray(row.seats) || row.seats.length < 1 || row.seats.length > 200) throw new PrimaryDomainError("INVALID_ROW_SEATS");
      const seatCodes = new Set<string>();
      return { code: rowCode, label: label(row.label, rowCode, "ROW_LABEL"), seats: orderByCode(row.seats.map((rawSeat) => { const seat = only(record(rawSeat, "SEAT"), "SEAT", ["code", "label", "accessibility", "companionAllowed", "isAisle", "obstructedView"]); const seatCode = code(seat.code, "SEAT_CODE"); if (seatCodes.has(seatCode)) throw new PrimaryDomainError("DUPLICATE_SEAT_CODE"); seatCodes.add(seatCode); const layoutSeatCode = `${rowCode}-${seatCode}`; if (layoutSeatCodes.has(layoutSeatCode)) throw new PrimaryDomainError("DUPLICATE_LAYOUT_SEAT_CODE"); layoutSeatCodes.add(layoutSeatCode); const accessibility = optionalBoolean(seat.accessibility, "SEAT_ACCESSIBILITY"); const companionAllowed = optionalBoolean(seat.companionAllowed, "SEAT_COMPANION_ALLOWED"); if (companionAllowed && !accessibility) throw new PrimaryDomainError("INVALID_COMPANION_SEAT"); return { code: layoutSeatCode, label: label(seat.label, `${rowCode}${seatCode}`, "SEAT_LABEL"), accessibility, companionAllowed, isAisle: optionalBoolean(seat.isAisle, "SEAT_AISLE"), obstructedView: optionalBoolean(seat.obstructedView, "SEAT_OBSTRUCTED_VIEW") }; })) };
    })) } as Section;
  }));
  const configurationHash = createHash("sha256").update(canonical({ name, sections })).digest("hex");
  return { name, sections, configurationHash };
}

export class PrimaryVenueLayoutService {
  constructor(private readonly db: Db, private readonly capability: PrimaryPreflightCapability) {}
  createDraft(input: { actor: Actor; organizerId: string; requestId: string; layout: VenueLayoutImport }) {
    const layout = normalizeVenueLayoutImport(input.layout);
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryOrganizer({ store: tx, actor: input.actor, organizerId: input.organizerId, allowedRoles: ["OWNER", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      const organizer = await tx.primaryOrganizer.findUnique({ where: { id: input.organizerId }, select: { status: true } });
      if (!organizer) throw new PrimaryAccessError("NOT_FOUND", 404);
      if (organizer.status !== "APPROVED") throw new PrimaryDomainError("ORGANIZER_NOT_APPROVED");
      await tx.$queryRaw`SELECT id FROM "PrimaryOrganizer" WHERE id=${input.organizerId} FOR UPDATE`;
      const last = await tx.primaryVenueLayout.findFirst({ where: { organizerId: input.organizerId, name: layout.name }, orderBy: { version: "desc" }, select: { version: true } });
      const created = await tx.primaryVenueLayout.create({ data: { organizerId: input.organizerId, name: layout.name, version: (last?.version ?? 0) + 1, configurationJson: { name: layout.name, sections: layout.sections }, configurationHash: layout.configurationHash } });
      for (const [sectionIndex, section] of layout.sections.entries()) {
        const createdSection = await tx.primaryVenueSection.create({ data: { organizerId: input.organizerId, layoutId: created.id, code: section.code, name: section.name, kind: section.kind, sortOrder: sectionIndex } });
        if (section.gaZone) await tx.primaryVenueGaZone.create({ data: { organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, ...section.gaZone } });
        for (const [rowIndex, row] of (section.rows ?? []).entries()) {
          const createdRow = await tx.primaryVenueRow.create({ data: { organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, code: row.code, label: row.label ?? row.code, sortOrder: rowIndex } });
          await tx.primaryVenueSeat.createMany({ data: row.seats.map((seat, seatIndex) => ({ organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, rowId: createdRow.id, ...seat, label: seat.label ?? `${row.code}${seat.code}`, sortOrder: seatIndex })) });
        }
      }
      await recordPrimaryAuditAndOutbox(this.capability, tx, { organizerId: input.organizerId, actorUserId: input.actor.id, actorType: "USER", action: "VENUE_LAYOUT_DRAFT_IMPORTED", targetType: "PrimaryVenueLayout", targetId: created.id, after: { version: created.version, configurationHash: created.configurationHash }, requestId: input.requestId, topic: "primary.venue-layout.imported", payload: { organizerId: input.organizerId, layoutId: created.id }, idempotencyKey: `${input.requestId}:venue-layout-imported` });
      return created;
    }, { isolationLevel: "Serializable" });
  }

  publishDraft(input: { actor: Actor; organizerId: string; layoutId: string; requestId: string }) {
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryOrganizer({ store: tx, actor: input.actor, organizerId: input.organizerId, allowedRoles: ["OWNER", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      await tx.$queryRaw`SELECT id FROM "PrimaryVenueLayout" WHERE id=${input.layoutId} AND "organizerId"=${input.organizerId} FOR UPDATE`;
      const layout = await tx.primaryVenueLayout.findFirst({ where: { id: input.layoutId, organizerId: input.organizerId }, include: { sections: { include: { rows: { include: { seats: true } }, gaZones: true } } } });
      if (!layout) throw new PrimaryAccessError("NOT_FOUND", 404);
      if (layout.status === "PUBLISHED") return { layout, replayed: true };
      if (layout.status !== "DRAFT") throw new PrimaryDomainError("INVALID_LAYOUT_STATE");
      const valid = layout.sections.length > 0 && layout.sections.every((section) => section.kind === "RESERVED_SEATING"
        ? section.rows.length > 0 && section.rows.every((row) => row.seats.length > 0) && section.gaZones.length === 0
        : section.kind === "GENERAL_ADMISSION" && section.rows.length === 0 && section.gaZones.length === 1 && section.gaZones[0].capacity > 0);
      if (!valid) throw new PrimaryDomainError("INVALID_LAYOUT_CONFIGURATION");
      const published = await tx.primaryVenueLayout.update({ where: { id: layout.id }, data: { status: "PUBLISHED", publishedAt: new Date() }, include: { sections: { include: { rows: { include: { seats: true } }, gaZones: true } } } });
      await recordPrimaryAuditAndOutbox(this.capability, tx, { organizerId: input.organizerId, actorUserId: input.actor.id, actorType: "USER", action: "VENUE_LAYOUT_PUBLISHED", targetType: "PrimaryVenueLayout", targetId: published.id, after: { status: published.status, version: published.version, configurationHash: published.configurationHash }, requestId: input.requestId, topic: "primary.venue-layout.published", payload: { organizerId: input.organizerId, layoutId: published.id, version: published.version }, idempotencyKey: `${input.requestId}:venue-layout-published` });
      return { layout: published, replayed: false };
    }, { isolationLevel: "Serializable" });
  }
}
