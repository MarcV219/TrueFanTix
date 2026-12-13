import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { requirePrimaryPreflight } from "./config";
import { requirePrimaryStripeTestConfig } from "./payment-service";
import { PrimaryDomainError } from "./organizer-service";
import { assertPrimaryRefundProviderReconciliation } from "./refund-reconciliation";
import { PrimaryEventSeatCancellationService } from "./seat-cancellation-service";
import { refundedEventSeatIds } from "./refund-seat-identity";

const POLICY_ID = "primary-refund-policy-v1";
const REASON = "Buyer-requested isolated staging QA refund.";

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function assertStagingBoundary() {
  const capability = requirePrimaryPreflight();
  if (capability.environmentId !== "isolated-preview" || process.env.VERCEL_ENV !== "preview") {
    throw new PrimaryDomainError("STAGING_REAL_REFUND_FORBIDDEN");
  }
  return { capability, stripeConfig: requirePrimaryStripeTestConfig(capability) };
}

function providerPayload(provider: Stripe.Refund) {
  return { id: provider.id, status: provider.status, amount: provider.amount, currency: provider.currency, payment_intent: provider.payment_intent };
}

async function recordPrimaryRefundProviderEvent(
  tx: Prisma.TransactionClient,
  input: { attemptId: string; providerEventId: string; payloadDigest: string; eventType: string; providerCreatedAt: Date },
) {
  const existing = await tx.primaryRefundProviderEvent.findUnique({ where: { providerEventId: input.providerEventId } });
  if (existing) {
    if (
      existing.attemptId !== input.attemptId
      || existing.payloadDigest !== input.payloadDigest
      || existing.eventType !== input.eventType
      || existing.providerCreatedAt.getTime() !== input.providerCreatedAt.getTime()
    ) throw new PrimaryDomainError("REFUND_PROVIDER_EVENT_REPLAY_MISMATCH");
    return;
  }
  await tx.primaryRefundProviderEvent.create({ data: input });
}

