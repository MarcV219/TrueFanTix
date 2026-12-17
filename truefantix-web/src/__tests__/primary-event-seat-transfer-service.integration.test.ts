/** @jest-environment node */
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { requirePrimaryPreflight } from "@/lib/primary/config";
import { PrimaryEventLayoutService } from "@/lib/primary/event-layout-service";
import { PrimaryEventSeatCancellationService } from "@/lib/primary/seat-cancellation-service";
import { PrimaryEventSeatTransferService } from "@/lib/primary/seat-transfer-service";

const databaseUrl = process.env.PRIMARY_INTEGRATION_DATABASE_URL;

if (!databaseUrl) {
  describe.skip("primary event-seat transfer PostgreSQL integration", () => {
    it("requires PRIMARY_INTEGRATION_DATABASE_URL for an isolated database", () => undefined);
  });
} else {
  describe("primary event-seat transfer PostgreSQL integration", () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const db = new PrismaClient({ adapter: new PrismaPg(pool) });
    const capability = requirePrimaryPreflight({
      NODE_ENV: "test", PRIMARY_TICKETING_ENABLED: "true", PRIMARY_TICKETING_ENVIRONMENT_ID: "isolated-test",
      PRIMARY_TICKETING_DEPLOYMENT_ID: "isolated-test", PRIMARY_TICKETING_DATABASE_URL: databaseUrl, DATABASE_URL: databaseUrl,
    } as NodeJS.ProcessEnv);
    const layouts = new PrimaryEventLayoutService(db, capability);
    const transfers = new PrimaryEventSeatTransferService(db as never, capability);
    const cancellations = new PrimaryEventSeatCancellationService(db as never, capability);
    const runId = `${process.pid}-${Date.now()}`;
    let sequence = 0;
    type TicketScope = { organizer: { id: string }; event: { id: string }; ticketType: { id: string } };
    type Buyer = { id: string };

    async function user(label: string) {
      const n = ++sequence;
      return db.user.create({ data: {
        email: `seat-transfer-${label}-${runId}-${n}@example.test`, passwordHash: "synthetic", emailVerifiedAt: new Date(),
        firstName: "Seat", lastName: `${label}${n}`, phone: `+7${String(Date.now() + n).slice(-10)}`, phoneVerifiedAt: new Date(),
        streetAddress1: "1 Test", city: "Toronto", region: "ON", postalCode: "A1A1A1", country: "CA",
      } });
    }

    async function ticketFor(scope: TicketScope, buyer: Buyer, suffix: string) {
      const now = new Date();
      const reservation = await db.primaryInventoryReservation.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, ticketTypeId: scope.ticketType.id, buyerUserId: buyer.id,
        quantity: 1, expiresAt: new Date(now.getTime() + 60_000), createIdempotencyKey: `transfer-reservation-${suffix}-${runId}`,
      } });
      const order = await db.primaryOrder.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: buyer.id, reservationId: reservation.id,
        status: "PAID", currency: "CAD", faceValueSubtotalMinor: 2500, grossTotalMinor: 2500,
        createIdempotencyKey: `transfer-order-${suffix}-${runId}`, prepareIdempotencyKey: `transfer-prepare-${suffix}-${runId}`,
        prepareReconciliationDelayMs: 60_000, paymentProcessingAt: now, paidAt: now,
      } });
      const line = await db.primaryOrderLine.create({ data: {
        orderId: order.id, ticketTypeId: scope.ticketType.id, reservationId: reservation.id, quantity: 1,
        ticketTypeNameSnapshot: "Transfer admission", unitFaceValueMinor: 2500, faceValueSubtotalMinor: 2500, currency: "CAD",
      } });
      await db.primaryPaymentAttempt.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: buyer.id, reservationId: reservation.id,
        orderId: order.id, status: "SUCCEEDED", expectedAmountMinor: 2500, currency: "CAD",
        createIdempotencyKey: `transfer-payment-${suffix}-${runId}`, providerIntentId: `pi_transfer_${suffix}_${runId}`,
        providerCreatedAt: now, terminalAt: now,
      } });
      const ticket = await db.primaryAdmissionTicket.create({ data: {
        organizerId: scope.organizer.id, eventId: scope.event.id, buyerUserId: buyer.id, reservationId: reservation.id,
        orderId: order.id, orderLineId: line.id, ticketTypeId: scope.ticketType.id, unitNumber: 1,
        issuanceIdempotencyKey: `transfer-issuance-${suffix}-${runId}`,
      } });
      return { ticket, line };
    }

    async function seed() {
      const owner = await user("owner");
      const organizer = await db.primaryOrganizer.create({ data: {
        legalName: `Seat transfer ${runId}`, displayName: `Seat transfer ${runId}`, addressLine1: "1 Test", city: "Toronto", region: "ON", postalCode: "A1A1A1", country: "CA",
        supportEmail: `seat-transfer-org-${runId}@example.test`, status: "APPROVED", createdByUserId: owner.id,
        memberships: { create: { userId: owner.id, role: "OWNER", status: "ACTIVE", invitedByUserId: owner.id, acceptedAt: new Date() } },
      } });
      const event = await db.primaryEvent.create({ data: {
        organizerId: organizer.id, title: `Seat transfer ${runId}`, description: "Synthetic", category: "CONCERT", venueName: "Test Hall",
        venueAddressLine1: "1 Test", venueCity: "Toronto", venueRegion: "ON", venuePostalCode: "A1A1A1", venueCountry: "CA",
        startsAtLocal: new Date("2040-01-01T19:00:00Z"), endsAtLocal: new Date("2040-01-01T22:00:00Z"), timezone: "America/Toronto",
        contactEmail: "events@example.test", draftPolicyText: "Synthetic", totalCapacity: 20,
      } });
      const ticketType = await db.primaryTicketType.create({ data: { organizerId: organizer.id, eventId: event.id, name: "Transfer", allocatedQuantity: 20, currency: "CAD", basePriceMinor: 2500 } });
      const layout = await db.primaryVenueLayout.create({ data: {
        organizerId: organizer.id, name: `Transfer layout ${runId}`, version: 1, status: "DRAFT", configurationJson: { version: 1 },
        configurationHash: "a".repeat(64), publishedAt: null,
      } });
      const section = await db.primaryVenueSection.create({ data: { organizerId: organizer.id, layoutId: layout.id, code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", sortOrder: 0 } });
      const row = await db.primaryVenueRow.create({ data: { organizerId: organizer.id, layoutId: layout.id, sectionId: section.id, code: "A", label: "Row A", sortOrder: 0 } });
      await db.primaryVenueSeat.create({ data: { organizerId: organizer.id, layoutId: layout.id, sectionId: section.id, rowId: row.id, code: "1", label: "A1", sortOrder: 0 } });
      await db.primaryVenueLayout.update({ where: { id: layout.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
      const bound = await layouts.bindAndMaterialize({ actor: { id: owner.id, role: owner.role }, organizerId: organizer.id, eventId: event.id, venueLayoutId: layout.id, requestId: `transfer-layout-${runId}-${sequence}` });
      const seat = await db.primaryEventSeatInventory.findFirstOrThrow({ where: { eventId: event.id, layoutSnapshotId: bound.snapshot.id }, select: { id: true } });
      const sender = await user("sender");
      const source = await ticketFor({ organizer, event, ticketType }, sender, `sender-${sequence}`);
      await db.primaryEventSeatInventory.update({ where: { id: seat.id }, data: { status: "SOLD" } });
      await db.primaryEventSeatLifecycleLink.create({ data: { organizerId: organizer.id, eventId: event.id, layoutSnapshotId: bound.snapshot.id, eventSeatId: seat.id, orderLineId: source.line.id, admissionTicketId: source.ticket.id } });
      await db.primaryEventSeatAssignment.create({ data: { organizerId: organizer.id, eventId: event.id, layoutSnapshotId: bound.snapshot.id, eventSeatId: seat.id, currentHolderUserId: sender.id, activeTicketId: source.ticket.id } });
      return { owner, organizer, event, ticketType, bound, seat, sender, source };
    }

    afterAll(async () => { await db.$disconnect(); await pool.end(); });

    it("persists a one-time exact-seat transfer, replays it without mutation, and rejects a changed scope", async () => {
      const scope = await seed();
      const recipient = await user("recipient");
      const replacement = await ticketFor(scope, recipient, `recipient-${sequence}`);
      const input = { organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: scope.bound.snapshot.id, eventSeatId: scope.seat.id, actorUserId: scope.sender.id, recipientUserId: recipient.id, recipientTicketId: replacement.ticket.id, requestId: `transfer-replay-${runId}-${sequence}` };
      await expect(transfers.transfer(input)).resolves.toMatchObject({ priorTicketId: scope.source.ticket.id, newTicketId: replacement.ticket.id, replayed: false });
      await expect(transfers.transfer(input)).resolves.toMatchObject({ replayed: true });
      await expect(transfers.transfer({ ...input, recipientUserId: scope.sender.id })).rejects.toMatchObject({ code: "SEAT_TRANSFER_IDEMPOTENCY_CONFLICT" });
      await expect(db.primaryEventSeatAssignment.findUniqueOrThrow({ where: { eventSeatId: scope.seat.id }, select: { currentHolderUserId: true, activeTicketId: true } }))
        .resolves.toEqual({ currentHolderUserId: recipient.id, activeTicketId: replacement.ticket.id });
      await expect(db.primaryEventSeatLifecycleLink.findUniqueOrThrow({ where: { eventSeatId: scope.seat.id }, select: { admissionTicketId: true, orderLineId: true } }))
        .resolves.toEqual({ admissionTicketId: replacement.ticket.id, orderLineId: replacement.line.id });
      await expect(db.primaryAdmissionTicket.findUniqueOrThrow({ where: { id: scope.source.ticket.id }, select: { status: true, voidReason: true } }))
        .resolves.toEqual({ status: "VOIDED", voidReason: "RESERVED_SEAT_TRANSFERRED" });
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: scope.seat.id }, select: { version: true } })).resolves.toEqual({ version: 1 });
      expect(await db.primaryEventSeatTransferHistory.count({ where: { eventSeatId: scope.seat.id } })).toBe(1);
      expect(await db.primaryOutboxMessage.count({ where: { idempotencyKey: `${input.requestId}:event-seat-transferred` } })).toBe(1);
    });

    it("allows exactly one concurrent transfer to claim the same EventSeat assignment", async () => {
      const scope = await seed();
      const recipientA = await user("recipient-a"); const recipientB = await user("recipient-b");
      const replacementA = await ticketFor(scope, recipientA, `recipient-a-${sequence}`); const replacementB = await ticketFor(scope, recipientB, `recipient-b-${sequence}`);
      const base = { organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: scope.bound.snapshot.id, eventSeatId: scope.seat.id, actorUserId: scope.sender.id };
      const results = await Promise.allSettled([
        new PrimaryEventSeatTransferService(db as never, capability).transfer({ ...base, recipientUserId: recipientA.id, recipientTicketId: replacementA.ticket.id, requestId: `transfer-race-a-${runId}-${sequence}` }),
        new PrimaryEventSeatTransferService(db as never, capability).transfer({ ...base, recipientUserId: recipientB.id, recipientTicketId: replacementB.ticket.id, requestId: `transfer-race-b-${runId}-${sequence}` }),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
      expect(await db.primaryEventSeatTransferHistory.count({ where: { eventSeatId: scope.seat.id } })).toBe(1);
      expect(await db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: scope.seat.id }, select: { version: true } })).toEqual({ version: 1 });
      expect(await db.primaryEventSeatLifecycleLink.count({ where: { admissionTicketId: { in: [replacementA.ticket.id, replacementB.ticket.id] } } })).toBe(1);
      expect(await db.primaryAdmissionTicket.findMany({
        where: { id: { in: [replacementA.ticket.id, replacementB.ticket.id] } },
        orderBy: { id: "asc" }, select: { id: true, status: true },
      })).toEqual([
        { id: [replacementA.ticket.id, replacementB.ticket.id].sort()[0], status: "ISSUED" },
        { id: [replacementA.ticket.id, replacementB.ticket.id].sort()[1], status: "ISSUED" },
      ]);
    });

    it("preserves the transferred EventSeat identity and version after refund cancellation rejects a later transfer", async () => {
      const scope = await seed();
      const recipient = await user("refund-recipient");
      const replacement = await ticketFor(scope, recipient, `refund-recipient-${sequence}`);
      const postRefundRecipient = await user("post-refund-recipient");
      const postRefundReplacement = await ticketFor(scope, postRefundRecipient, `post-refund-recipient-${sequence}`);
      const input = { organizerId: scope.organizer.id, eventId: scope.event.id, layoutSnapshotId: scope.bound.snapshot.id, eventSeatId: scope.seat.id, actorUserId: scope.sender.id, recipientUserId: recipient.id, recipientTicketId: replacement.ticket.id, requestId: `transfer-before-refund-${runId}-${sequence}` };

      await expect(transfers.transfer(input)).resolves.toMatchObject({ replayed: false, newTicketId: replacement.ticket.id });
      await expect(cancellations.cancelSoldSeats({
        actor: { id: scope.owner.id, role: scope.owner.role }, organizerId: scope.organizer.id, eventId: scope.event.id,
        seatIds: [scope.seat.id], cancellationKey: `refund:${runId}:${sequence}`, refundId: `refund-${runId}-${sequence}`, requestId: `refund-cancel-${runId}-${sequence}`,
      })).resolves.toMatchObject({ replayed: false, seatIds: [scope.seat.id] });

      await expect(transfers.transfer({ ...input, actorUserId: recipient.id, recipientUserId: postRefundRecipient.id, recipientTicketId: postRefundReplacement.ticket.id, requestId: `transfer-after-refund-${runId}-${sequence}` }))
        .rejects.toMatchObject({ code: "SEAT_TRANSFER_NOT_ALLOWED" });
      await expect(db.primaryEventSeatInventory.findUniqueOrThrow({ where: { id: scope.seat.id }, select: { status: true, version: true } }))
        .resolves.toEqual({ status: "CANCELLED", version: 2 });
      await expect(db.primaryEventSeatAssignment.findUniqueOrThrow({ where: { eventSeatId: scope.seat.id }, select: { currentHolderUserId: true, activeTicketId: true } }))
        .resolves.toEqual({ currentHolderUserId: recipient.id, activeTicketId: replacement.ticket.id });
      await expect(db.primaryEventSeatLifecycleLink.findUniqueOrThrow({ where: { eventSeatId: scope.seat.id }, select: { admissionTicketId: true } }))
        .resolves.toEqual({ admissionTicketId: replacement.ticket.id });
      expect(await db.primaryEventSeatTransferHistory.count({ where: { eventSeatId: scope.seat.id } })).toBe(1);
    });
  });
}
