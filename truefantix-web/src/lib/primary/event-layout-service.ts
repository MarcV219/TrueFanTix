import { Prisma, type UserRole } from "@prisma/client";
import { authorizePrimaryEvent, PrimaryAccessError } from "./authorization";
import type { PrimaryPreflightCapability } from "./config";
import { PrimaryDomainError } from "./organizer-service";
import { recordPrimaryAuditAndOutbox } from "./audit-outbox";

type Tx = Prisma.TransactionClient;
type Db = { $transaction<T>(fn: (tx: Tx) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T> };
type Actor = { id: string; role: UserRole };

export class PrimaryEventLayoutService {
  constructor(private readonly db: Db, private readonly capability: PrimaryPreflightCapability) {}
  bindAndMaterialize(input: { actor: Actor; organizerId: string; eventId: string; venueLayoutId: string; requestId: string }) {
    return this.db.$transaction(async (tx) => {
      await authorizePrimaryEvent({ store: tx, actor: input.actor, organizerId: input.organizerId, eventId: input.eventId, allowedRoles: ["OWNER", "EVENT_MANAGER"], capability: this.capability, allowPlatformAdmin: false });
      await tx.$queryRaw`SELECT id FROM "PrimaryEvent" WHERE id=${input.eventId} AND "organizerId"=${input.organizerId} FOR UPDATE`;
      const event = await tx.primaryEvent.findFirst({ where: { id: input.eventId, organizerId: input.organizerId }, select: { status: true } });
      if (!event) throw new PrimaryAccessError("NOT_FOUND", 404);
      if (event.status !== "DRAFT") throw new PrimaryDomainError("INVALID_EVENT_STATE");
      const existing = await tx.primaryEventLayoutSnapshot.findUnique({ where: { eventId: input.eventId } });
      if (existing) {
        if (existing.venueLayoutId !== input.venueLayoutId) throw new PrimaryDomainError("EVENT_LAYOUT_ALREADY_BOUND");
        return { snapshot: existing, replayed: true };
      }
      const layout = await tx.primaryVenueLayout.findFirst({ where: { id: input.venueLayoutId, organizerId: input.organizerId, status: "PUBLISHED" }, include: { sections: { include: { rows: { include: { seats: true }, orderBy: { sortOrder: "asc" } }, gaZones: true }, orderBy: { sortOrder: "asc" } } } });
      if (!layout) throw new PrimaryAccessError("NOT_FOUND", 404);
      const snapshot = await tx.primaryEventLayoutSnapshot.create({ data: { organizerId: input.organizerId, eventId: input.eventId, venueLayoutId: layout.id, sourceLayoutName: layout.name, sourceLayoutVersion: layout.version, sourceConfigurationHash: layout.configurationHash, configurationJson: layout.configurationJson === null ? Prisma.JsonNull : layout.configurationJson as Prisma.InputJsonValue } });
      const seats = layout.sections.flatMap((section) => section.rows.flatMap((row) => row.seats.map((seat) => ({ organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: snapshot.id, venueSeatId: seat.id, sectionCode: section.code, rowCode: row.code, seatCode: seat.code, label: seat.label, accessibility: seat.accessibility, companionAllowed: seat.companionAllowed, isAisle: seat.isAisle, obstructedView: seat.obstructedView, status: seat.status === "ACTIVE" ? "AVAILABLE" as const : seat.status, blockedReason: seat.blockedReason, killedAt: seat.killedAt }))));
      const zones = layout.sections.flatMap((section) => section.gaZones.map((zone) => ({ organizerId: input.organizerId, eventId: input.eventId, layoutSnapshotId: snapshot.id, venueGaZoneId: zone.id, sectionCode: section.code, zoneCode: zone.code, capacity: zone.capacity, status: zone.status === "ACTIVE" ? "AVAILABLE" as const : zone.status, blockedReason: zone.blockedReason, killedAt: zone.killedAt })));
      if (seats.length) await tx.primaryEventSeatInventory.createMany({ data: seats });
      if (zones.length) await tx.primaryEventGaZoneInventory.createMany({ data: zones });
      await recordPrimaryAuditAndOutbox(this.capability, tx, { organizerId: input.organizerId, eventId: input.eventId, actorUserId: input.actor.id, actorType: "USER", action: "EVENT_LAYOUT_BOUND", targetType: "PrimaryEventLayoutSnapshot", targetId: snapshot.id, after: { venueLayoutId: layout.id, sourceLayoutVersion: layout.version, seatCount: seats.length, gaZoneCount: zones.length }, requestId: input.requestId, topic: "primary.event-layout.bound", payload: { organizerId: input.organizerId, eventId: input.eventId, snapshotId: snapshot.id }, idempotencyKey: `${input.requestId}:event-layout-bound` });
      return { snapshot, replayed: false, seatCount: seats.length, gaZoneCount: zones.length };
    }, { isolationLevel: "Serializable" });
  }
}