export async function reconcilePrimaryStripeRefund(provider: Stripe.Refund, providerEventId: string, eventType: string, providerCreatedAt: Date, organizerActor?: { id: string; role: "USER" | "ADMIN" }) {
  const { capability } = assertStagingBoundary();
  const refundId = provider.metadata?.primaryRefundId;
  if (!refundId) throw new PrimaryDomainError("REFUND_METADATA_REQUIRED");
  const refund = await prisma.primaryRefund.findUnique({ where: { id: refundId }, include: { payment: { select: { providerIntentId: true } }, attempts: { orderBy: { ordinal: "desc" }, take: 1 } } });
  const attempt = refund?.attempts[0]; if (!refund || !attempt) throw new PrimaryDomainError("REFUND_ATTEMPT_NOT_FOUND");
  assertPrimaryRefundProviderReconciliation({ providerAmount: provider.amount, providerCurrency: provider.currency, providerPaymentIntent: provider.payment_intent, requestedAmountMinor: refund.requestedAmountMinor, currency: refund.currency, expectedPaymentIntentId: refund.payment.providerIntentId });
  const payload = providerPayload(provider); const evidenceDigest = digest(payload);
  if (provider.status !== "succeeded") {
    await prisma.$transaction(async (tx) => {
      await recordPrimaryRefundProviderEvent(tx, { attemptId: attempt.id, providerEventId, payloadDigest: evidenceDigest, eventType, providerCreatedAt });
      if (attempt.status === "NOT_SENT" || attempt.status === "SEND_UNCERTAIN") await tx.primaryRefundProviderAttempt.update({ where: { id: attempt.id }, data: { status: "PROVIDER_ATTACHED", providerRefundId: provider.id } });
      if (refund.status === "PROVIDER_PENDING") await tx.primaryRefund.update({ where: { id: refund.id }, data: { status: "RECONCILIATION_REQUIRED" } });
    });
    return { refundId: refund.id, status: "RECONCILIATION_REQUIRED" as const };
  }
  await prisma.$transaction(async (tx) => {
    const locked = await tx.primaryRefund.findUniqueOrThrow({ where: { id: refund.id }, include: { order: true, items: true, attempts: { orderBy: { ordinal: "desc" }, take: 1 } } });
    const lockedAttempt = locked.attempts[0]; if (!lockedAttempt) throw new PrimaryDomainError("REFUND_ATTEMPT_NOT_FOUND");
    await tx.$queryRaw`SELECT id FROM "PrimaryOrder" WHERE id=${locked.orderId} FOR UPDATE`;
    await recordPrimaryRefundProviderEvent(tx, { attemptId: lockedAttempt.id, providerEventId, payloadDigest: evidenceDigest, eventType, providerCreatedAt });
    if (locked.status === "SUCCEEDED") return;
    if (lockedAttempt.status === "NOT_SENT" || lockedAttempt.status === "SEND_UNCERTAIN") await tx.primaryRefundProviderAttempt.update({ where: { id: lockedAttempt.id }, data: { status: "PROVIDER_ATTACHED", providerRefundId: provider.id } });
    const attached = await tx.primaryRefundProviderAttempt.findUniqueOrThrow({ where: { id: lockedAttempt.id } });
    if (attached.status !== "SUCCEEDED") await tx.primaryRefundProviderAttempt.update({ where: { id: attached.id }, data: { status: "SUCCEEDED", providerRefundId: provider.id, terminalEvidenceHash: evidenceDigest } });
    await tx.primaryRefund.update({ where: { id: locked.id }, data: { status: "SUCCEEDED" } });
    const tickets = await tx.primaryAdmissionTicket.findMany({ where: { id: { in: locked.items.map((item) => item.admissionTicketId) } }, include: { credential: true } });
    for (const ticket of tickets) {
      if (!ticket.credential) throw new PrimaryDomainError("REFUND_CREDENTIAL_MISSING");
      await tx.primaryAdmissionRevocation.create({ data: { organizerId: ticket.organizerId, eventId: ticket.eventId, admissionTicketId: ticket.id, credentialId: ticket.credential.id, refundId: locked.id, policyVersionId: locked.policyVersionId, actorUserId: locked.requestedByUserId, cause: "REFUND", reason: locked.reason, idempotencyKey: `${locked.requestKey}:revoke:${ticket.id}`, effectiveAt: new Date() } });
      await tx.primaryAdmissionTicket.update({ where: { id: ticket.id }, data: { status: "VOIDED", voidedAt: new Date(), voidReason: locked.reason } });
    }
    if (organizerActor && organizerActor.id === locked.requestedByUserId) {
      const links = await tx.primaryEventSeatLifecycleLink.findMany({ where: { organizerId: locked.organizerId, eventId: locked.eventId, admissionTicketId: { in: tickets.map((ticket) => ticket.id) } }, select: { eventSeatId: true } });
      const seatIds = refundedEventSeatIds(links);
      if (seatIds.length) {
        const transactionBoundDb = { $transaction: <T>(callback: (nested: typeof tx) => Promise<T>) => callback(tx) };
        await new PrimaryEventSeatCancellationService(transactionBoundDb as never, capability).cancelSoldSeats({
          actor: organizerActor, organizerId: locked.organizerId, eventId: locked.eventId, seatIds,
          cancellationKey: `refund:${locked.id}`, refundId: locked.id, requestId: `refund:${locked.id}`,
        });
      }
    }
    const reservation = await tx.primaryInventoryReservation.findUniqueOrThrow({ where: { id: locked.order.reservationId } });
    const remaining = reservation.quantity - tickets.length;
    // Reservation quantity is immutable positive evidence; RELEASED removes its capacity hold.
    if (remaining <= 0) await tx.primaryInventoryReservation.update({ where: { id: reservation.id }, data: { status: "RELEASED", paymentCommittedAt: null, reconciliationAfter: null, releasedAt: new Date() } });
    else await tx.primaryInventoryReservation.update({ where: { id: reservation.id }, data: { quantity: remaining } });
  }, { isolationLevel: "Serializable" });
  return { refundId: refund.id, status: "SUCCEEDED" as const };
}

