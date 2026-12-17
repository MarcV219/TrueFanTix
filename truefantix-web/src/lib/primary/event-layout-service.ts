import { Prisma, type UserRole } from "@prisma/client";
import { authorizePrimaryEvent, PrimaryAccessError } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";

type Tx = Prisma.TransactionClient;
type Db = { $transaction<T>(fn: (tx: Tx) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T> };
type Actor = { id: string; role: UserRole };
type SourceSeatStatus = "ACTIVE" | "BLOCKED" | "PRODUCTION_KILLED";
type SourceSeat = { id: string; code: string; label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean; status: SourceSeatStatus; blockedReason: string | null; killedAt: Date | null };
type SourceGaZone = { id: string; code: string; capacity: number; status: SourceSeatStatus; blockedReason: string | null; killedAt: Date | null };
type SourceLayout = { sections: Array<{ code: string; rows: Array<{ code: string; seats: SourceSeat[] }>; gaZones: SourceGaZone[] }> };
type InventoryScope = { organizerId: string; eventId: string; layoutSnapshotId: string; priceTierId?: string };
const SERIALIZABLE_RETRY_COUNT = 1;

const orderByCode = <T extends { code: string }>(items: readonly T[]) => [...items].sort((left, right) => left.code.localeCompare(right.code, "en", { numeric: true, sensitivity: "base" }));
const isSerializableConflict = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "P2034";

export function snapshotVenueLayoutConfiguration(configuration: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (configuration === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(configuration)) as Prisma.InputJsonValue;
}

/**
 * Pure inventory projection used after a published layout has been snapshotted.
 * Keeping this mapping independent of Prisma makes its safety-critical state and
 * accessibility copying deterministic and directly unit-testable.
 */
export function materializeEventLayoutInventory(layout: SourceLayout, scope: InventoryScope) {
  const sections = orderByCode(layout.sections);
  const seats = sections.flatMap((section) => orderByCode(section.rows).flatMap((row) => orderByCode(row.seats).map((seat) => ({
    ...scope,
    priceTierId: scope.priceTierId ?? null,
    venueSeatId: seat.id,
    sectionCode: section.code,
    rowCode: row.code,
    seatCode: seat.code,
    label: seat.label,
    accessibility: seat.accessibility,
    companionAllowed: seat.companionAllowed,
    isAisle: seat.isAisle,
    obstructedView: seat.obstructedView,
    status: seat.status === "ACTIVE" ? "AVAILABLE" as const : seat.status,
    blockedReason: seat.blockedReason,
    killedAt: seat.killedAt ? new Date(seat.killedAt) : null,
  }))));
  const zones = sections.flatMap((section) => orderByCode(section.gaZones).map((zone) => ({
    ...scope,
    priceTierId: scope.priceTierId ?? null,
    venueGaZoneId: zone.id,
    sectionCode: section.code,
    zoneCode: zone.code,
    capacity: zone.capacity,
    status: zone.status === "ACTIVE" ? "AVAILABLE" as const : zone.status,
    blockedReason: zone.blockedReason,
    killedAt: zone.killedAt ? new Date(zone.killedAt) : null,
  })));

  return { seats, zones };
}

export class PrimaryEventLayoutService {
  constructor(private readonly db: Db, private readonly capability: PrimaryPreflightCapability) {}
  async bindAndMaterialize(input: { actor: Actor; organizerId: string; eventId: string; venueLayoutId: string; requestId: string }) {
    for (let attempt = 0; attempt <= SERIALIZABLE_RETRY_COUNT; attempt += 1) {
      try {
        return await this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      await tx.$queryRaw`SELECT id FROM "PrimaryEvent" WHERE id=${input.eventId} AND "organizerId"=${input.organizerId} FOR UPDATE`;
      const event = await tx.primaryEvent.findFirst({ where: { id: input.eventId, organizerId: input.organizerId }, select: { status: true } });
      if (!event) throw new PrimaryAccessError("NOT_FOUND", 404);
      if (event.status !== "DRAFT") throw new PrimaryDomainError("INVALID_EVENT_STATE");
      const existing = await tx.primaryEventLayoutSnapshot.findUnique({ where: { eventId: input.eventId } });
      if (existing) {
        if (existing.venueLayoutId !== input.venueLayoutId) throw new PrimaryDomainError("EVENT_LAYOUT_ALREADY_BOUND");
        const source = await tx.primaryVenueLayout.findFirst({
          where: { id: input.venueLayoutId, organizerId: input.organizerId },
          select: { version: true, configurationHash: true },
        });
        if (!source || source.version !== existing.sourceLayoutVersion || source.configurationHash !== existing.sourceConfigurationHash) {
          throw new PrimaryDomainError("EVENT_LAYOUT_SNAPSHOT_SOURCE_CHANGED");
        }
        return { snapshot: existing, replayed: true };
      }
      const layout = await tx.primaryVenueLayout.findFirst({ where: { id: input.venueLayoutId, organizerId: input.organizerId, status: "PUBLISHED" }, include: { sections: { include: { rows: { include: { seats: true }, orderBy: { sortOrder: "asc" } }, gaZones: { orderBy: { code: "asc" } } }, orderBy: { sortOrder: "asc" } } } });
      if (!layout) throw new PrimaryAccessError("NOT_FOUND", 404);
      const ticketType = await tx.primaryTicketType.findFirst({
        where: { organizerId: input.organizerId, eventId: input.eventId, status: "ACTIVE" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, name: true, currency: true, basePriceMinor: true },
      });
      if (!ticketType) throw new PrimaryDomainError("EVENT_LAYOUT_PRICE_TIER_REQUIRED");
      const snapshot = await tx.primaryEventLayoutSnapshot.create({ data: { organizerId: input.organizerId, eventId: input.eventId, venueLayoutId: layout.id, sourceLayoutName: layout.name, sourceLayoutVersion: layout.version, sourceConfigurationHash: layout.configurationHash, configurationJson: snapshotVenueLayoutConfiguration(layout.configurationJson) } });
      const priceTier = await tx.primaryEventPriceTier.create({ data: {
        organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: snapshot.id, ticketTypeId: ticketType.id,
        code: "DEFAULT", name: ticketType.name, currency: ticketType.currency, faceValueMinor: ticketType.basePriceMinor,
      } });
      const { seats, zones } = materializeEventLayoutInventory(layout, { organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: snapshot.id, priceTierId: priceTier.id });
      if (seats.length) await tx.primaryEventSeatInventory.createMany({ data: seats });
      if (zones.length) await tx.primaryEventGaZoneInventory.createMany({ data: zones });
      await recordPrimaryAuditAndOutbox(this.capability, tx, { organizerId: input.organizerId, eventId: input.eventId, actorUserId: input.actor.id, actorType: "USER", action: "EVENT_LAYOUT_BOUND", targetType: "PrimaryEventLayoutSnapshot", targetId: snapshot.id, after: { venueLayoutId: layout.id, sourceLayoutVersion: layout.version, seatCount: seats.length, gaZoneCount: zones.length }, requestId: input.requestId, topic: "primary.event-layout.bound", payload: { organizerId: input.organizerId, eventId: input.eventId, snapshotId: snapshot.id }, idempotencyKey: `${input.requestId}:event-layout-bound` });
      return { snapshot, replayed: false, seatCount: seats.length, gaZoneCount: zones.length, priceTierId: priceTier.id };
        }, { isolationLevel: "Serializable" });
      } catch (error) {
        if (!isSerializableConflict(error) || attempt === SERIALIZABLE_RETRY_COUNT) throw error;
      }
    }
    throw new PrimaryDomainError("EVENT_LAYOUT_BIND_RETRY_EXHAUSTED");
  }
}
