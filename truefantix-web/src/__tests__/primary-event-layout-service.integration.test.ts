/** @jest-environment node */
import { generateKeyPairSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { createPrimaryAdmissionInternalCapability, PrimaryAdmissionService, requirePrimaryAdmissionTestConfig } from "@/lib/primary/admission-service";
import { requirePrimaryPreflight } from "@/lib/primary/config";
import { PrimaryEventLayoutService } from "@/lib/primary/event-layout-service";
import { assertActivePaymentSeatHold, PrimaryPaymentSeatHoldBindingService } from "@/lib/primary/payment-seat-hold-binding-service";
import { PrimarySeatPurchaseFinalizationService } from "@/lib/primary/seat-purchase-finalization-service";
import { PrimaryEventSeatPaymentService } from "@/lib/primary/seat-payment-service";
import { PrimaryEventSeatCancellationService } from "@/lib/primary/seat-cancellation-service";
import { PrimaryEventSeatAdmissionService } from "@/lib/primary/seat-admission-service";
import { PrimaryEventSeatAdmissionLifecycleService } from "@/lib/primary/seat-admission-lifecycle-service";
import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";
import { PrimaryVenueLayoutService } from "@/lib/primary/venue-layout-service";

const databaseUrl = process.env.PRIMARY_INTEGRATION_DATABASE_URL;

if (!databaseUrl) {
  describe("primary event-layout PostgreSQL integration preflight", () => {
    it("requires PRIMARY_INTEGRATION_DATABASE_URL before initializing the database lane", () => {
      expect(databaseUrl).toBeUndefined();
    });
  });
} else {
  describe("primary event-layout PostgreSQL integration", () => {
    const capability = requirePrimaryPreflight({
      NODE_ENV: "test",
      PRIMARY_TICKETING_ENABLED: "true",
      PRIMARY_TICKETING_ENVIRONMENT_ID: "isolated-test",
      PRIMARY_TICKETING_DEPLOYMENT_ID: "isolated-test",
      PRIMARY_TICKETING_DATABASE_URL: databaseUrl,
      DATABASE_URL: databaseUrl,
    } as NodeJS.ProcessEnv);
    const pool = new Pool({ connectionString: databaseUrl });
    const db = new PrismaClient({ adapter: new PrismaPg(pool) });
    const admissionKeys = generateKeyPairSync("ed25519");
    const admissionConfig = requirePrimaryAdmissionTestConfig(capability, {
      NODE_ENV: "test",
      PRIMARY_ADMISSION_SIGNING_KEY_ID: "test_reserved_seat_finalization",
      PRIMARY_ADMISSION_PRIVATE_KEY: admissionKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      PRIMARY_ADMISSION_PUBLIC_KEY: admissionKeys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    } as NodeJS.ProcessEnv);
    const admissionInternal = createPrimaryAdmissionInternalCapability(capability);
    const service = new PrimaryEventLayoutService(db, capability);
    const venueService = new PrimaryVenueLayoutService(db, capability);
    const runId = `${process.pid}-${Date.now()}`;
    let sequence = 0;

    async function seedScope(prefix: string, eventStatus: "DRAFT" | "APPROVED" = "DRAFT") {
      const n = ++sequence;
      const user = await db.user.create({ data: {
        email: `event-layout-${prefix}-${runId}-${n}@example.test`,
        passwordHash: "synthetic", emailVerifiedAt: new Date(), firstName: "Layout", lastName: `${n}`,
        phone: `+7${String(Date.now() + n).slice(-10)}`, phoneVerifiedAt: new Date(),
        streetAddress1: "1 Test", city: "Toronto", region: "ON", postalCode: "A1A1A1", country: "CA",
      } });
      const organizer = await db.primaryOrganizer.create({ data: {
        legalName: `Layout ${prefix} ${n}`, displayName: `Layout ${prefix} ${n}`,
        addressLine1: "1 Test", city: "Toronto", region: "ON", postalCode: "A1A1A1", country: "CA",
        supportEmail: `layout-org-${prefix}-${runId}-${n}@example.test`, status: "APPROVED", createdByUserId: user.id,
        memberships: { create: { userId: user.id, role: "OWNER", status: "ACTIVE", invitedByUserId: user.id, acceptedAt: new Date() } },
      } });
      const event = await db.primaryEvent.create({ data: {
        organizerId: organizer.id, title: `Layout ${prefix}`, description: "Synthetic", category: "CONCERT",
        venueName: "Test Hall", venueAddressLine1: "1 Test", venueCity: "Toronto", venueRegion: "ON",
        venuePostalCode: "A1A1A1", venueCountry: "CA", startsAtLocal: new Date("2040-01-01T19:00:00Z"),
        endsAtLocal: new Date("2040-01-01T22:00:00Z"), timezone: "America/Toronto",
        contactEmail: "events@example.test", draftPolicyText: "Synthetic", totalCapacity: 200, status: eventStatus,
      } });
      const ticketType = await db.primaryTicketType.create({ data: {
        organizerId: organizer.id, eventId: event.id, name: "Existing GA", allocatedQuantity: 200,
        currency: "CAD", basePriceMinor: 2500,
      } });
      return { user, organizer, event, ticketType };
    }

    async function seedLayout(organizerId: string, name: string, status: "DRAFT" | "PUBLISHED" = "PUBLISHED") {
      const layout = await db.primaryVenueLayout.create({ data: {
        organizerId, name, version: 1, status: "DRAFT", configurationJson: { version: 1, name },
        configurationHash: name.padEnd(64, "0").slice(0, 64), publishedAt: null,
      } });
      const reserved = await db.primaryVenueSection.create({ data: {
        organizerId, layoutId: layout.id, code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", sortOrder: 0,
      } });
      const row = await db.primaryVenueRow.create({ data: {
        organizerId, layoutId: layout.id, sectionId: reserved.id, code: "A", label: "Row A", sortOrder: 0,
      } });
      await db.primaryVenueSeat.createMany({ data: [
        { organizerId, layoutId: layout.id, sectionId: reserved.id, rowId: row.id, code: "1", label: "A1", sortOrder: 0, accessibility: true, companionAllowed: true, isAisle: true },
        { organizerId, layoutId: layout.id, sectionId: reserved.id, rowId: row.id, code: "2", label: "A2", sortOrder: 1, obstructedView: true, status: "BLOCKED", blockedReason: "Sightline" },
        { organizerId, layoutId: layout.id, sectionId: reserved.id, rowId: row.id, code: "3", label: "A3", sortOrder: 2, status: "PRODUCTION_KILLED", killedAt: new Date() },
      ] });
      const ga = await db.primaryVenueSection.create({ data: {
        organizerId, layoutId: layout.id, code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", sortOrder: 1,
      } });
      await db.primaryVenueGaZone.create({ data: {
        organizerId, layoutId: layout.id, sectionId: ga.id, code: "LAWN", name: "Lawn", capacity: 100,
        accessibility: true, status: "BLOCKED", blockedReason: "Weather hold",
      } });
      return status === "PUBLISHED"
        ? db.primaryVenueLayout.update({ where: { id: layout.id }, data: { status: "PUBLISHED", publishedAt: new Date() } })
        : layout;
    }

    async function seedPaidOrder(scope: Awaited<ReturnType<typeof seedScope>>, suffix: string) {
      const now = new Date();
      const reservation = await db.primaryInventoryReservation.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, ticketTypeId: scope.ticketType.id, buyerUserId: scope.user.id,
        quantity: 1, expiresAt: new Date(now.getTime() + 60_000), createIdempotencyKey: `seat-integration-reservation-${suffix}-${runId}`,
      } });
      const order = await db.primaryOrder.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: scope.user.id, reservationId: reservation.id,
        status: "PAID", currency: "CAD", faceValueSubtotalMinor: 2500, grossTotalMinor: 2500,
        createIdempotencyKey: `seat-integration-order-${suffix}-${runId}`,
        prepareIdempotencyKey: `seat-integration-prepare-${suffix}-${runId}`, prepareReconciliationDelayMs: 60_000,
        paymentProcessingAt: now, paidAt: now,
      } });
      const attempt = await db.primaryPaymentAttempt.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: scope.user.id, reservationId: reservation.id,
        orderId: order.id, status: "SUCCEEDED", expectedAmountMinor: 2500, currency: "CAD",
        createIdempotencyKey: `seat-integration-payment-${suffix}-${runId}`, providerIntentId: `pi_seat_${suffix}_${runId}`,
        providerCreatedAt: now, terminalAt: now,
      } });
      return { order, attempt };
    }

    async function seedAdmissionTicket(scope: Awaited<ReturnType<typeof seedScope>>, suffix: string) {
      const { order } = await seedPaidOrder(scope, suffix);
      const line = await db.primaryOrderLine.create({ data: {
        orderId: order.id, reservationId: order.reservationId, ticketTypeId: scope.ticketType.id, quantity: 1,
        ticketTypeNameSnapshot: scope.ticketType.name, unitFaceValueMinor: 2500, faceValueSubtotalMinor: 2500, currency: "CAD",
      } });
      const ticket = await db.primaryAdmissionTicket.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: scope.user.id, reservationId: order.reservationId,
        orderId: order.id, orderLineId: line.id, ticketTypeId: scope.ticketType.id, unitNumber: 1,
        issuanceIdempotencyKey: `seat-integration-ticket-${suffix}-${runId}`,
      } });
      return { order, line, ticket };
    }

    afterAll(async () => {
      await db.$disconnect();
      await pool.end();
    });

    it("authorizes the owner and copies reserved and GA inventory attributes without mutating existing GA inventory", async () => {
      const scope = await seedScope("copy");
      const layout = await seedLayout(scope.organizer.id, `Copy ${runId}`);
      const result = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `layout-copy-${runId}`,
      });

      expect(result).toMatchObject({ replayed: false, seatCount: 3, gaZoneCount: 1 });
      expect(await db.primaryEventSeatInventory.findMany({ where: { eventId: scope.event.id }, orderBy: { seatCode: "asc" }, select: {
        seatCode: true, accessibility: true, companionAllowed: true, isAisle: true, obstructedView: true, status: true, blockedReason: true, killedAt: true,
      } })).toEqual([
        { seatCode: "1", accessibility: true, companionAllowed: true, isAisle: true, obstructedView: false, status: "AVAILABLE", blockedReason: null, killedAt: null },
        { seatCode: "2", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: true, status: "BLOCKED", blockedReason: "Sightline", killedAt: null },
        { seatCode: "3", accessibility: false, companionAllowed: false, isAisle: false, obstructedView: false, status: "PRODUCTION_KILLED", blockedReason: null, killedAt: expect.any(Date) },
      ]);
      expect(await db.primaryEventGaZoneInventory.findMany({ where: { eventId: scope.event.id }, select: { zoneCode: true, capacity: true, status: true } }))
        .toEqual([{ zoneCode: "LAWN", capacity: 100, status: "BLOCKED" }]);
      expect(await db.primaryTicketType.findUniqueOrThrow({ where: { id: scope.ticketType.id } })).toMatchObject({ allocatedQuantity: 200 });
      expect(await db.primaryInventoryReservation.count({ where: { eventId: scope.event.id } })).toBe(0);
      expect(await db.primaryAuditEvent.count({ where: { eventId: scope.event.id, action: "EVENT_LAYOUT_BOUND" } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { organizerId: scope.organizer.id, topic: "primary.event-layout.bound" } })).toBe(1);
      await expect(db.primaryEventLayoutSnapshot.findUniqueOrThrow({ where: { id: result.snapshot.id }, select: {
        sourceLayoutName: true, sourceLayoutVersion: true, sourceConfigurationHash: true, configurationJson: true,
      } })).resolves.toEqual({
        sourceLayoutName: `Copy ${runId}`,
        sourceLayoutVersion: 1,
        sourceConfigurationHash: `Copy ${runId}`.padEnd(64, "0").slice(0, 64),
        configurationJson: { version: 1, name: `Copy ${runId}` },
      });
      await expect(db.primaryEventLayoutSnapshot.update({ where: { id: result.snapshot.id }, data: { sourceLayoutName: "mutated" } })).rejects.toThrow(/immutable/i);
    });

    it("freezes the section, row, seat, and GA-zone tree once its layout version is published", async () => {
      const scope = await seedScope("published-tree-immutability");
      const layout = await seedLayout(scope.organizer.id, `Published tree ${runId}`);
      const section = await db.primaryVenueSection.findFirstOrThrow({ where: { layoutId: layout.id, code: "ORCH" }, select: { id: true } });
      const row = await db.primaryVenueRow.findFirstOrThrow({ where: { layoutId: layout.id, sectionId: section.id }, select: { id: true } });
      const seat = await db.primaryVenueSeat.findFirstOrThrow({ where: { layoutId: layout.id, rowId: row.id }, select: { id: true } });
      const zone = await db.primaryVenueGaZone.findFirstOrThrow({ where: { layoutId: layout.id }, select: { id: true } });

      await expect(db.primaryVenueSection.update({ where: { id: section.id }, data: { name: "Changed" } })).rejects.toThrow(/child records are immutable/i);
      await expect(db.primaryVenueRow.update({ where: { id: row.id }, data: { label: "Changed" } })).rejects.toThrow(/child records are immutable/i);
      await expect(db.primaryVenueSeat.update({ where: { id: seat.id }, data: { label: "Changed" } })).rejects.toThrow(/child records are immutable/i);
      await expect(db.primaryVenueGaZone.update({ where: { id: zone.id }, data: { capacity: 101 } })).rejects.toThrow(/child records are immutable/i);
    });

    it("freezes materialized EventSeat and EventGA projection fields while allowing seat lifecycle state", async () => {
      const scope = await seedScope("inventory-immutability");
      const layout = await seedLayout(scope.organizer.id, `Inventory immutability ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `inventory-immutability-${runId}`,
      });
      const seat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      const zone = await db.primaryEventGaZoneInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id }, select: { id: true },
      });

      await expect(db.primaryEventSeatInventory.update({ where: { id: seat.id }, data: { label: "rewritten" } }))
        .rejects.toThrow(/projection fields are immutable/i);
      await expect(db.primaryEventGaZoneInventory.update({ where: { id: zone.id }, data: { capacity: 999 } }))
        .rejects.toThrow(/projection fields are immutable/i);
      await expect(db.primaryEventSeatInventory.update({ where: { id: seat.id }, data: { status: "BLOCKED", blockedReason: "Staging hold" } }))
        .resolves.toMatchObject({ id: seat.id, status: "BLOCKED", blockedReason: "Staging hold" });
      await expect(db.primaryEventSeatInventory.delete({ where: { id: seat.id } }))
        .rejects.toThrow(/cannot be deleted/i);
    });

    it("rejects EventSeat and EventGA inventory sourced from another layout in the same organizer", async () => {
      const scope = await seedScope("source-layout-bound");
      const layout = await seedLayout(scope.organizer.id, `Bound source ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `source-layout-bind-${runId}`,
      });
      const otherLayout = await seedLayout(scope.organizer.id, `Other source ${runId}`);
      const [otherSeat, otherZone, tier] = await Promise.all([
        db.primaryVenueSeat.findFirstOrThrow({ where: { layoutId: otherLayout.id }, select: { id: true } }),
        db.primaryVenueGaZone.findFirstOrThrow({ where: { layoutId: otherLayout.id }, select: { id: true } }),
        db.primaryEventPriceTier.findFirstOrThrow({ where: { layoutSnapshotId: binding.snapshot.id }, select: { id: true } }),
      ]);

      await expect(db.primaryEventSeatInventory.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, venueSeatId: otherSeat.id,
        priceTierId: tier.id, sectionCode: "SIDE", rowCode: "B", seatCode: "99", label: "B99",
      } })).rejects.toThrow(/source seat must belong to the event layout snapshot/i);
      await expect(db.primaryEventGaZoneInventory.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, venueGaZoneId: otherZone.id,
        priceTierId: tier.id, sectionCode: "SIDE", zoneCode: "SIDE-GA", capacity: 1,
      } })).rejects.toThrow(/source zone must belong to the event layout snapshot/i);
    });

    it("replays the same immutable event snapshot without duplicating inventory or audit/outbox evidence", async () => {
      const scope = await seedScope("replay");
      const layout = await seedLayout(scope.organizer.id, `Replay ${runId}`);
      const input = { actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `layout-replay-${runId}` };
      const first = await service.bindAndMaterialize(input);
      const replay = await service.bindAndMaterialize(input);

      expect(replay).toMatchObject({ replayed: true, snapshot: { id: first.snapshot.id } });
      expect(await db.primaryEventLayoutSnapshot.count({ where: { eventId: scope.event.id } })).toBe(1);
      expect(await db.primaryEventSeatInventory.count({ where: { eventId: scope.event.id } })).toBe(3);
      expect(await db.primaryEventGaZoneInventory.count({ where: { eventId: scope.event.id } })).toBe(1);
      expect(await db.primaryAuditEvent.count({ where: { eventId: scope.event.id, action: "EVENT_LAYOUT_BOUND" } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { organizerId: scope.organizer.id, topic: "primary.event-layout.bound" } })).toBe(1);
    });

    it("rejects cross-tenant, unpublished-layout, and non-draft event bindings without residue", async () => {
      const owner = await seedScope("owner");
      const foreign = await seedScope("foreign");
      const approved = await seedScope("approved", "APPROVED");
      const ownerLayout = await seedLayout(owner.organizer.id, `Owner ${runId}`);
      const draftLayout = await seedLayout(owner.organizer.id, `Draft ${runId}`, "DRAFT");
      const approvedLayout = await seedLayout(approved.organizer.id, `Approved ${runId}`);

      await expect(service.bindAndMaterialize({ actor: { id: foreign.user.id, role: foreign.user.role }, organizerId: owner.organizer.id,
        eventId: owner.event.id, venueLayoutId: ownerLayout.id, requestId: `cross-${runId}` })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(service.bindAndMaterialize({ actor: { id: owner.user.id, role: owner.user.role }, organizerId: owner.organizer.id,
        eventId: owner.event.id, venueLayoutId: draftLayout.id, requestId: `draft-${runId}` })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(service.bindAndMaterialize({ actor: { id: approved.user.id, role: approved.user.role }, organizerId: approved.organizer.id,
        eventId: approved.event.id, venueLayoutId: approvedLayout.id, requestId: `approved-${runId}` })).rejects.toMatchObject({ code: "INVALID_EVENT_STATE" });
      expect(await db.primaryEventLayoutSnapshot.count({ where: { eventId: { in: [owner.event.id, approved.event.id] } } })).toBe(0);
      expect(await db.primaryEventSeatInventory.count({ where: { eventId: { in: [owner.event.id, approved.event.id] } } })).toBe(0);
      expect(await db.primaryEventGaZoneInventory.count({ where: { eventId: { in: [owner.event.id, approved.event.id] } } })).toBe(0);
      expect(await db.primaryAuditEvent.count({ where: { eventId: { in: [owner.event.id, approved.event.id] }, action: "EVENT_LAYOUT_BOUND" } })).toBe(0);
    });

    it("publishes an imported draft idempotently before binding it to an event", async () => {
      const scope = await seedScope("workflow");
      const actor = { id: scope.user.id, role: scope.user.role };
      const draft = await venueService.createDraft({ actor, organizerId: scope.organizer.id, requestId: `workflow-import-${runId}`, layout: {
        name: `Workflow ${runId}`,
        sections: [
          { code: "BALC", name: "Balcony", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1", isAisle: true }, { code: "2", accessibility: true }] }] },
          { code: "FLOOR", name: "Floor", kind: "GENERAL_ADMISSION", gaZone: { code: "FLOOR", name: "Floor GA", capacity: 50, accessibility: true } },
        ],
      } });
      expect(draft.status).toBe("DRAFT");

      const published = await venueService.publishDraft({ actor, organizerId: scope.organizer.id, layoutId: draft.id, requestId: `workflow-publish-${runId}` });
      const replay = await venueService.publishDraft({ actor, organizerId: scope.organizer.id, layoutId: draft.id, requestId: `workflow-publish-replay-${runId}` });
      expect(published).toMatchObject({ replayed: false, layout: { status: "PUBLISHED", publishedAt: expect.any(Date) } });
      expect(replay).toMatchObject({ replayed: true, layout: { id: draft.id } });
      expect(await db.primaryAuditEvent.count({ where: { targetId: draft.id, action: "VENUE_LAYOUT_PUBLISHED" } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { organizerId: scope.organizer.id, topic: "primary.venue-layout.published" } })).toBe(1);

      const bound = await service.bindAndMaterialize({ actor, organizerId: scope.organizer.id, eventId: scope.event.id, venueLayoutId: draft.id, requestId: `workflow-bind-${runId}` });
      expect(bound).toMatchObject({ replayed: false, seatCount: 2, gaZoneCount: 1 });
    });

    it("allows exactly one serializable exact-seat hold to commit for the same materialized seat", async () => {
      const scope = await seedScope("hold-race");
      const layout = await seedLayout(scope.organizer.id, `Hold race ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `layout-hold-race-${runId}`,
      });
      const eventSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" },
        select: { id: true },
      });
      const holds = new PrimaryEventSeatHoldService(db as never);
      const expiresAt = new Date(Date.now() + 60_000);

      const results = await Promise.allSettled([
        holds.createExactHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [eventSeat.id], holdToken: `race-a-${runId}`, expiresAt }),
        holds.createExactHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [eventSeat.id], holdToken: `race-b-${runId}`, expiresAt }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: eventSeat.id }, select: { status: true, holdToken: true, version: true } }))
        .resolves.toMatchObject({ status: "HELD", holdToken: expect.stringMatching(new RegExp(`^race-[ab]-${runId}$`)), version: 1 });
    });

    it("rolls back an earlier exact seat when a competing hold invalidates a later versioned seat", async () => {
      const scope = await seedScope("hold-partial-rollback");
      const layout = await seedLayout(scope.organizer.id, `Hold partial rollback ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `layout-hold-partial-rollback-${runId}`,
      });
      await db.primaryEventSeatInventory.updateMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id },
        data: { status: "AVAILABLE", blockedReason: null, killedAt: null },
      });
      const seats = await db.primaryEventSeatInventory.findMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, orderBy: { seatCode: "asc" }, select: { id: true },
      });
      let observed!: () => void;
      let resume!: () => void;
      const observedSeats = new Promise<void>((resolve) => { observed = resolve; });
      const resumeStaleHold = new Promise<void>((resolve) => { resume = resolve; });
      const staleDb = {
        $transaction: (callback: (tx: { primaryEventSeatInventory: { findMany(args: object): Promise<unknown>; updateMany(args: object): Promise<unknown> } }) => Promise<unknown>, options: { isolationLevel: "Serializable" }) => db.$transaction(async (tx) => callback({ primaryEventSeatInventory: {
          findMany: async (args) => {
            const inventory = await tx.primaryEventSeatInventory.findMany(args as never);
            observed();
            await resumeStaleHold;
            return inventory;
          },
          updateMany: (args) => tx.primaryEventSeatInventory.updateMany(args as never),
        } }), options),
      };
      const expiresAt = new Date(Date.now() + 60_000);
      const staleHold = new PrimaryEventSeatHoldService(staleDb as never).createExactHold({
        eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [seats[0].id, seats[1].id], holdToken: `stale-${runId}`, expiresAt,
      });
      await observedSeats;
      const competingHold = new PrimaryEventSeatHoldService(db as never).createExactHold({
        eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [seats[1].id], holdToken: `winner-${runId}`, expiresAt,
      });
      await expect(competingHold).resolves.toMatchObject({ seatIds: [seats[1].id] });
      resume();
      await expect(staleHold).rejects.toBeDefined();

      await expect(db.primaryEventSeatInventory.findMany({ where: { id: { in: seats.map((seat) => seat.id) } }, orderBy: { id: "asc" }, select: { id: true, status: true, holdToken: true } }))
        .resolves.toEqual(expect.arrayContaining([
          { id: seats[0].id, status: "AVAILABLE", holdToken: null },
          { id: seats[1].id, status: "HELD", holdToken: `winner-${runId}` },
        ]));
    });

    it("allows only one conflicting serializable best-available hold to commit", async () => {
      const scope = await seedScope("best-available-race");
      const layout = await seedLayout(scope.organizer.id, `Best available race ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `best-available-bind-${runId}`,
      });
      await db.primaryEventSeatInventory.updateMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id },
        data: { status: "AVAILABLE", blockedReason: null, killedAt: null },
      });
      const holds = new PrimaryEventSeatHoldService(db as never);
      const expiresAt = new Date(Date.now() + 60_000);

      const results = await Promise.allSettled([
        holds.createBestAvailableHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, quantity: 2, holdToken: `best-race-a-${runId}`, expiresAt }),
        holds.createBestAvailableHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, quantity: 2, holdToken: `best-race-b-${runId}`, expiresAt }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      const held = await db.primaryEventSeatInventory.findMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "HELD" }, select: { holdToken: true },
      });
      expect(held).toEqual([{ holdToken: expect.stringMatching(new RegExp(`^best-race-[ab]-${runId}$`)) }, { holdToken: expect.stringMatching(new RegExp(`^best-race-[ab]-${runId}$`)) }]);
    });

    it("release-readiness: fences exact-versus-best holds and freezes the bound snapshot projection", async () => {
      const scope = await seedScope("release-readiness");
      const layout = await seedLayout(scope.organizer.id, `Release readiness ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `release-readiness-bind-${runId}`,
      });
      const seats = await db.primaryEventSeatInventory.findMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id }, orderBy: { seatCode: "asc" }, select: { id: true },
      });
      await db.primaryEventSeatInventory.updateMany({
        where: { id: { in: seats.map((seat) => seat.id) } }, data: { status: "AVAILABLE", blockedReason: null, killedAt: null },
      });
      const holds = new PrimaryEventSeatHoldService(db as never);
      const expiresAt = new Date(Date.now() + 60_000);
      const results = await Promise.allSettled([
        holds.createExactHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [seats[0].id], holdToken: `release-exact-${runId}`, expiresAt }),
        holds.createBestAvailableHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, quantity: 2, holdToken: `release-best-${runId}`, expiresAt }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      await expect(db.primaryEventLayoutSnapshot.update({ where: { id: binding.snapshot.id }, data: { sourceLayoutName: "rewritten" } }))
        .rejects.toThrow(/immutable/i);
      await expect(db.primaryEventSeatInventory.update({ where: { id: seats[0].id }, data: { seatCode: "rewritten" } }))
        .rejects.toThrow(/projection fields are immutable/i);
    });

    it("persists the snapshot-scoped payment hold binding and finalizes its matching held seat exactly once", async () => {
      const scope = await seedScope("payment-finalization");
      const layout = await seedLayout(scope.organizer.id, `Payment finalization ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `payment-bind-layout-${runId}`,
      });
      const eventSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      const token = `payment-hold-${runId}`;
      const now = new Date();
      const holds = new PrimaryEventSeatHoldService(db as never, () => now);
      await holds.createExactHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [eventSeat.id], holdToken: token, expiresAt: new Date(now.getTime() + 60_000) });
      const { order, attempt } = await seedPaidOrder(scope, "finalization");
      const paymentBindings = new PrimaryPaymentSeatHoldBindingService(db as never);
      const bindingInput = { paymentAttemptId: attempt.id, organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: scope.user.id, layoutSnapshotId: binding.snapshot.id, holdToken: token, seatIds: [eventSeat.id], now };
      await expect(paymentBindings.bind(bindingInput)).resolves.toMatchObject({ replayed: false, layoutSnapshotId: binding.snapshot.id, holdToken: token });
      await expect(paymentBindings.bind(bindingInput)).resolves.toMatchObject({ replayed: true });

      const payments = new PrimaryEventSeatPaymentService(db as never, capability, () => now);
      const input = { actorUserId: scope.user.id, organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, orderId: order.id, paymentAttemptId: attempt.id, seatIds: [eventSeat.id], holdToken: token, requestId: `payment-finalize-${runId}` };
      await expect(payments.finalizeHeldSeats(input)).resolves.toMatchObject({ soldCount: 1, replayed: false });
      await expect(payments.finalizeHeldSeats(input)).resolves.toMatchObject({ soldCount: 1, replayed: true });
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: eventSeat.id }, select: { status: true, holdToken: true, layoutSnapshotId: true } }))
        .resolves.toEqual({ status: "SOLD", holdToken: null, layoutSnapshotId: binding.snapshot.id });
      expect(await db.primaryPaymentSeatHoldBinding.count({ where: { paymentAttemptId: attempt.id } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { idempotencyKey: `${input.requestId}:event-seats-sold` } })).toBe(1);
    });

    it("converges concurrent finalization retries with one parent request ID into one seat, admission, and lifecycle link", async () => {
      const scope = await seedScope("finalization-request-race");
      const layout = await seedLayout(scope.organizer.id, `Finalization request race ${runId}`);
      const materialized = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `finalization-race-layout-${runId}`,
      });
      const eventSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: materialized.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      const now = new Date();
      const holdToken = `finalization-race-hold-${runId}`;
      await new PrimaryEventSeatHoldService(db as never, () => now).createExactHold({
        eventId: scope.event.id, layoutSnapshotId: materialized.snapshot.id, seatIds: [eventSeat.id], holdToken,
        expiresAt: new Date(now.getTime() + 60_000),
      });
      const { order, attempt } = await seedPaidOrder(scope, "finalization-request-race");
      await db.primaryOrderLine.create({ data: {
        orderId: order.id, reservationId: order.reservationId, ticketTypeId: scope.ticketType.id, quantity: 1,
        ticketTypeNameSnapshot: scope.ticketType.name, unitFaceValueMinor: 2500, faceValueSubtotalMinor: 2500, currency: "CAD",
      } });
      await new PrimaryPaymentSeatHoldBindingService(db as never).bind({
        paymentAttemptId: attempt.id, organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: scope.user.id,
        layoutSnapshotId: materialized.snapshot.id, holdToken, seatIds: [eventSeat.id], now,
      });
      const input = {
        internalCapability: admissionInternal, actorUserId: scope.user.id, organizerId: scope.organizer.id, eventId: scope.event.id,
        layoutSnapshotId: materialized.snapshot.id, orderId: order.id, paymentAttemptId: attempt.id, seatIds: [eventSeat.id],
        holdToken, requestId: `finalization-parent-request-${runId}`,
      };
      const finalizer = () => new PrimarySeatPurchaseFinalizationService(
        new PrimaryEventSeatPaymentService(db as never, capability, () => now),
        new PrimaryAdmissionService(db, capability, admissionConfig, () => now),
        new PrimaryEventSeatAdmissionLifecycleService(db as never, capability),
      );

      const raced = await Promise.allSettled([finalizer().finalize(input), finalizer().finalize(input)]);
      const completed = raced.filter((result): result is PromiseFulfilledResult<Awaited<ReturnType<ReturnType<typeof finalizer>["finalize"]>>> => result.status === "fulfilled");
      expect(completed).toHaveLength(2);
      expect(completed.filter((result) => result.value.payment.replayed)).toHaveLength(1);

      await expect(finalizer().finalize(input)).resolves.toMatchObject({
        payment: { replayed: true, soldCount: 1 },
        issued: [{ ticket: { orderId: order.id } }],
        links: [{ eventSeatId: eventSeat.id, replayed: true }],
      });
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: eventSeat.id }, select: { status: true, version: true, holdToken: true } }))
        .resolves.toEqual({ status: "SOLD", version: 2, holdToken: null });
      expect(await db.primaryAdmissionTicket.count({ where: { orderId: order.id } })).toBe(1);
      expect(await db.primaryEventSeatLifecycleLink.count({ where: { eventSeatId: eventSeat.id } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { idempotencyKey: `${input.requestId}:seat-finalization:event-seats-sold` } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { idempotencyKey: `${input.requestId}:admission-issuance:1:admission_issued` } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { idempotencyKey: `${input.requestId}:seat-admission-link:${eventSeat.id}:event-seat-admission-linked` } })).toBe(1);
    });

    it("fails closed when a hold expires after checkout preflight but before payment-binding persistence", async () => {
      const scope = await seedScope("checkout-preflight-race");
      const layout = await seedLayout(scope.organizer.id, `Checkout preflight race ${runId}`);
      const materialized = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `checkout-preflight-layout-${runId}`,
      });
      const eventSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: materialized.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      const now = new Date();
      const token = `checkout-preflight-${runId}`;
      const holds = new PrimaryEventSeatHoldService(db as never, () => now);
      await holds.createExactHold({
        eventId: scope.event.id, layoutSnapshotId: materialized.snapshot.id, seatIds: [eventSeat.id], holdToken: token,
        expiresAt: new Date(now.getTime() + 60_000),
      });
      const bindingInput = {
        organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: materialized.snapshot.id,
        holdToken: token, seatIds: [eventSeat.id], now,
      };

      await expect(assertActivePaymentSeatHold(db as never, bindingInput)).resolves.toHaveLength(1);
      await db.primaryEventSeatInventory.update({
        where: { id: eventSeat.id }, data: { holdExpiresAt: new Date(now.getTime() - 1) },
      });
      const { attempt } = await seedPaidOrder(scope, "checkout-preflight-race");
      const paymentBindings = new PrimaryPaymentSeatHoldBindingService(db as never);

      await expect(paymentBindings.bind({ paymentAttemptId: attempt.id, buyerUserId: scope.user.id, ...bindingInput }))
        .rejects.toMatchObject({ code: "PAYMENT_SEAT_HOLD_NOT_ACTIVE" });
      expect(await db.primaryPaymentSeatHoldBinding.count({ where: { paymentAttemptId: attempt.id } })).toBe(0);
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: eventSeat.id }, select: { status: true, holdToken: true, holdExpiresAt: true } }))
        .resolves.toMatchObject({ status: "HELD", holdToken: token, holdExpiresAt: expect.any(Date) });
    });

    it("serializes expired-hold reclaim with a replacement hold and a competing cancellation", async () => {
      const scope = await seedScope("reclaim-cancellation");
      const layout = await seedLayout(scope.organizer.id, `Reclaim cancellation ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `reclaim-bind-layout-${runId}`,
      });
      const expiredSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      const soldSeat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, id: { not: expiredSeat.id } }, select: { id: true },
      });
      const now = new Date();
      await db.primaryEventSeatInventory.updateMany({ where: { id: expiredSeat.id }, data: { status: "HELD", holdToken: `expired-${runId}`, holdExpiresAt: new Date(now.getTime() - 1_000) } });
      await db.primaryEventSeatInventory.updateMany({ where: { id: soldSeat.id }, data: { status: "SOLD", blockedReason: null, killedAt: null } });
      const holds = new PrimaryEventSeatHoldService(db as never, () => now);
      const cancellation = new PrimaryEventSeatCancellationService(db as never, capability, () => now);
      const replacement = holds.createExactHold({ eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, seatIds: [expiredSeat.id], holdToken: `replacement-${runId}`, expiresAt: new Date(now.getTime() + 60_000) });
      const cancelOne = cancellation.cancelSoldSeats({ actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id, eventId: scope.event.id, seatIds: [soldSeat.id], cancellationKey: `cancel-a-${runId}`, requestId: `cancel-a-${runId}` });
      const cancelTwo = cancellation.cancelSoldSeats({ actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id, eventId: scope.event.id, seatIds: [soldSeat.id], cancellationKey: `cancel-b-${runId}`, requestId: `cancel-b-${runId}` });
      const results = await Promise.allSettled([replacement, cancelOne, cancelTwo]);
      expect(results[0].status).toBe("fulfilled");
      expect(results.slice(1).filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.slice(1).filter((result) => result.status === "rejected")).toHaveLength(1);
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: expiredSeat.id }, select: { status: true, holdToken: true, version: true } }))
        .resolves.toEqual({ status: "HELD", holdToken: `replacement-${runId}`, version: 2 });
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: soldSeat.id }, select: { status: true, cancellationKey: true } }))
        .resolves.toMatchObject({ status: "CANCELLED", cancellationKey: expect.stringMatching(new RegExp(`^cancel-[ab]-${runId}$`)) });
      expect(await db.primaryOutboxMessage.count({ where: { organizerId: scope.organizer.id, topic: "primary.event-seat.cancelled" } })).toBe(1);
    });

    it("allows only one concurrent admission or cancellation transition for the same sold seat", async () => {
      const scope = await seedScope("admission-cancellation-race");
      const layout = await seedLayout(scope.organizer.id, `Admission cancellation race ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `admission-cancellation-bind-${runId}`,
      });
      const seat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      await db.primaryEventSeatInventory.update({ where: { id: seat.id }, data: { status: "SOLD", blockedReason: null, killedAt: null } });
      const now = new Date();
      const admission = new PrimaryEventSeatAdmissionService(db as never, capability, () => now);
      const cancellation = new PrimaryEventSeatCancellationService(db as never, capability, () => now);
      const results = await Promise.allSettled([
        admission.admitSoldSeats({ actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id, eventId: scope.event.id, seatIds: [seat.id], requestId: `admission-race-${runId}` }),
        cancellation.cancelSoldSeats({ actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id, eventId: scope.event.id, seatIds: [seat.id], cancellationKey: `cancel-race-${runId}`, requestId: `cancel-race-${runId}` }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      const finalSeat = await db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: seat.id }, select: { status: true, admittedAt: true, cancellationKey: true, version: true } });
      expect(finalSeat).toEqual(expect.objectContaining({ version: 1 }));
      expect((finalSeat.status === "CANCELLED" && finalSeat.admittedAt === null) || (finalSeat.status === "SOLD" && finalSeat.admittedAt instanceof Date)).toBe(true);
      expect(await db.primaryAuditEvent.count({ where: { eventId: scope.event.id, action: { in: ["EVENT_SEATS_ADMITTED", "EVENT_SEATS_CANCELLED"] } } })).toBe(1);
    });

    it("allows only one parallel durable lifecycle link for either unique EventSeat or admission-ticket identity", async () => {
      const scope = await seedScope("lifecycle-link-race");
      const layout = await seedLayout(scope.organizer.id, `Lifecycle link race ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `lifecycle-link-bind-${runId}`,
      });
      const seats = await db.primaryEventSeatInventory.findMany({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id }, orderBy: { seatCode: "asc" }, select: { id: true },
      });
      await db.primaryEventSeatInventory.updateMany({
        where: { id: { in: seats.slice(0, 2).map((seat) => seat.id) } }, data: { status: "SOLD", blockedReason: null, killedAt: null },
      });
      const first = await seedAdmissionTicket(scope, "lifecycle-a");
      const second = await seedAdmissionTicket(scope, "lifecycle-b");
      const base = { organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id };

      const sameSeat = await Promise.allSettled([
        db.primaryEventSeatLifecycleLink.create({ data: { ...base, eventSeatId: seats[0].id, orderLineId: first.line.id, admissionTicketId: first.ticket.id } }),
        db.primaryEventSeatLifecycleLink.create({ data: { ...base, eventSeatId: seats[0].id, orderLineId: second.line.id, admissionTicketId: second.ticket.id } }),
      ]);
      expect(sameSeat.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(await db.primaryEventSeatLifecycleLink.count({ where: { eventSeatId: seats[0].id } })).toBe(1);

      const ticketWinner = sameSeat.find((result) => result.status === "fulfilled") as PromiseFulfilledResult<{ admissionTicketId: string }>;
      const remainingTicket = ticketWinner.value.admissionTicketId === first.ticket.id ? second : first;
      const sameTicket = await Promise.allSettled([
        db.primaryEventSeatLifecycleLink.create({ data: { ...base, eventSeatId: seats[1].id, orderLineId: remainingTicket.line.id, admissionTicketId: remainingTicket.ticket.id } }),
        db.primaryEventSeatLifecycleLink.create({ data: { ...base, eventSeatId: seats[2].id, orderLineId: remainingTicket.line.id, admissionTicketId: remainingTicket.ticket.id } }),
      ]);
      expect(sameTicket.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(await db.primaryEventSeatLifecycleLink.count({ where: { admissionTicketId: remainingTicket.ticket.id } })).toBe(1);
    });

    it("allows only one concurrent admission lifecycle service link for the same sold seat", async () => {
      const scope = await seedScope("lifecycle-service-race");
      const layout = await seedLayout(scope.organizer.id, `Lifecycle service race ${runId}`);
      const binding = await service.bindAndMaterialize({
        actor: { id: scope.user.id, role: scope.user.role }, organizerId: scope.organizer.id,
        eventId: scope.event.id, venueLayoutId: layout.id, requestId: `lifecycle-service-bind-${runId}`,
      });
      const seat = await db.primaryEventSeatInventory.findFirstOrThrow({
        where: { eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, status: "AVAILABLE" }, select: { id: true },
      });
      await db.primaryEventSeatInventory.update({ where: { id: seat.id }, data: { status: "SOLD", blockedReason: null, killedAt: null } });
      const [first, second] = await Promise.all([
        seedAdmissionTicket(scope, "lifecycle-service-a"),
        seedAdmissionTicket(scope, "lifecycle-service-b"),
      ]);
      const lifecycle = new PrimaryEventSeatAdmissionLifecycleService(db as never, capability);
      const base = { organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: binding.snapshot.id, buyerUserId: scope.user.id, eventSeatId: seat.id };
      const results = await Promise.allSettled([
        lifecycle.link({ ...base, orderId: first.order.id, orderLineId: first.line.id, admissionTicketId: first.ticket.id, requestId: `lifecycle-service-a-${runId}` }),
        lifecycle.link({ ...base, orderId: second.order.id, orderLineId: second.line.id, admissionTicketId: second.ticket.id, requestId: `lifecycle-service-b-${runId}` }),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      expect(await db.primaryEventSeatLifecycleLink.count({ where: { eventSeatId: seat.id } })).toBe(1);
      expect(await db.primaryAuditEvent.count({ where: { eventId: scope.event.id, action: "EVENT_SEAT_ADMISSION_LINKED" } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { organizerId: scope.organizer.id, topic: "primary.event-seat.admission-linked" } })).toBe(1);
    });
  });
}