export async function handlePrimaryRefundStripeEvent(event: Stripe.Event) {
  if (event.type === "refund.created" || event.type === "refund.updated") return reconcilePrimaryStripeRefund(event.data.object as Stripe.Refund, event.id, event.type, new Date(event.created * 1000));
  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    const refunds = charge.refunds?.data ?? [];
    return Promise.all(refunds.filter((refund) => refund.metadata?.primaryRefundId).map((refund) => reconcilePrimaryStripeRefund(refund, `${event.id}:${refund.id}`, event.type, new Date(event.created * 1000))));
  }
  throw new PrimaryDomainError("UNSUPPORTED_REFUND_PROVIDER_EVENT");
}

export async function refundPaidPrimaryStagingOrder(input: { orderId: string; requesterUserId: string; buyerUserId?: string; authorizedOrganizerId?: string; ticketIds?: string[]; organizerActor?: { id: string; role: "USER" | "ADMIN" } }) {
  const { stripeConfig } = assertStagingBoundary();
  if (!input.buyerUserId && !input.authorizedOrganizerId) throw new PrimaryDomainError("REFUND_AUTHORIZATION_REQUIRED");
  if (input.buyerUserId && input.requesterUserId !== input.buyerUserId) throw new PrimaryDomainError("REFUND_AUTHORIZATION_REQUIRED");
  const requestedTicketIds = [...new Set(input.ticketIds ?? [])].sort();
  const requestKey = `staging-real-refund:${input.orderId}:${requestedTicketIds.length ? requestedTicketIds.join(".") : "all-issued"}`;

  const staged = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PrimaryOrder" WHERE id=${input.orderId} FOR UPDATE`;
    const order = await tx.primaryOrder.findFirst({
      where: { id: input.orderId, ...(input.buyerUserId ? { buyerUserId: input.buyerUserId } : { organizerId: input.authorizedOrganizerId }) },
      include: {
        paymentAttempt: true,
        admissionTickets: {
          include: {
            credential: true,
            refundItems: { include: { refund: { select: { status: true } } } },
          },
          orderBy: { unitNumber: "asc" },
        },
        refunds: { where: { requestKey }, include: { items: { select: { admissionTicketId: true } }, attempts: { orderBy: { ordinal: "asc" } } } },
      },
    });
    if (!order) throw new PrimaryDomainError("ORDER_NOT_FOUND");
    const existing = order.refunds[0];
    if (existing) return { order, selectedTicketIds: existing.items.map((item) => item.admissionTicketId), refund: existing, attempt: existing.attempts[0] };
    if (order.status !== "PAID" || order.paymentAttempt?.status !== "SUCCEEDED" || !order.paymentAttempt.providerIntentId) throw new PrimaryDomainError("ORDER_NOT_REFUNDABLE");
    const selectedTickets = order.admissionTickets.filter((ticket) => {
      const refundInFlight = ticket.refundItems.some((item) => ["REQUESTED", "PROVIDER_PENDING", "RECONCILIATION_REQUIRED", "SUCCEEDED"].includes(item.refund.status));
      return ticket.status === "ISSUED" && ticket.credential && !refundInFlight && (!requestedTicketIds.length || requestedTicketIds.includes(ticket.id));
    });
    if (!selectedTickets.length || (requestedTicketIds.length && selectedTickets.length !== requestedTicketIds.length)) throw new PrimaryDomainError("ORDER_TICKETS_NOT_REFUNDABLE");

    await tx.$queryRaw`SELECT materialize_primary_purchase_allocations(${order.id})`;
    const allocations = await tx.primaryPurchaseAllocation.findMany({
      where: { orderId: order.id, admissionTicketId: { in: selectedTickets.map((ticket) => ticket.id) }, refundable: true },
      orderBy: [{ admissionTicketId: "asc" }, { orderComponentId: "asc" }],
    });
    const requestedAmountMinor = allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0);
    if (requestedAmountMinor <= 0 || requestedAmountMinor > order.grossTotalMinor) throw new PrimaryDomainError("REFUND_ALLOCATION_MISMATCH");
    const command = { orderId: order.id, paymentAttemptId: order.paymentAttempt.id, ticketIds: selectedTickets.map((ticket) => ticket.id), requestedAmountMinor, currency: order.currency, reason: REASON };
    const refund = await tx.primaryRefund.create({ data: { organizerId: order.organizerId, eventId: order.eventId, orderId: order.id, paymentAttemptId: order.paymentAttempt.id, requestedByUserId: input.requesterUserId, policyVersionId: POLICY_ID, requestKey, commandDigest: digest(command), reason: REASON, requestedAmountMinor, currency: order.currency } });
    for (const ticket of selectedTickets) {
      const ticketAllocations = allocations.filter((allocation) => allocation.admissionTicketId === ticket.id);
      const requestedMinor = ticketAllocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0);
      const item = await tx.primaryRefundItem.create({ data: { refundId: refund.id, admissionTicketId: ticket.id, requestedMinor, currency: order.currency } });
      for (const allocation of ticketAllocations) await tx.primaryRefundAllocation.create({ data: { refundId: refund.id, refundItemId: item.id, admissionTicketId: ticket.id, purchaseAllocationId: allocation.id, amountMinor: allocation.amountMinor, currency: allocation.currency } });
    }
    await tx.primaryRefund.update({ where: { id: refund.id }, data: { status: "PROVIDER_PENDING" } });
    const authorization = { refundId: refund.id, providerIntentId: order.paymentAttempt.providerIntentId, amount: requestedAmountMinor, currency: order.currency };
    const attempt = await tx.primaryRefundProviderAttempt.create({ data: { refundId: refund.id, ordinal: 1, providerKey: `primary:${refund.id}:1`, expectedAmountMinor: requestedAmountMinor, currency: order.currency, authorizationKey: `${requestKey}:authorize`, authorizationDigest: digest(authorization), authorizedByUserId: input.requesterUserId, authorizationReason: REASON } });
    return { order, selectedTicketIds: selectedTickets.map((ticket) => ticket.id), refund: { ...refund, status: "PROVIDER_PENDING" as const }, attempt };
  }, { isolationLevel: "Serializable" });

  if (staged.refund.status === "SUCCEEDED") return { refundId: staged.refund.id, status: staged.refund.status };
  if (!staged.attempt || staged.attempt.status === "SUCCEEDED") return { refundId: staged.refund.id, status: staged.refund.status };
  if (staged.attempt.status !== "NOT_SENT") throw new PrimaryDomainError("REFUND_RECONCILIATION_REQUIRED");

  const stripe = new Stripe(stripeConfig.secretKey);
  let provider: Stripe.Refund;
  try {
    provider = await stripe.refunds.create({ payment_intent: staged.order.paymentAttempt!.providerIntentId!, amount: staged.refund.requestedAmountMinor, metadata: { primaryOrderId: staged.order.id, primaryRefundId: staged.refund.id } }, { idempotencyKey: staged.attempt.providerKey });
  } catch (error) {
    await prisma.$transaction(async (tx) => {
      await tx.primaryRefundProviderAttempt.updateMany({ where: { id: staged.attempt!.id, status: "NOT_SENT" }, data: { status: "SEND_UNCERTAIN" } });
      await tx.primaryRefund.updateMany({ where: { id: staged.refund.id, status: "PROVIDER_PENDING" }, data: { status: "RECONCILIATION_REQUIRED" } });
    });
    throw error;
  }

  return reconcilePrimaryStripeRefund(provider, `refund-response:${provider.id}`, `refund.${provider.status ?? "pending"}`, new Date(provider.created * 1000), input.organizerActor);
}
