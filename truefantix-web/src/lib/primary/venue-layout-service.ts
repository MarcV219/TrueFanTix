import type { Prisma, UserRole } from "@prisma/client";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";
import { authorizePrimaryOrganizer, PrimaryAccessError } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";
import { normalizeVenueLayoutImport, type VenueLayoutImport } from "./venue-layout-import-normalizer";
export { normalizeVenueLayoutImport, type NormalizedVenueLayout, type VenueLayoutImport } from "./venue-layout-import-normalizer";

type Tx = Prisma.TransactionClient;
type Db = { $transaction<T>(fn: (tx: Tx) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T> };
type Actor = { id: string; role: UserRole };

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
        if (section.gaZone) {
          const { sourceId: _sourceId, coordinates: _coordinates, ...gaZone } = section.gaZone;
          await tx.primaryVenueGaZone.create({ data: { organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, ...gaZone } });
        }
        for (const [rowIndex, row] of (section.rows ?? []).entries()) {
          const createdRow = await tx.primaryVenueRow.create({ data: { organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, code: row.code, label: row.label ?? row.code, sortOrder: rowIndex } });
          await tx.primaryVenueSeat.createMany({ data: row.seats.map(({ sourceId: _sourceId, coordinates: _coordinates, ...seat }, seatIndex) => ({ organizerId: input.organizerId, layoutId: created.id, sectionId: createdSection.id, rowId: createdRow.id, ...seat, label: seat.label ?? `${row.code}${seat.code}`, sortOrder: seatIndex })) });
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
